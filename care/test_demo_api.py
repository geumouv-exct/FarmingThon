import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from care.demo_api import DEFAULT_SENIOR_ID, SENIORS, clock_ms, create_app, event_level


class CareDemoTest(unittest.TestCase):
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

    def test_three_phone_links_are_scoped_to_their_senior(self):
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

            first, second, third = SENIORS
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
                self.assertEqual(len(state['phoneKeys']), 3)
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
