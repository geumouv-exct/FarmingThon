import json
import os
import sqlite3
import wave
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from multiprocessing import get_context
from tempfile import TemporaryDirectory
from contextlib import asynccontextmanager, closing, contextmanager
from datetime import datetime, timezone, timedelta
from pathlib import Path
from time import time_ns
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import google_voice
from .member_records import KST, LOCATIONS, Member, pain_locations, question_report
from .assessment import assess_call, service_region, services
from .interpret import accumulate_days, answer, danger, extract, pain_reading, wants_contact
from .voice_grade import Ratios, assess_voice
from .triage import Signals, roster


CARE_DIR = Path(__file__).resolve().parent
PROJECT_DIR = CARE_DIR.parent
FIXTURES = json.loads((CARE_DIR / 'shared/care-demo.json').read_text(encoding='utf-8'))
SENIORS = FIXTURES['seniors']
DEFAULT_SENIOR_ID = 'kim-youngsoon'
QUESTION_COUNT = len(FIXTURES['questions'])
SESSION_DURATION_MS = 2 * 60 * 60 * 1000
MAX_AUDIO_BYTES = 8 * 1024 * 1024
COMMANDS = {
    'phone': {'call', 'sos'},
    'desktop': {'sample-call', 'sos', 'acknowledge', 'record', 'reset'},
}


class Call(BaseModel):
    type: Literal['call']
    completed: Annotated[bool, Field(strict=True)] = False
    preview: Annotated[bool, Field(strict=True)] = False
    signals: Signals | None = None
    ratios: Ratios | None = None
    voice_only: Annotated[bool, Field(alias='voiceOnly', strict=True)] = False
    id: Annotated[str, Field(pattern=r'^[\da-f]{32}$')]
    answer_count: Annotated[int, Field(alias='answerCount', strict=True, ge=1, le=len(google_voice.QUESTIONS))]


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


def local_day():
    return datetime.now(timezone(timedelta(hours=9))).date()


def previous_score(db, desktop_key, senior_id, today):
    # Replace this lookup with the team's daily score repository when connected.
    row = db.execute('SELECT score FROM care_voice_days WHERE desktop_key=? AND senior_id=? AND day=?',
                     (desktop_key, senior_id, (today - timedelta(days=1)).isoformat())).fetchone()
    return row['score'] if row else None


def clock_ms():
    return time_ns() // 1_000_000


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def event_level(event):
    if event['kind'] == 'sos':
        return 'urgent'
    if event.get('voiceOnly'):
        return event.get('grade') or 'normal'  # Legacy completion records have no grade.
    scenario = FIXTURES['scenarios'][event.get('scenario', 'warning')]
    levels = {answer['level'] for answer in scenario['answers'][:event['answerCount']]}
    if 'warning' in levels:
        return 'warning'
    return 'attention' if 'attention' in levels else 'normal'


def add_event(events, senior_id, kind, event_id, **data):
    events.insert(0, {'id': event_id, 'seniorId': senior_id, 'time': timestamp(), 'kind': kind,
                      'acknowledged': False, 'action': None, **data})


def pain_alarm(events, senior_id, call_id, signals, *, initial=False):
    # One outstanding SOS per person. Preserve a stronger alarm and any earlier waiting time.
    alarms = [e for e in events if e['kind'] == 'sos' and e['seniorId'] == senior_id]
    linked = next((e for e in alarms if call_id and call_id in e.get('_painCalls', [])), None)
    if linked and initial:
        return linked
    alarm = linked or next((e for e in alarms if not e['action']), None)
    if alarm is None:
        add_event(events, senior_id, 'sos', str(uuid4()), source='senior')
        alarm = events[0]
    if call_id and not linked:
        alarm.setdefault('_painCalls', []).append(call_id)
    if signals.pain >= alarm.get('_signals', {}).get('pain', 0):
        if not linked and not alarm.get('priority') and not alarm.get('manualSource'):
            alarm['acknowledged'] = False
            alarm.pop('acknowledgedAt', None)
        alarm['_signals'] = signals.model_dump()
    return alarm


def apply_command(snapshot, command, senior_id, role, *, priority=False, grade=None):
    events = snapshot['events']
    senior_events = [event for event in events if event['seniorId'] == senior_id]
    if command.type == 'reset':
        snapshot['generation'] += 1
        events.clear()
        snapshot.pop('_previews', None)
        snapshot.pop('rankChange', None)
    elif command.type == 'sos':
        if role == 'phone' and command.source:
            raise HTTPException(403, '어르신 화면에서는 본인 명의로 SOS를 요청할 수 있어요.')
        source = 'senior' if role == 'phone' else command.source or 'manager'
        manual = not priority and source in ('senior', 'family')
        pending = next((e for e in senior_events if e['kind'] == 'sos' and not e['action']), None)
        if pending:
            # Keep one open case and its existing safety/pain information.
            if not ((manual and not pending.get('manualSource')) or (priority and not pending.get('priority'))):
                return False
            received = timestamp()
            pending['acknowledged'] = False
            pending.pop('acknowledgedAt', None)
        else:
            add_event(events, senior_id, 'sos', str(uuid4()), source=source)
            pending = events[0]
            received = pending['time']
        if manual:
            pending.update(manualSource=source, manualAt=received, _manualOrder=snapshot['version'])
        elif priority:
            pending.update(priority=True, priorityAt=received)
    elif command.type == 'call':
        if not command.voice_only and command.answer_count > QUESTION_COUNT:
            raise HTTPException(422, '시연 문답 수를 확인해 주세요.')
        if any(event['id'] == command.id for event in senior_events):
            return False
        if command.preview:
            if not command.voice_only or senior_events:
                return False
            snapshot.setdefault('_previews', {})[senior_id] = {
                'id': command.id, 'kind': 'call', 'time': timestamp(), 'answerCount': command.answer_count,
                'action': None, 'voiceOnly': True, 'grade': grade,
                '_signals': command.signals.model_dump()}
        elif command.voice_only:
            add_event(events, senior_id, 'call', command.id, voiceOnly=True, answerCount=command.answer_count)
            if command.signals:
                events[0]['_signals'] = command.signals.model_dump()
                events[0]['grade'] = grade
                if (command.signals.pain or 0) >= 9:
                    call = events[0]
                    alarm = pain_alarm(events, senior_id, command.id, command.signals)
                    call['_alarm'] = alarm['id']
                    call['action'] = alarm['action']
        else:
            add_event(events, senior_id, 'call', command.id,
                      scenario=SENIORS.get(senior_id, {}).get('defaultScenario', 'normal'), answerCount=command.answer_count)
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
            if target.get('_alarm'):
                raise HTTPException(400, '연결된 SOS 요청에서 조치를 기록해 주세요.')
            allowed = FIXTURES['actions'][event_level(target)]
            if (target['kind'] == 'sos' and not target['acknowledged']) or action.kind not in allowed:
                raise HTTPException(400, '판정 단계에 맞는 조치를 선택해 주세요.')
            target['action'] = {'kind': action.kind, 'note': action.note.strip(), 'time': timestamp()}
            if target['kind'] == 'sos':
                for call in senior_events:
                    if call.get('_alarm') == target['id']:
                        call['action'] = target['action']
    if not getattr(command, 'preview', False):
        snapshot.get('_previews', {}).pop(senior_id, None)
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
        # Legacy button requests lack manualSource. Automatic SOS events have
        # either a safety flag or pain signals, even when their source is senior.
        if (event['kind'] == 'sos' and not event['action'] and 'manualSource' not in event
                and event.get('source') in ('senior', 'family') and not event.get('priority') and not event.get('_signals')):
            event.update(manualSource=event['source'], manualAt=event['time'])
    return snapshot


def manager_roster(snapshot):
    return roster(snapshot['events'], {**SENIORS, **snapshot.get('_members', {})}, FIXTURES['scenarios'], event_level,
                  snapshot.get('_previews'), local_day())


def save_book(db, row, snapshot):
    # A separate, single-use manager key lets a new session recover the last
    # 14 days without extending either the desktop or phone credential.
    key = snapshot.setdefault('_bookKey', str(uuid4()))
    cutoff = local_day() - timedelta(days=13)
    events = [e for e in snapshot['events'] if
              (e['kind'] == 'sos' and not e['action']) or
              (e.get('voiceOnly') and datetime.fromisoformat(e['time']).astimezone(KST).date() >= cutoff)]
    scores = [tuple(r) for r in db.execute(
        'SELECT senior_id, day, score FROM care_voice_days WHERE desktop_key=? AND day>=?',
        (row['desktop_key'], cutoff.isoformat()))]
    data = {'events': events, '_members': snapshot.get('_members', {}), 'scores': scores}
    db.execute('INSERT OR REPLACE INTO care_member_books VALUES (?,?,?,?)',
               (key, row['desktop_key'], clock_ms() + 14 * 86400000, json.dumps(data, ensure_ascii=False)))


def session_view(db, row, snapshot):
    senior_id = row['senior_id']
    ordered = manager_roster(snapshot) if not senior_id else []
    public_events = []
    for event in snapshot['events']:
        public = {k: v for k, v in event.items() if not k.startswith('_')}
        if not senior_id:
            data = event.get('_signals', {})
            if data.get('checks'):
                public['checks'] = data['checks']
            if data.get('contact'):
                public['contact'] = data['contact']
            if event.get('_alarm'):
                public['alarmId'] = event['_alarm']
            if event['kind'] == 'sos' and data.get('pain'):
                public['painAlert'] = data['pain']
        public_events.append(public)
    snapshot = {**snapshot, 'events': public_events}
    snapshot.pop('_previews', None)
    members = snapshot.pop('_members', {})
    book_key = snapshot.pop('_bookKey', None)
    if senior_id:
        if senior_id in members:
            snapshot['displayName'] = members[senior_id]['name']
        snapshot.pop('rankChange', None)
        return {**snapshot, 'seniorId': senior_id,
                'events': [event for event in snapshot['events'] if event['seniorId'] == senior_id]}
    phones = db.execute('SELECT senior_id, phone_key FROM care_demo_phones WHERE desktop_key = ?',
                        (row['desktop_key'],)).fetchall()
    public = {i: {k: member[k] for k in ('name', 'gender', 'scheduledTime')} for i, member in members.items()}
    return {**snapshot, 'bookKey': book_key, 'members': public, 'roster': ordered, 'phoneKeys': {phone['senior_id']: phone['phone_key'] for phone in phones}}


@lru_cache(maxsize=1)
def emotion_model():
    from voice_emotion import Predictor
    return Predictor()


def predict_emotions(path):
    return emotion_model().predict(path)


def create_app(database=None, public_url=None):
    database = Path(database or os.environ.get('CARE_DB') or PROJECT_DIR / 'data/care-demo.sqlite')
    public_url = (public_url or os.environ.get('CARE_PUBLIC_URL') or '').rstrip('/')
    model_worker: ProcessPoolExecutor

    def analyze_voice(data, transcribe):
        import soundfile as sf

        with TemporaryDirectory(prefix='care-answer-') as folder:
            path = Path(folder) / 'reply.wav'
            path.write_bytes(data)
            try:
                info = sf.info(path)
                if (info.format not in ('WAV', 'WAVEX') or info.channels not in (1, 2)
                        or not 8000 <= info.samplerate <= 96000 or not 2 <= info.duration <= 30):
                    raise ValueError
            except (ValueError, sf.LibsndfileError) as exc:
                raise HTTPException(422, '2~30초 길이의 모노 또는 스테레오 WAV를 선택해 주세요.') from exc
            # Keep transcription independent from classification of short replies.
            prediction = model_worker.submit(predict_emotions, path)
            text = {}
            if transcribe:
                try:
                    text['transcript'] = google_voice.transcribe(path)
                except Exception:
                    text['stt_error'] = True
            try:
                result = prediction.result(timeout=85)
            except (ValueError, sf.LibsndfileError, RuntimeError, OSError, ImportError) as exc:
                if not transcribe:
                    raise HTTPException(422, '목소리가 충분히 들리는 WAV를 선택해 주세요.') from exc
                result = {'emotion_percentages': None}
            return {**result, **text}

    @contextmanager
    def connection():
        with closing(sqlite3.connect(database, timeout=5)) as db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            with db:
                yield db

    @asynccontextmanager
    async def lifespan(_app):
        nonlocal model_worker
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
            db.execute('''CREATE TABLE IF NOT EXISTS care_voice_days (
                desktop_key TEXT NOT NULL REFERENCES care_demo_sessions ON DELETE CASCADE,
                senior_id TEXT NOT NULL, day TEXT NOT NULL, score REAL NOT NULL,
                PRIMARY KEY (desktop_key, senior_id, day)
            )''')
            db.execute('''CREATE TABLE IF NOT EXISTS care_member_books (
                book_key TEXT PRIMARY KEY, owner TEXT NOT NULL, expires_at BIGINT NOT NULL, data TEXT NOT NULL
            )''')
            sessions = db.execute('SELECT desktop_key, phone_key FROM care_demo_sessions WHERE expires_at > ?',
                                  (clock_ms(),)).fetchall()
            for session in sessions:
                register_phones(db, session['desktop_key'], session['phone_key'])
        # Keep model initialization and CPU inference off the voice/API process.
        with ProcessPoolExecutor(max_workers=1, mp_context=get_context('spawn')) as model_worker:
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
    def new_session(book_key: Annotated[str | None, Header(alias='X-Member-Book')] = None):
        now = clock_ms()
        desktop_key, phone_key = str(uuid4()), str(uuid4())
        snapshot = {'version': 0, 'generation': 0, 'events': []}
        with connection() as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('DELETE FROM care_demo_sessions WHERE expires_at <= ?', (now,))
            db.execute('DELETE FROM care_member_books WHERE expires_at <= ?', (now,))
            scores = []
            if book_key:
                book = db.execute('''SELECT data FROM care_member_books WHERE book_key=?
                    AND NOT EXISTS (SELECT 1 FROM care_demo_sessions WHERE desktop_key=owner)''',
                    (book_key,)).fetchone()
                if not book:
                    raise HTTPException(404, '기록 연결이 만료되었습니다. 새 시연을 시작해 주세요.')
                archived = json.loads(book['data'])
                scores = archived.pop('scores')
                snapshot.update(archived)
                snapshot['_bookKey'] = str(uuid4())
                db.execute('UPDATE care_member_books SET book_key=?, owner=? WHERE book_key=?',
                           (snapshot['_bookKey'], desktop_key, book_key))
            db.execute('''INSERT INTO care_demo_sessions (desktop_key, phone_key, expires_at, version, snapshot)
                VALUES (?, ?, ?, ?, ?)''', (desktop_key, phone_key, now + SESSION_DURATION_MS, 0, json.dumps(snapshot)))
            register_phones(db, desktop_key, phone_key)
            db.executemany('INSERT INTO care_demo_phones VALUES (?,?,?)',
                           [(desktop_key, sid, str(uuid4())) for sid in snapshot.get('_members', {})])
            db.executemany('INSERT INTO care_voice_days VALUES (?,?,?,?)',
                           [(desktop_key, *entry) for entry in scores])
        return {'desktopKey': desktop_key, 'phoneKey': phone_key}

    @app.get('/api/care-demo/state')
    def state(authorization: Annotated[str | None, Header()] = None):
        with connection() as db:
            row = get_session(db, authorization)
            return session_view(db, row, load_snapshot(row))

    @app.post('/api/care-demo/members', status_code=201)
    def add_member(member: Member, authorization: Annotated[str | None, Header()] = None):
        with connection() as db:
            db.execute('BEGIN IMMEDIATE')
            row = get_session(db, authorization)
            if row['senior_id']:
                raise HTTPException(403, '케어매니저만 회원을 등록할 수 있습니다.')
            snapshot = load_snapshot(row)
            members = snapshot.setdefault('_members', {})
            fields = member.model_dump()
            if fields in members.values():
                raise HTTPException(409, '같은 정보로 등록된 어르신이 있습니다.')
            senior_id = str(uuid4())
            members[senior_id] = fields
            snapshot['version'] += 1
            db.execute('INSERT INTO care_demo_phones VALUES (?, ?, ?)', (row['desktop_key'], senior_id, str(uuid4())))
            save_book(db, row, snapshot)
            db.execute('UPDATE care_demo_sessions SET version=?, snapshot=? WHERE desktop_key=?',
                       (snapshot['version'], json.dumps(snapshot, ensure_ascii=False), row['desktop_key']))
            return {'id': senior_id, 'state': session_view(db, row, snapshot)}

    @app.get('/api/care-demo/members/{senior_id}/chart')
    def chart(senior_id: str, authorization: Annotated[str | None, Header()] = None):
        with connection() as db:
            row = get_session(db, authorization)
            if row['senior_id']:
                raise HTTPException(403, '케어매니저만 기록을 확인할 수 있습니다.')
            snapshot = load_snapshot(row)
        member = snapshot.get('_members', {}).get(senior_id)
        profile = member or SENIORS.get(senior_id)
        if not profile:
            raise HTTPException(404, '등록된 회원을 찾을 수 없습니다.')
        return {'member': member, **question_report(snapshot, senior_id, profile, FIXTURES['scenarios'], local_day())}

    def require_phone(authorization):
        with connection() as db:
            if not get_session(db, authorization)['senior_id']:
                raise HTTPException(403, '어르신 화면에서만 음성 통화를 이용할 수 있어요.')

    @app.post('/api/care-demo/speech/{line}')
    def speak(line: str, authorization: Annotated[str | None, Header()] = None):
        require_phone(authorization)
        return Response(google_voice.prompt_audio(line), media_type='audio/mpeg')

    async def recording(request, authorization):
        require_phone(authorization)
        if request.headers.get('content-type', '').split(';')[0] != 'audio/wav':
            raise HTTPException(415, 'WAV 파일을 선택해 주세요.')
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > MAX_AUDIO_BYTES:
                raise HTTPException(413, '8MB 이하의 WAV 파일을 선택해 주세요.')
            data.extend(chunk)
        if data[:4] != b'RIFF' or data[8:12] != b'WAVE':
            raise HTTPException(422, '올바른 WAV 파일을 선택해 주세요.')
        return data

    @app.post('/api/care-demo/analysis')
    async def analyze(request: Request, authorization: Annotated[str | None, Header()] = None,
                      transcribe: bool = False):
        data = await recording(request, authorization)
        return await run_in_threadpool(analyze_voice, data, transcribe)

    @app.post('/api/care-demo/events')
    def submit_event(body: EventRequest, authorization: Annotated[str | None, Header()] = None):
        return save_event(body, authorization)

    def save_event(body, authorization, *, priority=False, pain=None, call_id=None):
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
            snapshot = load_snapshot(row)
            if senior_id not in SENIORS and senior_id not in snapshot.get('_members', {}):
                raise HTTPException(400, '시연 대상 어르신을 확인해 주세요.')
            if body.generation != snapshot['generation']:
                raise HTTPException(409, '시연이 초기화됐어요. 현재 화면에서 다시 진행해 주세요.')
            result = None
            grade = problems = None
            command = body.command
            if isinstance(command, Call) and command.voice_only:
                today = local_day()
                inputs = command.signals or Signals()
                if any(site not in LOCATIONS for site in inputs.locations):
                    raise HTTPException(422, '통증 위치를 확인해 주세요.')
                # Only the server computes the voice grade, never accept a client override.
                inputs.voiceLevel = inputs.voiceRisk = None
                if not command.preview:
                    accumulate_days(inputs, snapshot['events'], senior_id, today)
                if inputs.contact and not 4 <= (inputs.pain or 0) <= 8:
                    raise HTTPException(422, '통증 후속 답변을 확인해 주세요.')
                if command.ratios:
                    yesterday = None if command.preview else previous_score(db, row['desktop_key'], senior_id, today)
                    result = assess_voice(command.ratios, yesterday)
                    inputs.voiceLevel, inputs.voiceRisk = result['level'], result['score']
                command.signals = inputs
                grade, inputs.activityScore, problems = assess_call(inputs, senior_id, today)
            is_call = isinstance(command, (Call, SampleCall))
            if is_call:
                before = [r['seniorId'] for r in manager_roster(snapshot)].index(senior_id) + 1
            if pain is not None:
                pain_alarm(snapshot['events'], senior_id, call_id, Signals(pain=pain), initial=True)
                snapshot.get('_previews', {}).pop(senior_id, None)
                snapshot['version'] += 1
                changed = True
            else:
                changed = apply_command(snapshot, command, senior_id, role, priority=priority, grade=grade)
            if changed:
                if is_call:
                    after = [r['seniorId'] for r in manager_roster(snapshot)].index(senior_id) + 1
                    snapshot['rankChange'] = {'seniorId': senior_id, 'before': before, 'after': after,
                                              'time': timestamp(), 'preview': getattr(command, 'preview', False)}
                else:
                    snapshot.pop('rankChange', None)
                if command.type == 'reset':
                    db.execute('DELETE FROM care_voice_days WHERE desktop_key=?', (row['desktop_key'],))
                if result and not command.preview:
                    db.execute('INSERT OR REPLACE INTO care_voice_days VALUES (?,?,?,?)',
                               (row['desktop_key'], senior_id, today.isoformat(), result['score']))
                if '_bookKey' in snapshot or command.type == 'sos' or (isinstance(command, Call) and command.voice_only and not command.preview):
                    save_book(db, row, snapshot)
                db.execute('UPDATE care_demo_sessions SET version = ?, snapshot = ? WHERE desktop_key = ?',
                           (snapshot['version'], json.dumps(snapshot, ensure_ascii=False), row['desktop_key']))
            view = session_view(db, row, snapshot)
            if isinstance(command, Call) and command.preview:
                view['previewApplied'] = changed
            if result:
                view['voiceResult'] = result
            if (assigned_senior and isinstance(command, Call) and command.completed
                    and result is not None and problems is not None):
                profile = snapshot.get('_members', {}).get(assigned_senior) or SENIORS[assigned_senior]
                view['services'] = services(problems, service_region(profile.get('residence')))
            return view

    def screen_turn(data, authorization, generation, preview, step, call_id):
        # The first answer must be checked before the next prompt, independently of LSTM latency.
        with TemporaryDirectory(prefix='care-mood-') as folder:
            path = Path(folder) / 'reply.wav'
            path.write_bytes(data)
            try:
                with wave.open(str(path), 'rb') as audio:
                    if (audio.getnchannels() != 1 or audio.getsampwidth() != 2
                            or not 8000 <= audio.getframerate() <= 96000
                            or not 2 <= audio.getnframes() / audio.getframerate() <= 30):
                        raise ValueError
            except (wave.Error, EOFError, ValueError) as exc:
                raise HTTPException(422, '답변의 녹음 형식을 확인해 주세요.') from exc
            try:
                transcript = google_voice.transcribe(path)
            except Exception as exc:
                raise HTTPException(503, '답변을 받아쓰지 못했어요.') from exc
        distress, physical, review = danger(transcript)
        pain, uncertain = pain_reading(transcript) if step == 5 else (None, False)
        severe = (pain or 0) >= 9 and not (distress or physical)
        if not (distress or physical or severe):
            grade, unclear = answer(step, transcript, extract(step, transcript)) if 1 <= step <= 3 else (None, False)
            checks = ['안전 표현'] if review else []
            if unclear:
                checks.append(('식사', '복약', '대인교류')[step-1])
            if uncertain:
                checks.append('통증')
            contact = wants_contact(transcript) if step == 6 else None
            if step == 6 and contact is None:
                checks.append('연락 여부')
            return {'urgent': False, 'transcript': transcript, 'emotional': grade,
                    'locations': pain_locations(transcript) if step == 4 else [],
                    'pain': pain, 'checks': checks, 'contact': contact}
        alert = {'urgent': True, 'support': distress}
        if severe:
            alert.update(pain=pain, transcript=transcript, checks=['통증'] if uncertain else [])
        if preview:
            return {**alert, 'sent': False}
        try:
            save_event(EventRequest(generation=generation, command=Sos(type='sos')), authorization,
                       priority=not severe, pain=pain if severe else None, call_id=call_id)
        except sqlite3.Error:
            return {**alert, 'sent': False}
        return {**alert, 'sent': True}

    @app.post('/api/care-demo/screen-turn')
    async def screen(request: Request, generation: int, step: int, authorization: Annotated[str | None, Header()] = None,
                   preview: bool = False,
                   callId: Annotated[str | None, Field(pattern=r'^[a-f0-9]{32}$')] = None):
        if generation < 0 or not 0 <= step <= len(google_voice.QUESTIONS):
            raise HTTPException(422, '시연 정보를 확인해 주세요.')
        data = await recording(request, authorization)
        return await run_in_threadpool(screen_turn, data, authorization, generation, preview, step, callId)

    return app


app = create_app()


if __name__ == '__main__':
    import uvicorn

    uvicorn.run(app, host=os.environ.get('CARE_HOST', '127.0.0.1'), port=int(os.environ.get('PORT', '4173')), access_log=False)
