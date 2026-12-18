import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from care.demo_api import create_app, clock_ms, SESSION_DURATION_MS, SENIORS
from care.member_records import question_days, pain_locations

API = '/api/care-demo/'
MEMBER = dict(name='등록시험', gender='여성', residence='가상동', conditions='예시지병',
              medication=True, scheduledTime='18:00')


def auth(key):
    return {'Authorization': 'Bearer ' + key}


class MemberTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = Path(folder.name) / 'demo.sqlite'
        self.client = self.enterContext(TestClient(create_app(database=self.db)))
        keys = self.client.post(API + 'sessions').json()
        self.manager = auth(keys['desktopKey'])
        self.phone = auth(keys['phoneKey'])

    def register(self):
        response = self.client.post(API + 'members', json=MEMBER, headers=self.manager)
        self.assertEqual(response.status_code, 201)
        result = response.json()
        return result['id'], result['state']

    def test_validation(self):
        def add(**fields):
            return self.client.post(API+'members', headers=self.manager, json={**MEMBER, **fields}).status_code
        for t in ['17:59','24:00','18:60','08:00','18:01:00']:
            self.assertEqual(add(scheduledTime=t), 422)
        self.assertEqual(add(name=' '), 422)
        self.assertEqual(add(medication='yes'), 422)
        self.assertEqual(add(), 201)
        self.assertEqual(add(), 409)
        self.assertEqual(add(name='별명', scheduledTime='23:59'), 201)
        self.assertEqual(self.client.post(API+'members', json=MEMBER, headers=self.phone).status_code, 403)

    def test_privacy_and_chart(self):
        sid, state = self.register()
        path = API + 'members/' + sid + '/chart'
        other = auth(self.client.post(API+'sessions').json()['desktopKey'])
        self.assertEqual(self.client.get(path, headers=other).status_code, 404)
        self.assertEqual(self.client.get(path, headers=self.phone).status_code, 403)
        self.assertNotIn('예시지병', str(state))
        self.assertNotIn('가상동', str(state))
        self.assertIsNone(state['roster'][-1].get('grade'))
        self.assertEqual(len(state['roster']),len(SENIORS)+1)
        chart = self.client.get(path, headers=self.manager).json()
        self.assertEqual(chart['member'],MEMBER)
        self.assertEqual(len(chart['days']),14)
        self.assertTrue(all(day['source'] is None for day in chart['days']))
        for member_id in SENIORS:
            sample = self.client.get(API + 'members/' + member_id + '/chart', headers=self.manager).json()
            self.assertEqual(sample['days'][0]['source'], '가상')
        phone = auth(state['phoneKeys'][sid])
        signals = dict(locations=['무릎'],pain=7,emotional=['normal','attention','warning'])
        command = dict(type='call',id='a'*32,answerCount=6,voiceOnly=True,signals=signals)
        def finish():
            return self.client.post(API+'events', headers=phone,json=dict(generation=0,command=command))
        response = finish().json()
        self.assertEqual(response['displayName'], MEMBER['name'])
        self.assertFalse({'bookKey','_bookKey','members','phoneKeys'} & response.keys())
        self.assertNotIn('_signals', str(response))
        self.assertEqual(response['events'][0]['grade'],'warning')
        command.update(id='b'*32, signals={**signals,'locations':['원문']})
        self.assertEqual(finish().status_code,422)
        with TestClient(create_app(database=self.db)) as restarted:
            day = restarted.get(path, headers=self.manager).json()['days'][-1]
            self.assertEqual(day, {**signals,'date':day['date'],'source':'통화'})
            self.assertEqual(restarted.get(API+'state', headers=phone).status_code,200)
        resume = {'X-Member-Book':state['bookKey']}
        self.assertEqual(self.client.post(API+'sessions',headers=resume).status_code,404)
        with patch('care.demo_api.clock_ms', return_value=clock_ms()+SESSION_DURATION_MS+1000):
            self.assertEqual(self.client.get(API+'state', headers=phone).status_code,404)
            keys = self.client.post(API+'sessions',headers=resume).json()
            self.assertEqual(self.client.post(API+'sessions',headers=resume).status_code,404)
            new = auth(keys['desktopKey'])
            self.assertEqual(self.client.get(path, headers=new).json()['days'][-1],day)
            self.assertNotEqual(self.client.get(API+'state', headers=new).json()['phoneKeys'][sid],state['phoneKeys'][sid])
            self.client.post(API+'events',headers=new,json=dict(generation=0,command={'type':'reset'}))
            cleared = self.client.get(path,headers=new).json()
            self.assertEqual(cleared['member'],MEMBER)
            self.assertIsNone(cleared['days'][-1]['pain'])

    def test_kst_calendar(self):
        rows = question_days({'events':[dict(kind='call',seniorId='s',time=t,_signals={'pain':score})
            for score,t in [(1,'2026-01-02T16:00:00Z'),(8,'2026-01-02T15:00:00Z'),
                            (2,'2026-01-02T14:59:59Z'),(6,'2025-12-20T14:59:59Z')]]},
                             's',{}, {},date(2026,1,3))
        self.assertEqual(rows[0]['date'],'2025-12-21')
        self.assertEqual([r['pain'] for r in rows],[None]*12+[2,1])

    def test_sites(self):
        self.assertEqual(pain_locations('목이랑 손목, 왼쪽 어깨가 아파요'),['목','손목','어깨'])
        self.assertEqual(pain_locations('다리가 안 아파요'),['없음'])
        self.assertEqual(pain_locations('무릎은 괜찮고 허리가 아파요'),['허리'])
        self.assertEqual(pain_locations('목소리로 발견했어요'),[])
        self.assertEqual(pain_locations('무릎 말고 어깨가 쑤셔요'), ['어깨'])
        self.assertEqual(pain_locations('무릎이 아니라 허리예요'), ['허리'])
        self.assertEqual(pain_locations('무릎과 치아는 괜찮고 어깨가 아파요'), ['어깨'])
        self.assertEqual(pain_locations('왼쪽 무릎이랑 오른쪽 어깨가 아파요'), ['무릎', '어깨'])
        self.assertEqual(pain_locations('무릎이 아프고 치아는 안 아파요'), ['무릎'])
        self.assertEqual(pain_locations('엉덩이가 아파요'), ['엉덩이'])
        for text in ('이가 너무 아파요', '치통이 있어요', '잇몸이 아파요', '어금니가 쑤셔요', '이빨이 시려요'):
            self.assertEqual(pain_locations(text), ['치아'], text)
