import json
import os
import sqlite3
from contextlib import asynccontextmanager, closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from time import time_ns
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field


CARE_DIR = Path(__file__).resolve().parent
PROJECT_DIR = CARE_DIR.parent
FIXTURES = json.loads((CARE_DIR / 'shared/care-demo.json').read_text(encoding='utf-8'))
SENIORS = FIXTURES['seniors']
DEFAULT_SENIOR_ID = 'kim-youngsoon'
QUESTION_COUNT = len(FIXTURES['questions'])
SESSION_DURATION_MS = 2 * 60 * 60 * 1000
COMMANDS = {
    'phone': {'call', 'sos'},
    'desktop': {'sample-call', 'sos', 'acknowledge', 'record', 'reset'},
}


class Call(BaseModel):
    type: Literal['call']
    id: Annotated[str, Field(pattern=r'^[\da-f]{32}$')]
    answer_count: Annotated[int, Field(alias='answerCount', strict=True, ge=1, le=QUESTION_COUNT)]


class SampleCall(BaseModel):
    type: Literal['sample-call']
    scenario: Literal['normal', 'attention', 'warning']


class Sos(BaseModel):
    type: Literal['sos']
    source: Literal['manager', 'family'] | None = None


class Reset(BaseModel):
    type: Literal['reset']


class Acknowledge(BaseModel):
    type: Literal['acknowledge']
    id: str


class Action(BaseModel):
    kind: str
    note: Annotated[str, Field(max_length=300)]


class Record(BaseModel):
    type: Literal['record']
    id: str
    record: Action


class EventRequest(BaseModel):
    generation: Annotated[int, Field(strict=True, ge=0)]
    senior_id: Annotated[str | None, Field(alias='seniorId')] = None
    command: Annotated[Call | SampleCall | Sos | Reset | Acknowledge | Record, Field(discriminator='type')]


def clock_ms():
    return time_ns() // 1_000_000


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def event_level(event):
    if event['kind'] == 'sos':
        return 'urgent'
    scenario = FIXTURES['scenarios'][event.get('scenario', 'warning')]
    levels = {answer['level'] for answer in scenario['answers'][:event['answerCount']]}
    if 'warning' in levels:
        return 'warning'
    return 'attention' if 'attention' in levels else 'normal'


def add_event(events, senior_id, kind, event_id, **data):
    events.insert(0, {'id': event_id, 'seniorId': senior_id, 'time': timestamp(), 'kind': kind,
                      'acknowledged': False, 'action': None, **data})


def apply_command(snapshot, command, senior_id, role):
    events = snapshot['events']
    senior_events = [event for event in events if event['seniorId'] == senior_id]
    if command.type == 'reset':
        snapshot['generation'] += 1
        events.clear()
    elif command.type == 'sos':
        if role == 'phone' and command.source:
            raise HTTPException(403, '어르신 화면에서는 본인 명의로 SOS를 요청할 수 있어요.')
        if any(event['kind'] == 'sos' and not event['action'] for event in senior_events):
            return False
        source = 'senior' if role == 'phone' else command.source or 'manager'
        add_event(events, senior_id, 'sos', str(uuid4()), source=source)
    elif command.type == 'call':
        if any(event['id'] == command.id for event in senior_events):
            return False
        add_event(events, senior_id, 'call', command.id,
                  scenario=SENIORS[senior_id]['defaultScenario'], answerCount=command.answer_count)
    elif command.type == 'sample-call':
        add_event(events, senior_id, 'call', str(uuid4()), scenario=command.scenario, answerCount=QUESTION_COUNT)
    else:
        target = next((event for event in senior_events if event['id'] == command.id), None)
        if target is None:
            raise HTTPException(400, '시연 기록을 확인해 주세요.')
        if target['action']:
            return False
        if command.type == 'acknowledge':
            if target['kind'] != 'sos':
                raise HTTPException(400, 'SOS 요청만 접수할 수 있어요.')
            if target['acknowledged']:
                return False
            target['acknowledged'] = True
            target['acknowledgedAt'] = timestamp()
        else:
            action = command.record
            allowed = FIXTURES['actions'][event_level(target)]
            if (target['kind'] == 'sos' and not target['acknowledged']) or action.kind not in allowed:
                raise HTTPException(400, '판정 단계에 맞는 조치를 선택해 주세요.')
            target['action'] = {'kind': action.kind, 'note': action.note.strip(), 'time': timestamp()}
    snapshot['version'] += 1
    return True


def register_phones(db, desktop_key, first_phone_key):
    db.executemany('''INSERT INTO care_demo_phones (desktop_key, senior_id, phone_key)
        VALUES (?, ?, ?) ON CONFLICT (desktop_key, senior_id) DO NOTHING''',
        [(desktop_key, senior_id, first_phone_key if senior_id == DEFAULT_SENIOR_ID else str(uuid4()))
         for senior_id in SENIORS])


def load_snapshot(row):
    snapshot = json.loads(row['snapshot'])
    for event in snapshot['events']:
        event.setdefault('seniorId', DEFAULT_SENIOR_ID)
    return snapshot


def session_view(db, row, snapshot):
    senior_id = row['senior_id']
    if senior_id:
        return {**snapshot, 'seniorId': senior_id,
                'events': [event for event in snapshot['events'] if event['seniorId'] == senior_id]}
    phones = db.execute('SELECT senior_id, phone_key FROM care_demo_phones WHERE desktop_key = ?',
                        (row['desktop_key'],)).fetchall()
    return {**snapshot, 'phoneKeys': {phone['senior_id']: phone['phone_key'] for phone in phones}}


def create_app(database=None, public_url=None):
    database = Path(database or os.environ.get('CARE_DB') or PROJECT_DIR / 'data/care-demo.sqlite')
    public_url = (public_url or os.environ.get('CARE_PUBLIC_URL') or '').rstrip('/')

    @contextmanager
    def connection():
        with closing(sqlite3.connect(database, timeout=5)) as db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            with db:
                yield db

    @asynccontextmanager
    async def lifespan(_app):
        database.parent.mkdir(parents=True, exist_ok=True)
        with connection() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('''CREATE TABLE IF NOT EXISTS care_demo_sessions (
                desktop_key TEXT PRIMARY KEY, phone_key TEXT NOT NULL UNIQUE, expires_at BIGINT NOT NULL,
                version INT NOT NULL, snapshot TEXT NOT NULL
            )''')
            db.execute('''CREATE TABLE IF NOT EXISTS care_demo_phones (
                desktop_key TEXT NOT NULL REFERENCES care_demo_sessions(desktop_key) ON DELETE CASCADE,
                senior_id TEXT NOT NULL, phone_key TEXT NOT NULL UNIQUE,
                PRIMARY KEY (desktop_key, senior_id)
            )''')
            sessions = db.execute('SELECT desktop_key, phone_key FROM care_demo_sessions WHERE expires_at > ?',
                                  (clock_ms(),)).fetchall()
            for session in sessions:
                register_phones(db, session['desktop_key'], session['phone_key'])
        yield

    app = FastAPI(title='동행AI 시연 API', lifespan=lifespan)

    @app.exception_handler(HTTPException)
    async def http_error(_request, error):
        return JSONResponse({'error': error.detail}, status_code=error.status_code)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request, _error):
        return JSONResponse({'error': '시연 기록을 확인해 주세요.'}, status_code=422)

    @app.middleware('http')
    async def cache_policy(request, call_next):
        response = await call_next(request)
        if request.url.path.startswith('/api/'):
            response.headers['Cache-Control'] = 'no-store'
        return response

    def get_session(db, authorization):
        scheme, _, key = (authorization or '').partition(' ')
        row = None
        if scheme.lower() == 'bearer' and key:
            row = db.execute('''SELECT desktop_key, snapshot, NULL AS senior_id FROM care_demo_sessions
                WHERE desktop_key = ? AND expires_at > ?
                UNION ALL
                SELECT session.desktop_key, session.snapshot, phone.senior_id FROM care_demo_phones AS phone
                JOIN care_demo_sessions AS session ON session.desktop_key = phone.desktop_key
                WHERE phone.phone_key = ? AND session.expires_at > ?''',
                (key, clock_ms(), key, clock_ms())).fetchone()
        if row is None:
            raise HTTPException(404, '시연 연결이 만료됐어요. 컴퓨터에서 새 시연을 열어 주세요.')
        return row

    @app.get('/api/config')
    def config():
        return {'demo': True, 'demoOnly': True, 'mobile': f'{public_url}/mobile' if public_url else None}

    @app.post('/api/care-demo/sessions', status_code=201)
    def new_session():
        now = clock_ms()
        desktop_key, phone_key = str(uuid4()), str(uuid4())
        snapshot = {'version': 0, 'generation': 0, 'events': []}
        with connection() as db:
            db.execute('DELETE FROM care_demo_sessions WHERE expires_at <= ?', (now,))
            db.execute('''INSERT INTO care_demo_sessions (desktop_key, phone_key, expires_at, version, snapshot)
                VALUES (?, ?, ?, ?, ?)''', (desktop_key, phone_key, now + SESSION_DURATION_MS, 0, json.dumps(snapshot)))
            register_phones(db, desktop_key, phone_key)
        return {'desktopKey': desktop_key, 'phoneKey': phone_key}

    @app.get('/api/care-demo/state')
    def state(authorization: Annotated[str | None, Header()] = None):
        with connection() as db:
            row = get_session(db, authorization)
            return session_view(db, row, load_snapshot(row))

    @app.post('/api/care-demo/events')
    def submit_event(body: EventRequest, authorization: Annotated[str | None, Header()] = None):
        with connection() as db:
            db.execute('BEGIN IMMEDIATE')
            row = get_session(db, authorization)
            assigned_senior = row['senior_id']
            role = 'phone' if assigned_senior else 'desktop'
            if body.command.type not in COMMANDS[role]:
                raise HTTPException(403, '이 화면에서 처리할 수 없는 요청이에요.')
            if assigned_senior and body.senior_id and assigned_senior != body.senior_id:
                raise HTTPException(403, '이 어르신의 시연 기록에 접근할 수 없어요.')
            senior_id = assigned_senior or body.senior_id or DEFAULT_SENIOR_ID
            if senior_id not in SENIORS:
                raise HTTPException(400, '시연 대상 어르신을 확인해 주세요.')
            snapshot = load_snapshot(row)
            if body.generation != snapshot['generation']:
                raise HTTPException(409, '시연이 초기화됐어요. 현재 화면에서 다시 진행해 주세요.')
            if apply_command(snapshot, body.command, senior_id, role):
                db.execute('UPDATE care_demo_sessions SET version = ?, snapshot = ? WHERE desktop_key = ?',
                           (snapshot['version'], json.dumps(snapshot, ensure_ascii=False), row['desktop_key']))
            return session_view(db, row, snapshot)

    return app


app = create_app()


if __name__ == '__main__':
    import uvicorn

    uvicorn.run(app, host=os.environ.get('CARE_HOST', '127.0.0.1'), port=int(os.environ.get('PORT', '4173')), access_log=False)
