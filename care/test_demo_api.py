import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from care import google_voice
from care.demo_api import DEFAULT_SENIOR_ID, SENIORS, clock_ms, create_app, event_level


class CareDemoTest(unittest.TestCase):
    def test_senior_questions_and_speech_access(self):
        self.assertEqual([q['section'] for q in google_voice.QUESTIONS], ['정서'] * 4 + ['육체'] * 2)
        for i, q in enumerate(google_voice.QUESTIONS):
            self.assertTrue(google_voice.PROMPTS[f'ask-{i}'].endswith(q.get('spoken', q['question'])))
        with TemporaryDirectory() as temp, TestClient(create_app(database=Path(temp) / 'demo.sqlite')) as client:
            keys = client.post('/api/care-demo/sessions').json()
            desktop = {'Authorization': 'Bearer ' + keys['desktopKey']}
            phone = {'Authorization': 'Bearer ' + keys['phoneKey']}
            path = '/api/care-demo/speech/'
            self.assertEqual(client.post(path + 'ask-0', headers=desktop).status_code, 403)
            self.assertEqual(client.post(path + 'arbitrary', headers=phone).status_code, 404)
            with patch.object(google_voice, 'prompt_audio', return_value=b'mp3') as synth:
                audio = client.post(path + 'ask-4', headers=phone)
                synth.assert_called_once_with('ask-4')
                self.assertEqual(audio.headers['content-type'], 'audio/mpeg')
                self.assertEqual(audio.content, b'mp3')

    def test_six_voice_answers_only_share_completion(self):
        with TemporaryDirectory() as temp, TestClient(create_app(database=Path(temp) / 'demo.sqlite')) as client:
            keys = client.post('/api/care-demo/sessions').json()
            phone = {'Authorization': 'Bearer ' + keys['phoneKey']}
            def finish(count, voice):
                command = {'type': 'call', 'id': 'c' * 32, 'answerCount': count, 'voiceOnly': voice}
                return client.post('/api/care-demo/events', headers=phone, json={'generation': 0, 'command': command})
            self.assertEqual(finish(5, False).status_code, 422)
            self.assertEqual(finish(7, True).status_code, 422)
            events = finish(6, True).json()['events']
            self.assertEqual(len(events), 1)
            self.assertEqual((events[0]['kind'], events[0]['answerCount']), ('call', 6))
            self.assertTrue({'scenario', 'level', 'emotion_percentages', 'transcript'}.isdisjoint(events[0]))

    def test_analysis_is_phone_only_and_not_shared_with_desktop(self):
        with TemporaryDirectory() as temp, TestClient(create_app(database=Path(temp) / 'demo.sqlite')) as client:
            keys = client.post('/api/care-demo/sessions').json()
            desktop = {'Authorization': 'Bearer ' + keys['desktopKey']}
            phone = {'Authorization': 'Bearer ' + keys['phoneKey']}
            path = '/api/care-demo/analysis'
            self.assertEqual(client.post(path).status_code, 404)
            self.assertEqual(client.post(path, headers=desktop).status_code, 403)
            self.assertEqual(client.post(path, headers=phone).status_code, 415)
            self.assertEqual(client.post(path, headers={**phone, 'Content-Type': 'audio/wav'},
                                         content=b'bad').status_code, 422)
            command = {'type': 'call', 'id': 'a' * 32, 'answerCount': 1, 'voiceOnly': True,
                       'emotion_percentages': {'happy': 100}, 'transcript': 'private'}
            response = client.post('/api/care-demo/events', headers=phone,
                                   json={'generation': 0, 'command': command})
            self.assertEqual(response.status_code, 200)
            events = client.get('/api/care-demo/state', headers=desktop).json()['events']
            self.assertEqual(len(events), 1)
            self.assertTrue(events[0]['voiceOnly'])
            self.assertTrue({'scenario', 'emotion_percentages', 'transcript'}.isdisjoint(events[0]))

    def test_sos_source_is_shared_and_duplicate_requests_keep_the_original_source(self):
        with TemporaryDirectory() as temp, TestClient(create_app(database=Path(temp) / 'demo.sqlite')) as client:
            keys = client.post('/api/care-demo/sessions').json()
            desktop = {'Authorization': 'Bearer ' + keys['desktopKey']}
            phone = {'Authorization': 'Bearer ' + keys['phoneKey']}

            def submit(headers, **command):
                return client.post('/api/care-demo/events', headers=headers, json={'generation': 0, 'command': command})

            self.assertEqual(submit(phone, type='sos', source='family').status_code, 403)
            for inputs, source in [(phone, 'senior'), (desktop, 'manager'), (desktop, 'family')]:
                command = {'type': 'sos'} if source == 'senior' else {'type': 'sos', 'source': source}
                event = submit(inputs, **command).json()['events'][0]
                self.assertEqual(event['source'], source)
                duplicate = submit(desktop, type='sos', source='manager').json()['events'][0]
                self.assertEqual(duplicate['id'], event['id'])
                self.assertEqual(duplicate['source'], source)
                confirmed = submit(desktop, type='acknowledge', id=event['id']).json()['events'][0]
                self.assertGreaterEqual(confirmed['acknowledgedAt'], confirmed['time'])
                action = {'kind': '전화 확인', 'note': '연결 확인'}
                completed = submit(desktop, type='record', id=event['id'], record=action).json()['events'][0]
                self.assertEqual(completed['source'], source)
                self.assertGreaterEqual(completed['action']['time'], completed['acknowledgedAt'])

    def test_all_phone_links_are_scoped_to_their_senior(self):
        with TemporaryDirectory() as temp, TestClient(create_app(database=Path(temp) / 'demo.sqlite')) as client:
            keys = client.post('/api/care-demo/sessions').json()
            desktop = {'Authorization': 'Bearer ' + keys['desktopKey']}
            snapshot = client.get('/api/care-demo/state', headers=desktop).json()
            self.assertEqual(set(snapshot['phoneKeys']), set(SENIORS))
            self.assertEqual(snapshot['phoneKeys'][DEFAULT_SENIOR_ID], keys['phoneKey'])

            phones = {senior: {'Authorization': 'Bearer ' + key} for senior, key in snapshot['phoneKeys'].items()}

            def submit(headers, senior_id=None, **command):
                return client.post('/api/care-demo/events', headers=headers,
                                   json={'generation': 0, 'seniorId': senior_id, 'command': command})

            first, second, third, *others = SENIORS
            self.assertEqual(submit(phones[first], second, type='sos').status_code, 403)
            first_event = submit(phones[first], type='sos').json()['events'][0]
            second_event = submit(phones[second], type='sos').json()['events'][0]
            third_event = submit(phones[third], type='call', id='3' * 32, answerCount=3).json()['events'][0]
            self.assertEqual([first_event['seniorId'], second_event['seniorId'], third_event['seniorId']], [first, second, third])
            self.assertEqual(event_level(third_event), 'normal')

            self.assertEqual(submit(desktop, first, type='acknowledge', id=second_event['id']).status_code, 400)
            self.assertEqual(submit(desktop, second, type='acknowledge', id=second_event['id']).status_code, 200)
            self.assertEqual(submit(desktop, second, type='record', id=second_event['id'],
                                    record={'kind': '전화 확인', 'note': '이정자 통화 확인'}).status_code, 200)
            for expected_id, phone in phones.items():
                state = client.get('/api/care-demo/state', headers=phone).json()
                self.assertEqual(state['seniorId'], expected_id)
                self.assertNotIn('phoneKeys', state)
                if expected_id in others:
                    self.assertEqual(state['events'], [])
                    continue
                self.assertEqual(len(state['events']), 1)
                self.assertEqual(state['events'][0]['seniorId'], expected_id)
                if expected_id == second:
                    self.assertEqual(state['events'][0]['action']['note'], '이정자 통화 확인')
                else:
                    self.assertIsNone(state['events'][0]['action'])

    def test_existing_single_senior_link_and_records_are_preserved(self):
        with TemporaryDirectory() as temp:
            database = Path(temp) / 'demo.sqlite'
            with TestClient(create_app(database=database)):
                with closing(sqlite3.connect(database)) as db:
                    snapshot = {'version': 1, 'generation': 0, 'events': [{'id': 'old-event', 'kind': 'sos', 'action': None}]}
                    db.execute('INSERT INTO care_demo_sessions VALUES (?, ?, ?, ?, ?)',
                               ('legacy-desktop', 'legacy-phone', clock_ms() + 60000, 1, json.dumps(snapshot)))
                    db.commit()

            with TestClient(create_app(database=database)) as client:
                response = client.get('/api/care-demo/state', headers={'Authorization': 'Bearer legacy-phone'})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()['seniorId'], DEFAULT_SENIOR_ID)
                self.assertEqual(response.json()['events'][0]['seniorId'], DEFAULT_SENIOR_ID)
                state = client.get('/api/care-demo/state', headers={'Authorization': 'Bearer legacy-desktop'}).json()
                self.assertEqual(len(state['phoneKeys']), len(SENIORS))
                self.assertEqual(state['phoneKeys'][DEFAULT_SENIOR_ID], 'legacy-phone')

    def test_both_roles_share_decisions_and_actions_after_restart(self):
        with TemporaryDirectory() as temp:
            database = Path(temp) / 'demo.sqlite'
            with TestClient(create_app(database=database)) as client:
                keys = client.post('/api/care-demo/sessions').json()
                desktop = {'Authorization': 'Bearer ' + keys['desktopKey']}
                phone = {'Authorization': 'Bearer ' + keys['phoneKey']}

                def submit(headers, **command):
                    return client.post('/api/care-demo/events', headers=headers, json={'generation': 0, 'command': command})

                normal = submit(desktop, type='sample-call', scenario='normal').json()['events'][0]
                self.assertEqual(event_level(normal), 'normal')
                self.assertEqual(submit(desktop, type='record', id=normal['id'], record={'kind': '전화 확인', 'note': ''}).status_code, 400)
                self.assertEqual(submit(phone, type='sample-call', scenario='warning').status_code, 403)

                with ThreadPoolExecutor() as executor:
                    changes = [
                        executor.submit(submit, desktop, type='sample-call', scenario='attention'),
                        executor.submit(submit, phone, type='call', id='1' * 32, answerCount=3),
                        executor.submit(submit, phone, type='sos'),
                        executor.submit(submit, phone, type='sos'),
                    ]
                    self.assertTrue(all(change.result().status_code == 200 for change in changes))

                events = client.get('/api/care-demo/state', headers=desktop).json()['events']
                self.assertCountEqual([event_level(event) for event in events], ['attention', 'normal', 'urgent', 'warning'])
                sos = next(event for event in events if event['kind'] == 'sos')
                finish = {'type': 'record', 'id': sos['id'], 'record': {'kind': '전화 확인', 'note': '통화로 상태 확인'}}
                self.assertEqual(submit(desktop, **finish).status_code, 400)
                self.assertEqual(submit(desktop, type='acknowledge', id=sos['id']).status_code, 200)
                self.assertEqual(submit(desktop, **finish).status_code, 200)

            with TestClient(create_app(database=database)) as client:
                response = client.get('/api/care-demo/state', headers=phone)
                completed = next(event for event in response.json()['events'] if event['id'] == sos['id'])
                self.assertTrue(completed['acknowledged'])
                self.assertEqual(completed['action']['note'], '통화로 상태 확인')


if __name__ == '__main__':
    unittest.main()
