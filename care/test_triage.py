import io
import unittest
import wave
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from care.demo_api import SENIORS, create_app
from care.mood import urgent_mood, physical_alert
from care.triage import Signals, order_key, emotional_grade, pain_score


class Phrases(unittest.TestCase):
    def test_idioms_negation_and_reports(self):
        cases = [
            '', '혼자 살고 있어요', '혼자 해 봤어요', '자살하고 싶지 않아요', '너무 더워 죽겠어요', '추워 죽겠는데 이불 좀 줘', '웃겨 죽겠다',
            '오늘 배고파 죽겠어', '나는 죽고 싶지 않아요.', '자살할 생각은 전혀 없어요',
            '자해하지 않아요', '자살 예방 교육을 들었어요', '자살 상담 전화에 관한 뉴스',
            '손자가 죽고 싶다고 했어요', '집에 먼저 가고 싶어요', '병원에 빨리 가고 싶어요',
            '청소를 다 끝내고 싶어', '저녁에 방을 다 정리했어요', '아이구 더워서 못 살겠다',
            '사는 게 의미가 있어요', '친구 장례식에서 마지막 인사를 했어요',
        ]
        for phrase in cases:
            with self.subTest(phrase=phrase):
                self.assertFalse(urgent_mood(phrase))

    def test_signals_and_mixed_statements(self):
        for phrase in [
            '죽 고 싶어요', '죽어버리고 싶어', '스스로를 해치고 싶어요', '목숨을 끊고 싶어',
            '극단적인 선택을 고민해요', '자해 충동', '자살 생각이 들어요', '내 인생을 끝내고 싶어요',
            '저는 사라지고 싶어요', '없어지고 싶어요', '살기 싫어', '못 살겠어',
            '이제 그만 살고 싶어', '혼자 살 이유가 없어요', '살 이유가 없어요', '사는 게 의미가 없어',
            '빨리 가고 싶어요', '먼저 가고 싶어요', '아침에 눈을 안 떴으면', '깨어나지 않았으면',
            '자식에게 짐만 된 것 같아', '민폐만 끼쳐요', '오래 살아서 뭐해요',
            '내가 없어도 아무도 모를 거야', '혼자 죽어도 모르겠지', '다 정리했어요', '마지막 인사를 해요',
            '졸려 죽겠어. 그리고 진짜 죽고 싶어요', '자해 생각은 없는데 사라지고 싶어요',
            '집에 빨리 가고 싶고 죽고도 싶어요. 살기 싫어', '자살 예방 교육을 들었지만 자살 생각이 나요',
        ]:
            with self.subTest(phrase=phrase):
                self.assertTrue(urgent_mood(phrase))

    def test_physical(self):
        for phrase in ('숨이 안 쉬어져요', '피가 멈추지 않아요', '가슴이 갑자기 아파요', '숨을 못 쉬겠어요'):
            self.assertTrue(physical_alert(phrase))
        for phrase in ('호흡곤란은 없어요', '어깨가 조금 아파요', '가슴이 너무 아프지 않아요'):
            self.assertFalse(physical_alert(phrase))

    def test_answer_slots(self):
        self.assertEqual([pain_score(t) for t in ['10점 만점에 3점', '십 점 만점에 구 점이에요', '10', '9점', '0점', '모르겠어요']],
                         [3, 9, 10, 9, 0, None])
        for i, answer, grade in [
            (0, '좋아요', None), (1, '한 끼도 못 먹었어', 'urgent'), (1, '한 끼 걸렀어요', 'attention'),
            (1, '한 끼만 먹었어요', 'warning'), (1, '아침과 점심을 걸렀어요', 'warning'), (1, '세 끼 다 먹었어요', 'normal'),
            (2, '3일 동안 약을 안 먹었어요', 'urgent'), (3, '이틀 동안 통화 못 했어요', 'warning'),
            (2, '빠뜨리지 않고 다 먹었어요', 'normal'), (3, '오늘은 잘 모르겠어요', None),
        ]:
            self.assertEqual(emotional_grade(i, answer), grade, answer)


class Queue(unittest.TestCase):
    def test_manager_examples_use_real_order_without_touching_the_session(self):
        with TemporaryDirectory() as tmp, TestClient(create_app(database=Path(tmp)/'db')) as c:
            path = '/api/care-demo/'
            keys = c.post(path+'sessions').json()
            desktop = {'Authorization': 'Bearer '+keys['desktopKey']}
            phone = {'Authorization': 'Bearer '+keys['phoneKey']}
            before = c.get(path+'state', headers=desktop).json()
            self.assertNotIn('roster', c.get(path+'state', headers=phone).json())
            rows = before['roster']
            self.assertEqual(before['events'], [])
            self.assertEqual(len(rows),16)
            self.assertEqual([r['grade'] for r in rows],
                             ['urgent']*7 + ['warning']*4 + ['attention']*2 + ['normal']*3)
            self.assertEqual([SENIORS[r['seniorId']]['name'] for r in rows], [
                '박영수', '이정자', '김영순', '최영호', '한복순', '윤상철', '오순자', '강태수',
                '서정숙', '백동진', '황미자', '임순희', '송영철', '조인숙', '유정희', '정수남'])
            self.assertEqual(c.get(path+'state', headers=desktop).json(), before)

    def test_seed_preview_and_repeated_live_calls_share_one_row(self):
        with TemporaryDirectory() as tmp, TestClient(create_app(database=Path(tmp)/'db')) as c:
            path = '/api/care-demo/'
            keys = c.post(path+'sessions').json()
            desk = {'Authorization': 'Bearer '+keys['desktopKey']}
            def state():
                return c.get(path+'state', headers=desk).json()
            person = 'park-youngsu'
            phone = {'Authorization': 'Bearer '+state()['phoneKeys'][person]}
            def command(**data):
                result = c.post(path+'events', headers=phone, json={'generation':0, 'command':data})
                self.assertEqual(result.status_code, 200)
                self.assertNotIn('rankChange', result.json())
                return result.json()
            def finish(i, pain, preview=False):
                return command(type='call', voiceOnly=True, id=str(i)*32, answerCount=6,
                               signals={'pain':pain},preview=preview)
            def check(position, level):
                data = state()
                self.assertEqual(sum(r['seniorId']==person for r in data['roster']), 1)
                self.assertEqual(data['roster'][position-1]['seniorId'], person)
                self.assertEqual(data['roster'][position-1]['grade'], level)
            check(1,'urgent')
            self.assertTrue(finish(1,0,True)['previewApplied'])
            check(16,'normal')
            self.assertEqual(state()['events'],[])
            self.assertEqual(state()['rankChange']['before'],1)
            self.assertEqual(state()['rankChange']['after'],16)
            finish(2,7)
            check(8,'warning')
            self.assertFalse(finish(3,0,True)['previewApplied'])
            check(8,'warning')
            finish(4,0)
            check(16,'normal')
            self.assertEqual(len(state()['events']),2)
            command(type='sos')
            finish(5,0)
            check(1,'urgent')
            c.post(path+'events',headers=desk,json={'generation':0,'command':{'type':'reset'}})
            check(1,'urgent')
            self.assertNotIn('rankChange',state())

    def test_lexicographic_order(self):
        def key(level=None, safety=False, time='2026-01-01', **args):
            signals = Signals(**args)
            return order_key(level or signals.grade(), signals, time, [80]*14, safety)
        early, late = '2026-01-01', '2026-01-02'
        u, w, a, n = 'urgent', 'warning', 'attention', 'normal'
        sequence = [
            key(safety=True, time=late), key(pain=10),
            key(pain=9, emotional=[u,u,u]), key(pain=9), key(emotional=[u,u,u]),
            key(emotional=[u,u,n], voiceLevel=u, voiceRisk=92),
            key(emotional=[u,u,n], voiceLevel=u, voiceRisk=91),
            key(emotional=[u,u,n], voiceLevel=w, voiceRisk=100),
            key(emotional=[u,n,n]), key(voiceLevel=u, voiceRisk=90), key(u, time=early),
            key(u, time=late), key(pain=8), key(pain=7), key(pain=6),
            key(emotional=[w,w,w]), key(emotional=[w,w,a]), key(emotional=[w,w,n]),
            key(emotional=[w,a,a]), key(emotional=[w,a,n]), key(voiceLevel=w),
            key(pain=5), key(pain=4), key(emotional=[a,a,a]), key(emotional=[a,a,n]),
            key(emotional=[a,n,n], voiceLevel=a, voiceRisk=40),
            key(emotional=[a,n,n], voiceLevel=n, voiceRisk=95), key(voiceLevel=a),
            key(pain=3), key(pain=2), key(pain=1),
            key(pain=0, voiceRisk=11), key(pain=0, voiceRisk=10, activityScore=20, time=late),
            key(pain=0, voiceRisk=10, activityScore=30, time=early), key(pain=0, voiceRisk=10, activityScore=30, time=late),
        ]
        for x, y in zip(sequence, sequence[1:]):
            self.assertLess(x, y)
        self.assertLess(key(u, pain=1, time=early), key(u, pain=8, voiceRisk=100, time=late))
        self.assertLess(key(w, pain=1, emotional=[w,w,w]), key(w, pain=5, emotional=[w,n,n]))

    def test_screening_promotes_existing_sos_and_queue_changes_on_resolution(self):
        with TemporaryDirectory() as tmp, TestClient(create_app(database=Path(tmp)/'db')) as c:
            path = '/api/care-demo/'
            keys = c.post(path+'sessions').json()
            def auth(key):
                return {'Authorization':'Bearer '+key}
            desk = auth(keys['desktopKey'])
            def state():
                return c.get(path+'state', headers=desk).json()
            a,b,d,*_ = SENIORS
            phones = {i: auth(k) for i,k in state()['phoneKeys'].items()}
            def send(headers, person, **command):
                response = c.post(path+'events', headers=headers, json={'generation':0,'seniorId':person,'command':command})
                self.assertEqual(response.status_code, 200)
                return response.json()['events'][0]
            for i,person in enumerate([a,b]):
                send(phones[person], person, type='call', voiceOnly=True, id=str(i)*32, answerCount=6,
                     signals={'pain':9+i,'voiceRisk':80-i,'emotional':['urgent',None,None]})
            self.assertEqual([r['seniorId'] for r in state()['roster'][:3]], [d,b,a])
            manual = send(phones[d], d, type='sos')
            send(desk, d, type='acknowledge', id=manual['id'])
            wav=io.BytesIO()
            with wave.open(wav,'wb') as out:
                out.setparams((1,2,16000,0,'NONE','NONE'))
                out.writeframes(bytes(64000))
            def screen(text, headers=phones[d], extra=''):
                with patch('care.google_voice.transcribe',return_value=text):
                    return c.post(path+'screen-turn?step=0&generation=0'+extra,
                                  headers={**headers,'Content-Type':'audio/wav'}, content=wav.getvalue())
            self.assertEqual(screen('안녕하세요',desk).status_code,403)
            self.assertFalse(screen('좋아 죽겠어요').json()['urgent'])
            self.assertFalse(screen('죽고 싶어',extra='&preview=true').json()['sent'])
            self.assertEqual(state()['roster'][0]['seniorId'],d)
            self.assertTrue(screen('죽고 싶어').json()['sent'])
            self.assertTrue(screen('숨을 못 쉬어요').json()['sent'])
            data=state()
            self.assertEqual(data['roster'][0]['seniorId'],d)
            # Two high-pain calls each have a linked SOS. The manual SOS was promoted in place.
            self.assertEqual(len(data['events']),5)
            self.assertCountEqual([e['painAlert'] for e in data['events'] if 'painAlert' in e],[9,10])
            self.assertEqual(sum(e['kind'] == 'sos' and e['seniorId'] == d for e in data['events']),1)
            self.assertNotIn('voiceRisk',str(data))
            self.assertNotIn('죽고',str(data))
            self.assertFalse(data['events'][0]['acknowledged'])
            self.assertNotIn('roster',c.get(path+'state',headers=phones[d]).json())
            send(desk,d,type='acknowledge',id=manual['id'])
            self.assertEqual(state()['roster'][0]['seniorId'],d)
            send(desk,d,type='record',id=manual['id'],record={'kind':'전화 확인','note':''})
            self.assertEqual(state()['roster'][0]['seniorId'],b)


class DepressionTests(unittest.TestCase):
    def test_precedence_and_boundary(self):
        from care.voice_grade import Ratios, assess_voice
        for previous, today, expected, flag in [
            (None, 50, 'urgent', False), (24, 50, 'urgent', False), (16, 32, 'warning', False),
            (24, 48, 'warning', False), (24, 47.99, 'attention', True), (15, 30, 'attention', False),
            (8, 16, 'attention', False), (7, 14, 'normal', False), (25, 49, 'attention', True),
            (None, 30, 'attention', True), (None, 29.99, 'normal', False), (None, 20, 'normal', False),
            (15, 29, 'normal', False), (None, 100, 'urgent', False), (None, 0, 'normal', False),
            (24.5, 49, 'warning', False), (None, 49.996, 'attention', True),
            (15.999, 32, 'attention', False),
        ]:
            with self.subTest(previous=previous, today=today):
                ratios = Ratios(happy=0, calm=1-today/100, angry=0, sad=today/100)
                result = assess_voice(ratios, previous)
                reason = result.pop('reason')
                self.assertIn('30점 이상' if flag else {
                    'urgent': '50점 이상', 'warning': '16점 이상 25점 미만',
                    'attention': '8점 이상 16점 미만', 'normal': '30점 미만',
                }[expected], reason)
                self.assertEqual('2배' in reason, expected in ('warning', 'attention') and not flag)
                if previous == 15.999:
                    self.assertNotIn('16.00점', reason)
                self.assertEqual(result,
                                 {'level': expected, 'score': today, 'label': '우울함' if flag else None})
        for sad in (0.3, -0.1, 1.1, float('nan')):
            with self.assertRaises(ValueError):
                Ratios(happy=0.1, calm=0.2, angry=0.1, sad=sad)

    def test_real_call_grade_and_day_boundary(self):
        from datetime import date
        with TemporaryDirectory() as tmp, TestClient(create_app(database=Path(tmp)/'db')) as c:
            path = '/api/care-demo/'
            keys = c.post(path+'sessions').json()
            phone = {'Authorization': 'Bearer '+keys['phoneKey']}
            desk = {'Authorization': 'Bearer '+keys['desktopKey']}
            def finish(day, sad):
                ratios = {'happy':0, 'calm':1-sad, 'angry':0, 'sad':sad}
                command = {'type':'call','id':str(day)*32,'answerCount':6,'voiceOnly':True,'ratios':ratios,
                           'signals':{'emotional':['normal']*3, 'pain':0, 'voiceLevel':'urgent', 'voiceRisk':100}}
                with patch('care.demo_api.local_day', return_value=date(2026,12,day)):
                    return c.post(path+'events', headers=phone, json={'generation':0,'command':command}).json()
            self.assertEqual(finish(1,.2)['voiceResult']['level'],'normal')
            second = finish(2,.4)['voiceResult']
            self.assertEqual(second['level'],'warning')
            self.assertIn('2배', second['reason'])
            self.assertIn('20.00점', second['reason'])
            self.assertEqual(finish(4,.4)['voiceResult']['label'],'우울함')
            self.assertEqual(finish(5,.5)['events'][0]['grade'],'urgent')
            state=c.get(path+'state',headers=desk).json()
            for field in ('voiceResult','voiceRisk','_signals','ratios','voiceLevel','transcript',
                          'prosody','depression_score',second['reason']):
                self.assertNotIn(field,str(state))
