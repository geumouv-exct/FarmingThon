"""Exercise the 수원-담당 rules through the actual app without contacting Google."""
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from care.assessment import assess_call, service_region, services
from care.demo_api import create_app, DEFAULT_SENIOR_ID
from care.interpret import danger, pain_reading
from care.triage import Signals, activity_history


class AssessmentTests(unittest.TestCase):
    def test_alert_context_and_ranges(self):
        for text in ('119 불러 주세요', '살려주세요', '일일구에 전화해 주세요', '119'):
            self.assertTrue(danger(text)[1], text)
        for text in ('119번 버스', '1190원', '어제 119 불렀어요', '119 불러 주지 마세요',
                     '119에 전화하지 마세요', '아까 119를 불러 달라고 했어요'):
            self.assertFalse(danger(text)[1], text)
        self.assertEqual(pain_reading('팔구 점'), (9, True))
        self.assertEqual(pain_reading('구 점 아니고 삼 점'), (3, True))

    def test_judge_and_missing_inputs(self):
        day = date(2026, 12, 19)
        self.assertEqual(assess_call(Signals(), 'a', day), (None, None, []))
        self.assertEqual(assess_call(Signals(painAnswered=True), 'a', day)[0], 'attention')
        grade, score, problems = assess_call(Signals(emotional=[None,'urgent',None]), 'a', day)
        self.assertEqual((grade, score), ('urgent', 0))
        self.assertEqual(problems[0]['근거'], '3일 연속 약을 빠뜨리심')
        self.assertEqual(assess_call(Signals(checks=['안전 표현']), 'a', day)[0], 'warning')
        self.assertEqual(assess_call(Signals(pain=0), 'a', day), ('normal', 100, []))

    def test_national_and_district_services(self):
        problem = [{'항목':'통증','단계':'주의'}, {'항목':'식사','단계':'관심'}]
        for address in ('', '부산광역시 중구', '수원시 영통구', '중구'):
            region = service_region(address)
            self.assertEqual(region, '전국')
            picks = services(problem, region)
            self.assertEqual(len(picks), 3)
            self.assertTrue(all('서울' not in r['서비스명'] and '중림' not in r['서비스명'] for r in picks))
        self.assertEqual(service_region('서울시 구로구'), '서울시')
        self.assertEqual(service_region(' 서울 중구 다산동 '), '중구')
        self.assertEqual(services([], '전국'), [])
        with patch('care.assessment.recommend', side_effect=FileNotFoundError), self.assertLogs('care.assessment'):
            self.assertIsNone(services(problem, '전국'))

    def test_latest_daily_activity_and_gaps(self):
        events = [dict(kind='call', time=f'2026-12-{day}T0{hour}:00:00Z',
                       _signals={'pain': 3, 'activityScore': score})
                  for day, hour, score in [(19, 3, 70), (17, 4, 80), (17, 3, 40)]]
        previous, trend, today = activity_history(events, [], {}, date(2026,12,19))
        self.assertTrue(today)
        self.assertEqual(previous, [80])
        self.assertEqual(trend[-3:], [80, None, 70])

    def test_recommendations_are_restricted_to_calling_senior(self):
        root = '/api/care-demo/'
        with TemporaryDirectory() as d, TestClient(create_app(database=Path(d)/'care.sqlite')) as client:
            keys = client.post(root+'sessions').json()
            desk = {'Authorization': 'Bearer '+keys['desktopKey']}
            member = dict(name='검증', gender='여성', residence='서울특별시 중구 중림동',
                          conditions='없음', medication=True, scheduledTime='19:30')
            added = client.post(root+'members', headers=desk, json=member).json()
            sid = added['id']
            phone = {'Authorization':'Bearer '+added['state']['phoneKeys'][sid]}
            chart = root+'members/'+sid+'/chart'
            self.assertEqual(client.get(root+'recommendations', headers=phone).status_code, 404)
            self.assertEqual(client.get(chart, headers=phone).status_code, 403)
            self.assertEqual(client.get(chart, headers=desk).json()['assessments'], {})
            cmd = dict(type='call', voiceOnly=True, completed=True, answerCount=6, id='a'*32,
                       signals=dict(pain=6, contact='no', emotional=['attention','normal','warning'], activityScore=1),
                       ratios=dict(happy=.2, calm=.38, sad=.32, angry=.1))
            response = client.post(root+'events',headers=phone,json=dict(generation=0,command=cmd)).json()
            self.assertEqual(response['events'][0]['grade'], 'warning')
            self.assertNotIn('services', str(response['events']))
            def report():
                data = client.get(chart, headers=desk).json()
                return data['assessments'][data['days'][-1]['date']]
            result = report()
            self.assertEqual(result['activity'], 62)
            self.assertNotIn('services', result)
            picks = response['services']
            self.assertNotIn('services', client.get(root+'state', headers=phone).text)
            self.assertEqual(client.post(root+'events',headers=phone,
                json=dict(seniorId=DEFAULT_SENIOR_ID, generation=0, command=cmd)).status_code, 403)
            self.assertEqual(picks[0]['서비스ID'], 'WLF00002518')
            self.assertEqual(picks[0]['이유'], '통증 6점')
            self.assertIn('SEOUL-MEAL', [p['서비스ID'] for p in picks])
            self.assertEqual(len(set(p['서비스ID'] for p in picks)), 3)
            state = client.get(root+'state',headers=desk).json()
            row = next(r for r in state['roster'] if r['seniorId']==sid)
            self.assertEqual(row['activityHistory'][-1], 62)
            self.assertNotIn('WLF00002518', str(state))
            self.assertNotIn('services', str(state))
            cmd.update(id='b'*32, signals=dict(pain=1), ratios=dict(happy=.1,calm=.2,sad=.6,angry=.1))
            result = client.post(root+'events',headers=phone,json=dict(generation=0,command=cmd)).json()
            self.assertEqual(result['services'][0]['항목'], '정서 지원')
            self.assertNotIn('우울도', str(result['services']))
            self.assertNotIn('voiceRisk', str(result['services']))
            cmd.update(id='c'*32, signals=dict(pain=0), ratios=dict(happy=.5,calm=.5,sad=0,angry=0))
            normal = client.post(root+'events',headers=phone,json=dict(generation=0,command=cmd)).json()
            self.assertEqual(normal['services'], [])
            self.assertEqual(report(), {'activity': 100})
            cmd.update(id='d'*32, signals=dict(pain=6, contact='yes'), preview=True)
            preview = client.post(root+'events',headers=phone,json=dict(generation=0,command=cmd)).json()
            self.assertFalse(preview['previewApplied'])
            self.assertTrue(preview['services'])
            sample = client.get(root+'members/'+DEFAULT_SENIOR_ID+'/chart',headers=desk).json()
            self.assertNotIn('services', str(sample))
            self.assertNotIn('서비스명', str(sample))

    def test_no_recommendations_for_early_stop_or_missing_emotions(self):
        root = '/api/care-demo/'
        with TemporaryDirectory() as d, TestClient(create_app(database=Path(d)/'care.sqlite')) as client:
            keys = client.post(root+'sessions').json()
            phone = {'Authorization': 'Bearer '+keys['phoneKey']}
            ratios = dict(happy=.2, calm=.4, sad=.3, angry=.1)
            for key, count, completed, emotions in [('a', 2, False, ratios), ('b', 6, False, ratios), ('c', 6, True, None)]:
                cmd = dict(type='call', id=key*32, voiceOnly=True, answerCount=count, completed=completed,
                           signals=dict(emotional=['warning',None,None]), ratios=emotions)
                with patch('care.demo_api.services') as recommend:
                    response = client.post(root+'events', headers=phone, json=dict(generation=0,command=cmd))
                    self.assertEqual(response.status_code, 200)
                    self.assertNotIn('services', response.json())
                    recommend.assert_not_called()
