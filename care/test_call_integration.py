"""Exercise real screening and persistence with fixed STT responses. No external calls."""
import io
import unittest
import wave
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from care.demo_api import create_app, DEFAULT_SENIOR_ID
from care.interpret import danger, emotional_grade, extract, pain_reading, wants_contact
from care.triage import Signals


class Language(unittest.TestCase):
    def test_korean_numbers_and_corrections(self):
        for score,word in enumerate('영 한 두 세 네 다섯 여섯 일곱 여덟 아홉 열'.split()):
            for suffix in (' 점이요', '점', ' 점 정도예요'):
                self.assertEqual(pain_reading(word + suffix), (score, False), word + suffix)
        for text, result in [
            ('이요', (None,True)), ('네', (None,True)), ('11점', (None,True)),
            ('10점 만점에 3점', (3,False)), ('일곱 정도 아파요',(7,False)),
            ('3점 아니 9점',(9,True)), ('9점 아니 3점',(3,True)),
            ('아홉 점에서 열 점',(10,True)), ('0에서 10 사이에 4점',(4,False)),
            ('3점 또는 5점',(None,True)), ('9점 또는 7점',(9,True)),
        ]:
            self.assertEqual(pain_reading(text),result,text)

    def test_safety_and_context(self):
        for text in ['죽고 잡다','살 이유가 없어요','나는 짐만 된 것 같아요','사라지고 싶어요',
                     '콱 죽어삐고 싶다','살고 싶지 않아요','더워 죽겠는데 진짜 죽고 싶어요']:
            self.assertTrue(danger(text)[0],text)
        for text in ['가슴이 아파요','숨이 잘 안 쉬어져','넘어져서 못 일어나요',
                     '한쪽 팔이 갑자기 마비됐어요','피가 안 멈춰요','어제부터 숨이 안 쉬어져']:
            self.assertTrue(danger(text)[1],text)
        self.assertEqual(danger('더워 죽겠어'), (False,False,False))
        for text in ['죽고 싶진 않은데','죽어버리고 싶지 않아요','숨이 좀 차요','도와주세요',
                     '어제 가슴이 너무 아팠어요', '손자가 죽고 싶다고 했어요']:
            self.assertEqual(danger(text),(False,False,True),text)

    def test_grades_not_raw_labels(self):
        with self.assertRaises(ValidationError):
            Signals.model_validate(extract(5,'9점'))
        for step, text, grade in [
            (1,'아침이랑 점심 걸렀어','warning'),(1,'아침 점심 저녁을 걸렀어요','urgent'),
            (1,'아침만 걸렀어','attention'),(1,'한 끼만 먹었어','warning'),(1,'네','normal'),
            (2,'약을 안 먹은 적이 없어요','normal'), (2,'처방받은 약이 없어요',None),
            (2,'약을 안 먹었어요','attention'),(2,'이틀째 약을 안 먹었어요','warning'),
            (3,'아무도 안 왔어요',None),(3,'이웃과 이야기를 나눴어요','normal'),
            (3,'사흘 동안 통화를 못 했어요','urgent'), (3,'오늘 아무하고도 이야기 안 했어요','attention')]:
            self.assertEqual(emotional_grade(step,text),grade,text)
        for text, expected in [('네 부탁해요',True),('연결해 주세요',True),('아니요',False),
                               ('네 괜찮아요',False),('필요 없어요',False),('글쎄요',None)]:
            self.assertIs(wants_contact(text),expected)


class CallFlow(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.c = self.enterContext(TestClient(create_app(database=Path(folder.name)/'demo.sqlite')))
        self.api = '/api/care-demo/'
        keys = self.c.post(self.api+'sessions').json()
        self.desk = {'Authorization':'Bearer '+keys['desktopKey']}
        self.phone = {'Authorization':'Bearer '+keys['phoneKey']}
        wav = io.BytesIO()
        with wave.open(wav, 'wb') as audio:
            audio.setparams((1,2,16000,0,'NONE','NONE'))
            audio.writeframes(bytes(64000))
        self.wav = wav.getvalue()

    def state(self):
        return self.c.get(self.api+'state',headers=self.desk).json()

    def chart(self):
        return self.c.get(self.api+'members/'+DEFAULT_SENIOR_ID+'/chart',headers=self.desk).json()['days']

    def screen(self, step, text, preview=False):
        with patch('care.google_voice.transcribe',return_value=text):
            r = self.c.post(self.api+'screen-turn', params=dict(step=step,preview=preview,generation=0,callId='a'*32),
                            headers={**self.phone,'Content-Type':'audio/wav'},content=self.wav)
        self.assertEqual(r.status_code,200,r.text)
        return r.json()

    def finish(self, identifier='a', **signals):
        command = dict(type='call',voiceOnly=True,id=identifier*32,answerCount=6,signals=signals)
        r = self.c.post(self.api+'events',headers=self.phone,json=dict(generation=0,command=command))
        self.assertEqual(r.status_code,200,r.text)
        return r.json()

    def test_same_pain_score_different_sites(self):
        knee, dental = 'WLF00001179', 'WLF00001169'
        pain = self.screen(5, '일곱 점이에요')['pain']
        cases = [
            ('어깨가 아파요', [], '어깨 통증 7점'),
            ('무릎이 아파요', [knee], '무릎 통증 7점'),
            ('이가 시려요', [dental], '치아 통증 7점'),
            ('무릎과 어금니가 아파요', [knee, dental], '무릎 통증 7점'),
            ('무릎은 괜찮고 어깨가 아파요', [], '어깨 통증 7점'),
            ('좀 쑤셔요', [], '통증 7점'),
        ]
        for i, (reply, expected, reason) in enumerate(cases):
            with self.subTest(reply=reply):
                sites = self.screen(4, reply)['locations']
                cmd = dict(type='call', voiceOnly=True, completed=True, answerCount=6, id=f'{i:032x}',
                           signals=dict(locations=sites, pain=pain, contact='no'),
                           ratios=dict(happy=.3, sad=.1, angry=.1, calm=.5))
                response = self.c.post(self.api+'events', headers=self.phone, json=dict(generation=0, command=cmd))
                self.assertEqual(response.status_code, 200)
                picks = response.json()['services']
                ids = [item['서비스ID'] for item in picks]
                self.assertEqual([sid for sid in ids if sid in (knee, dental)], expected)
                self.assertEqual(ids[:len(expected)], expected)
                self.assertEqual(picks[0]['이유'], reason)
                self.assertNotIn('services', self.state())

    def test_immediate_sos_then_completion_then_action(self):
        self.assertFalse(self.screen(5,'열 점이요',True)['sent'])
        self.assertEqual(self.state()['events'],[])
        for _ in range(2):
            result = self.screen(5,'아홉 점이요')
            self.assertTrue(result['urgent'] and result['sent'])
        self.assertEqual(len(self.state()['events']),1)
        alarm = self.state()['events'][0]
        self.assertEqual(alarm['painAlert'],9)
        self.assertFalse(alarm.get('priority'))
        self.assertNotIn('아홉',str(self.state()))
        for _ in range(2):
            self.finish(pain=9, locations=['허리'])
        state = self.state()
        self.assertEqual(len(state['events']),2)
        self.assertEqual(self.chart()[-1]['pain'],9)
        row = next(r for r in state['roster'] if r['seniorId'] == DEFAULT_SENIOR_ID)
        self.assertEqual(row['eventId'],alarm['id'])
        for action in [dict(type='acknowledge'),dict(type='record',record=dict(kind='전화 확인',note='확인 완료'))]:
            r = self.c.post(self.api+'events', headers=self.desk,json=dict(generation=0,command=dict(id=alarm['id'],**action)))
            self.assertEqual(r.status_code,200)
        self.assertTrue(all(e['action'] for e in self.state()['events']))
        self.screen(5,'아홉 점이요')
        self.assertEqual(len(self.state()['events']),2)

    def send(self, headers, person, **command):
        r = self.c.post(self.api+'events', headers=headers, json=dict(generation=0, seniorId=person, command=command))
        self.assertEqual(r.status_code, 200, r.text)

    def test_manual_queue_before_automatic_safety_until_action(self):
        self.screen(0, '살 이유가 없어요')
        keys = self.state()['phoneKeys']
        family, senior, manager = [p for p in keys if p != DEFAULT_SENIOR_ID][-3:]
        phone = {'Authorization':'Bearer '+keys[senior]}
        self.send(self.desk, manager, type='sos', source='manager')
        self.assertEqual(self.state()['roster'][0]['seniorId'], DEFAULT_SENIOR_ID)
        with patch('care.demo_api.timestamp', return_value='2026-12-18T10:00:00.000Z'):
            self.send(self.desk, family, type='sos', source='family')
            first = self.state()['events'][0]
            self.send(phone, senior, type='sos')
        self.assertEqual(first['manualSource'], 'family')
        self.assertEqual(self.state()['events'][0]['manualSource'], 'senior')
        self.send(self.desk, family, type='acknowledge', id=first['id'])
        self.send(self.desk, family, type='sos', source='family')
        self.assertEqual([r['seniorId'] for r in self.state()['roster'][:3]], [family,senior,DEFAULT_SENIOR_ID])
        self.send(self.desk, family, type='record', id=first['id'], record=dict(kind='전화 확인', note=''))
        self.assertEqual(self.state()['roster'][0]['seniorId'], senior)

    def test_promote_pain_alert_without_duplicate_or_lost_signals(self):
        self.screen(5, '아홉 점이요')
        alarm = self.state()['events'][0]
        self.assertNotIn('manualSource', alarm)
        self.send(self.desk, DEFAULT_SENIOR_ID, type='acknowledge', id=alarm['id'])
        self.send(self.desk, DEFAULT_SENIOR_ID, type='sos', source='family')
        self.send(self.phone, DEFAULT_SENIOR_ID, type='sos')
        state = self.state()
        self.assertEqual(state['roster'][0]['eventId'], alarm['id'])
        promoted, = state['events']
        self.assertFalse(promoted['acknowledged'])
        self.assertNotIn('acknowledgedAt', promoted)
        self.assertEqual((promoted['manualSource'], promoted['painAlert']), ('family', 9))

    def test_contact_and_privacy(self):
        self.assertEqual(self.screen(5,'일곱 점이요')['pain'],7)
        self.assertIs(self.screen(6,'네, 부탁해요')['contact'],True)
        self.assertIs(self.screen(6,'필요 없어요')['contact'],False)
        self.assertIsNone(self.screen(6,'글쎄요')['contact'])
        self.assertEqual(self.state()['events'],[])
        phone = self.finish(pain=7,contact='yes',checks=['대인교류'])
        self.assertNotIn('contact',str(phone))
        manager = self.state()['events'][0]
        self.assertEqual((manager['contact'],manager['grade']),('yes','warning'))
        self.assertEqual(manager['checks'],['대인교류'])
        self.assertTrue({'quote','reason','transcript','_signals'}.isdisjoint(manager))
        self.assertTrue(self.screen(6,'넘어져서 못 일어나요')['sent'])
        self.assertTrue(self.state()['events'][0]['priority'])

    def test_streaks_and_same_day_corrections(self):
        def complete(day, identifier, med='attention', talk='attention'):
            d = date(2026,12,day)
            with patch('care.demo_api.local_day',return_value=d), patch('care.demo_api.timestamp',return_value=str(d)+'T10:00:00Z'):
                self.finish(identifier,emotional=['attention',med,talk])
                return self.chart()[-1]['emotional']
        self.assertEqual(complete(1,'a'),['attention']*3)
        self.assertEqual(complete(2,'b'),['attention','warning','warning'])
        self.assertEqual(complete(2,'c',talk='normal'),['attention','warning','normal'])
        self.assertEqual(complete(3,'d'),['attention','urgent','attention'])
        self.assertEqual(complete(4,'e',med=None),['attention',None,'warning'])
        self.assertEqual(complete(5,'f'),['attention','attention','urgent'])
        self.assertEqual(complete(7,'1'),['attention']*3)
