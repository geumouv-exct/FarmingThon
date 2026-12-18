import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Activity, ArrowRight, BatteryFull, BellRing, ChartNoAxesColumnIncreasing, Check, CheckCheck, ChevronDown,
  ChevronLeft, ChevronRight, CircleCheck, Clock3, Copy, HandHeart, MessageCircleHeart, Phone, PhoneCall,
  PhoneOff, RotateCcw, Signal, Siren, Smartphone, Wifi,
} from 'lucide-react';
import {
  availableActions, callAnswers, callScore, defaultSeniorId, eventLevel, eventStatus, levels, questions, scenarios, seniorIds, seniors, sosSources,
} from '../../shared/care-demo';
import type { CareAction, CareEvent, DemoCommand, DemoScenario, SeniorId } from '../../shared/care-demo';
import { createDemoSession, demoPhoneAddress, demoPhoneOrigin, rememberDemoKeys, savedDemoKeys, useDemoConnection } from './care-demo-connection';
import type { DemoKeys } from './care-demo-connection';
import './care-demo.css';

const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' });
const dateTimeFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });
const timeLabel = (time: string) => timeFormat.format(new Date(time));
const dateTimeLabel = (time: string) => dateTimeFormat.format(new Date(time));
const eventTitle = (event: CareEvent) => event.kind === 'sos' ? 'SOS 요청' : '안부 통화';
const pendingSos = (events: CareEvent[]) => events.find(event => event.kind === 'sos' && !event.action);
const managerAddress = (seniorId?: SeniorId) => seniorId ? `/?view=demo&senior=${seniorId}` : '/?view=demo';
type CareRecord = Extract<DemoCommand, { type: 'record' }>['record'];

const roles = [
  { id: 'demo-manager', title: '케어매니저' },
  { id: 'demo-family', title: '보호자·가족' },
];

function ActionStatus({ event }: { event: CareEvent }) {
  const color = event.action || eventLevel(event) === 'normal' ? 'done' : event.kind === 'sos' ? 'urgent' : 'pending';
  return <span className={`demo-status ${color}`}>{eventStatus(event)}</span>;
}

function RiskBadge({ event }: { event: CareEvent }) {
  const level = eventLevel(event);
  return <span className={`demo-status ${level}`}>{levels[level]}</span>;
}

function SosRequestButton({ active, disabled, request }: { active: boolean; disabled: boolean; request: () => void }) {
  return <button type="button" className="demo-button demo-danger"
    onClick={request} disabled={disabled || active}>
    {active ? <Clock3 aria-hidden="true"/> : <Siren aria-hidden="true"/>}{active ? 'SOS 진행 중' : 'SOS 요청'}
  </button>;
}

function Connection({ online }: { online: boolean }) {
  return <span className="demo-connection" role="status" data-online={online}>{online ? '연결됨' : '연결 확인 중'}</span>;
}

function StatusBar() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 10000);
    return () => window.clearInterval(timer);
  }, []);
  return <div className="demo-system" aria-hidden="true">
    {timeFormat.format(now)}
    <span><Signal size={15} strokeWidth={3}/><Wifi size={15}/><BatteryFull size={19}/></span>
  </div>;
}

function Profile({ seniorId }: { seniorId: SeniorId }) {
  const { name, age, gender } = seniors[seniorId];
  return <div className="demo-profile">
    <span className="demo-avatar" data-person={seniorId} aria-hidden="true"/>
    <div><h3>{name} 어르신</h3><p className="demo-person-meta">{age}세 · {gender}</p></div>
  </div>;
}

function ManagerRoster({ events }: { events: CareEvent[] }) {
  return <section aria-labelledby="demo-roster-title">
    <h3 id="demo-roster-title">담당 어르신 <span>{seniorIds.length}</span></h3>
    <ul className="demo-roster">
      {seniorIds.map(seniorId => {
        const history = events.filter(event => event.seniorId === seniorId);
        const latest = pendingSos(history) ?? history[0];
        return <li key={seniorId}><a className="demo-roster-link demo-card" href={managerAddress(seniorId)}>
          <Profile seniorId={seniorId}/>
          <div className="demo-roster-status">
            {latest ? <>
              {latest.kind === 'sos' ? <Siren size={16}/> : <Phone size={15}/>}
              {eventTitle(latest)}
              {latest.action ? <ActionStatus event={latest}/> : <RiskBadge event={latest}/>}
            </> : <><Phone size={15}/>안부 통화 대기</>}
            <ChevronRight size={19} aria-hidden="true"/>
          </div>
        </a></li>;
      })}
    </ul>
  </section>;
}

function ScoreChart({ scores, hasToday }: { scores: number[]; hasToday: boolean }) {
  const day = new Intl.DateTimeFormat('ko-KR', { weekday: 'short', timeZone: 'Asia/Seoul' });
  const today = Date.now();
  return <div className="demo-chart" role="img"
    aria-label={`${hasToday ? '오늘까지' : '어제까지'} 최근 ${scores.length}일 활동범위 점수. 오래된 순서로 ${scores.join(', ')}점`}>
    <div className="demo-chart-bars" aria-hidden="true">
      {scores.map((score, index) => <div className="demo-chart-track" key={index} title={`${score}점`}>
        <span className={index === scores.length - 1 ? 'latest' : undefined} style={{ height: `${score}%` }}/>
      </div>)}
    </div>
    <div className="demo-chart-labels" aria-hidden="true">
      {scores.length === 7 ? scores.slice(0, -1).map((_, index) => {
        const daysAgo = scores.length - 1 - index + Number(!hasToday);
        return <span key={index}>{day.format(today - daysAgo * 86400000)}</span>;
      }) : <span>{scores.length - Number(hasToday)}일 전</span>}
      <span>{hasToday ? '오늘' : '어제'}</span></div>
  </div>;
}

type SeniorProps = {
  name: string;
  scenario: DemoScenario;
  step: number | null;
  disabled: boolean;
  lastCall?: Extract<CareEvent, { kind: 'call' }>;
  reviewing: boolean;
  back: () => void;
  latestSos?: Extract<CareEvent, { kind: 'sos' }>;
  start: () => void;
  advance: () => void;
  end: () => void;
  requestSos: () => void;
};

function SeniorScreen({ name, scenario, step, disabled, lastCall, latestSos, start, advance, end, requestSos, reviewing, back }: SeniorProps) {
  const turn = step === null ? null : questions[step];
  const sosInProgress = !!latestSos && !latestSos.action;
  const showSos = latestSos && (sosInProgress || !lastCall || (latestSos.action?.time ?? latestSos.time) >= lastCall.time);
  const sosTitle = latestSos?.source === 'manager' || latestSos?.source === 'family'
    ? '도움 요청이 왔어요' : '도움을 요청했어요';
  const sosMessage = latestSos?.action ? '케어매니저가 조치를 기록했어요.'
    : latestSos?.acknowledged ? '케어매니저가 확인 중이에요.' : '케어매니저의 확인을 기다리고 있어요.';
  const SosIcon = latestSos?.action ? Check : latestSos?.acknowledged ? PhoneCall : Siren;
  const review = !turn && !showSos && reviewing && lastCall;
  const last = step === questions.length - 1;
  return <div className="demo-senior-screen">
    {turn && step !== null ? <div className="demo-dialogue" aria-live="polite">
      <span className="demo-mascot" aria-hidden="true"/>
      <div className="demo-progress" aria-hidden="true">
        {questions.map((question, index) => <span key={question.signal} data-complete={index <= step}/>)}
      </div>
      <span>안부 도우미 · {step + 1} / {questions.length}</span>
      <h2>{turn.question}</h2>
      <div className="demo-answer">
        <MessageCircleHeart size={30} aria-hidden="true"/>
        예시 답변<p>{scenarios[scenario].answers[step].text}</p>
      </div>
    </div> : review ? <div className="demo-senior-greeting demo-senior-review">
      <span className="demo-mascot" aria-hidden="true"/>
      <h2 role="status">안부 통화를 마쳤어요</h2>
      <p>케어매니저에게 안부를 전했어요.</p>
      <details>
        <summary>질문과 예시 답변 보기</summary>
        {callAnswers(review).map((answer, index) => <div key={questions[index].signal}>
          <strong>{questions[index].question}</strong>{answer.text}
        </div>)}
      </details>
    </div> : <div className="demo-senior-greeting" role="status">
      {showSos ? <>
        <span className="demo-halo" data-complete={!!latestSos.action}><SosIcon size={58} aria-hidden="true"/></span>
        <h2>{latestSos.action ? '조치를 마쳤어요' : latestSos.acknowledged ? '요청을 확인했어요' : sosTitle}</h2>
        <p>{sosMessage}</p>
      </> : <>
        <span className="demo-mascot" aria-hidden="true"/>
        <h2>{name} 어르신, 안녕하세요!</h2>
        <p>오늘 안부를 들려주세요.</p>
      </>}
    </div>}
    <div className="demo-call-controls">
      {turn ? <div className="demo-call-buttons">
        <button type="button" className="demo-button demo-danger" onClick={end} disabled={disabled}>
          <PhoneOff aria-hidden="true"/> 통화 종료
        </button>
        <button type="button" className="demo-button demo-primary" onClick={last ? end : advance} disabled={disabled}>
          {last ? '답변 완료' : '다음'} <ArrowRight aria-hidden="true"/>
        </button>
      </div> : review ? <button type="button" className="demo-button demo-primary" onClick={back}>처음으로</button> : <>
        {!showSos && <p className="demo-call-guide">세 가지 안부 질문과 예시 답변을<br/>차례로 확인할 수 있어요.</p>}
        <button type="button" className="demo-button demo-primary" onClick={start} disabled={disabled}>
          <PhoneCall aria-hidden="true"/> 안부 통화 시작
        </button>
      </>}
      <SosRequestButton active={sosInProgress} disabled={disabled} request={requestSos}/>
      {turn && showSos && <p role="status">{sosMessage}</p>}
      {!turn && !showSos && !review && <p>시연용 SOS는 케어매니저에게 전달돼요.</p>}
    </div>
  </div>;
}

function CareForm({ actions, disabled, onRecord }: { actions: readonly CareAction[]; disabled: boolean; onRecord: (record: CareRecord) => void }) {
  const [kind, setKind] = useState(actions[0]);
  const [note, setNote] = useState('');

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onRecord({ kind, note: note.trim() });
  }

  return <form className="demo-action-form demo-card" onSubmit={save}>
    <label>조치 유형
      <select value={kind} onChange={event => {
        const selected = actions.find(option => option === event.currentTarget.value);
        if (selected) setKind(selected);
      }}>
        {actions.map(action => <option key={action}>{action}</option>)}
      </select>
    </label>
    <label>보호자에게 공유할 메모 <span>(선택)</span>
      <textarea value={note} onChange={event => setNote(event.currentTarget.value)} maxLength={300} rows={2}
        placeholder="예를 들어 내일 오전에 방문하기로 했어요."/>
    </label>
    <button type="submit" className="demo-button demo-primary" disabled={disabled}><Check size={18} aria-hidden="true"/> 조치 저장</button>
  </form>;
}

type ManagerProps = {
  seniorId: SeniorId;
  events: CareEvent[];
  selected?: CareEvent;
  scores: number[];
  hasToday: boolean;
  disabled: boolean;
  select: (id: string) => void;
  acknowledge: (id: string) => void;
  record: (id: string, record: CareRecord) => void;
};

function Evidence({ event }: { event: Extract<CareEvent, { kind: 'call' }> }) {
  return <ul className="demo-evidence" aria-label="판정 근거 문장">
    {callAnswers(event).map((answer, index) => <li key={questions[index].signal}>
      <strong className={answer.level}>{questions[index].signal}</strong><span>{answer.text}</span>
    </li>)}
  </ul>;
}

function Response({ event }: { event: CareEvent }) {
  if (!event.action) return null;
  return <div className="demo-family-action-summary">
    <strong>{event.action.kind}</strong>
    <time dateTime={event.action.time}>{timeLabel(event.action.time)}</time>
    {event.action.note && <p className="demo-family-note">{event.action.note}</p>}
  </div>;
}

function sosOrigin(event: Extract<CareEvent, { kind: 'sos' }>) {
  return event.source ? `${sosSources[event.source]} 화면에서 SOS를 요청했어요.` : 'SOS 요청이 접수됐어요.';
}

function ManagerScreen({ seniorId, events, selected, scores, hasToday, disabled, select, acknowledge, record }: ManagerProps) {
  const waiting = events.filter(event => eventLevel(event) !== 'normal' && !event.action).length;
  const selectedLevel = selected && eventLevel(selected);
  const summaries = {
    normal: '평소와 같아요',
    attention: '한 끼를 거르셨어요',
    warning: '식사와 외출에 변화가 있어요',
    urgent: '긴급 요청이 있어요',
  };
  return <>
    <Profile seniorId={seniorId}/>
    {selected && <div className="demo-event-detail" key={selected.id}>
      {selected.kind === 'sos' ? <div className="demo-card demo-alarm" data-complete={!!selected.action}>
        <div className="demo-block-heading">
          <h3>{selected.action ? <CircleCheck/> : <Siren/>} SOS 요청</h3>
          <ActionStatus event={selected}/>
        </div>
        <p>{sosOrigin(selected)}</p>
        <time dateTime={selected.time}>{dateTimeLabel(selected.time)}</time>
      </div> : <div className="demo-card">
        <div className="demo-block-heading">
          <h3><Phone size={17}/>안부 통화</h3>
          <time dateTime={selected.time}>{timeLabel(selected.time)}</time>
        </div>
        <div className="demo-block-heading demo-result">
          <h3>{summaries[eventLevel(selected)]}</h3>
          <RiskBadge event={selected}/>
        </div>
        <Evidence event={selected}/>
        {selectedLevel === 'warning' && <p className="demo-service"><HandHeart size={17}/>추천 서비스 <strong>식사 지원 · 병원 동행</strong></p>}
      </div>}
      {selectedLevel === 'normal' ? <p className="demo-saved"><CircleCheck size={18}/>가족 리포트에 반영했어요.</p>
        : selected.action ? <div className="demo-card">
          <Response event={selected}/>
          <p className="demo-saved" role="status"><CheckCheck size={18}/>가족에게 공유했어요.</p>
        </div>
        : selected.kind === 'sos' && !selected.acknowledged ? <button type="button" className="demo-button demo-ack" onClick={() => acknowledge(selected.id)} disabled={disabled}>
          <BellRing size={18} aria-hidden="true"/> SOS 요청 확인
        </button> : <CareForm actions={availableActions(selected)} disabled={disabled} onRecord={action => record(selected.id, action)}/>}
    </div>}
    {events.length !== 1 && <div className="demo-block">
      <div className="demo-block-heading"><h3>오늘 확인할 기록</h3><span aria-live="polite">미완료 {waiting}건</span></div>
      {events.length ? <ul className="demo-event-list" aria-label="확인할 기록">
        {events.map(event => <li key={event.id}>
          <button type="button" className="demo-event demo-card" aria-pressed={selected?.id === event.id} onClick={() => select(event.id)}>
            <span><strong>{eventTitle(event)}</strong><time dateTime={event.time}>{timeLabel(event.time)}</time></span>
            <span className="demo-badges"><RiskBadge event={event}/><ActionStatus event={event}/></span>
          </button>
        </li>)}
      </ul> : <div className="demo-placeholder demo-card"><Clock3 size={26}/><p>통화나 SOS 요청이 들어오면<br/>여기에 표시돼요.</p></div>}
    </div>}
    <div className="demo-card demo-trend">
      <div className="demo-block-heading"><h3>14일 활동범위 추이</h3><Activity size={17} aria-hidden="true"/></div>
      <ScoreChart scores={scores} hasToday={hasToday}/>
    </div>
  </>;
}

function SosTimeline({ event }: { event: Extract<CareEvent, { kind: 'sos' }> }) {
  return <section className="demo-card demo-timeline" aria-live="polite">
    <div className="demo-block-heading"><h3>SOS 진행 상황</h3><ActionStatus event={event}/></div>
    <ol>
      <li><time dateTime={event.time}>{timeLabel(event.time)}</time>{sosOrigin(event)}</li>
      {event.acknowledged && <li>
        <time dateTime={event.acknowledgedAt}>{event.acknowledgedAt ? timeLabel(event.acknowledgedAt) : '확인'}</time>
        케어매니저가 확인했어요.
      </li>}
      {event.action && <li><time dateTime={event.action.time}>{timeLabel(event.action.time)}</time>조치를 기록했어요.</li>}
    </ol>
    <Response event={event}/>
  </section>;
}

function FamilyEvent({ event, featured }: { event: CareEvent; featured: boolean }) {
  return <li className="demo-card">
    <details className="demo-disclosure">
      <summary className="demo-family-event-top" aria-label={`${eventTitle(event)} ${timeLabel(event.time)} 상세 보기`}>
        <span><strong>{eventTitle(event)}</strong><time dateTime={event.time}>{timeLabel(event.time)}</time></span>
        <span className="demo-badges"><RiskBadge event={event}/><ActionStatus event={event}/><ChevronDown size={15} aria-hidden="true"/></span>
      </summary>
      <div className="demo-disclosure-content">
        <dl className="demo-event-facts">
          <dt>{event.kind === 'sos' ? '요청 시각' : '통화 시각'}</dt><dd><time dateTime={event.time}>{dateTimeLabel(event.time)}</time></dd>
          {event.kind === 'sos' && <>
            <dt>요청한 역할</dt><dd>{event.source ? sosSources[event.source] : '기록 없음'}</dd>
            <dt>케어매니저 확인</dt><dd>{event.acknowledgedAt
              ? <time dateTime={event.acknowledgedAt}>{dateTimeLabel(event.acknowledgedAt)}</time>
              : event.acknowledged ? '확인됨' : '확인 대기'}</dd>
          </>}
          {event.kind === 'call' && <><dt>활동범위 점수</dt><dd>{callScore(event)}점</dd></>}
          {event.action && <><dt>조치 기록 시각</dt><dd><time dateTime={event.action.time}>{dateTimeLabel(event.action.time)}</time></dd></>}
        </dl>
        {event.kind === 'call' && <>
          <h4>안부 통화 문답</h4>
          <ul className="demo-call-answers">
            {callAnswers(event).map((answer, index) => <li key={questions[index].signal}>
              <strong>{questions[index].signal} · {questions[index].question}</strong><q>{answer.text}</q>
            </li>)}
          </ul>
        </>}
      </div>
    </details>
    {featured && event.kind === 'call' && <Evidence event={event}/>}
    {(!featured || event.kind === 'call') && <Response event={event}/>}
  </li>;
}

type FamilyProps = {
  seniorId: SeniorId;
  events: CareEvent[];
  scores: number[];
  hasToday: boolean;
  lastCall?: CareEvent;
  pickSenior?: (seniorId: SeniorId) => void;
};

function FamilyScreen({ seniorId, events, scores, hasToday, lastCall, pickSenior }: FamilyProps) {
  const recentScore = scores[scores.length - 1];
  const latestSos = pendingSos(events) ?? (events[0]?.kind === 'sos' ? events[0] : undefined);
  const summaries = {
    normal: '오늘은 평소와 비슷하게 지내셨어요.',
    attention: '입맛이 없어 아침을 거르셨어요.',
    warning: '무릎 통증으로 사흘째 외출을 쉬셨어요.',
    urgent: '케어매니저가 긴급 요청을 확인하고 있어요.',
  };
  return <>
    <div className="demo-family-profile">
      <Profile seniorId={seniorId}/>
      {pickSenior && <><ChevronDown size={20}/><select aria-label="가족 화면 어르신 선택" value={seniorId} onChange={event => {
        const selectedId = seniorIds.find(id => id === event.currentTarget.value);
        if (selectedId) pickSenior(selectedId);
      }}>
        {seniorIds.map(id => <option value={id} key={id}>{seniors[id].name}</option>)}
      </select></>}
    </div>
    {latestSos?.kind === 'sos' && <SosTimeline event={latestSos}/>}
    <div className="demo-family-report demo-card">
      <div className="demo-block-heading"><h3>주간 상태 리포트</h3>{lastCall ? <RiskBadge event={lastCall}/> : <ChartNoAxesColumnIncreasing size={19} aria-hidden="true"/>}</div>
      <div className="demo-score"><strong>{recentScore}<small>점</small></strong><span>{hasToday ? '오늘' : '어제'} 활동범위</span></div>
      <ScoreChart scores={scores} hasToday={hasToday}/>
      <p className="demo-report-summary">{lastCall ? summaries[eventLevel(lastCall)] : '오늘 안부 통화 기록을 기다리고 있어요.'}</p>
      <details className="demo-disclosure demo-scores-disclosure">
        <summary>날짜별 점수 <ChevronDown size={15} aria-hidden="true"/></summary>
        <dl className="demo-daily-scores">
          {scores.map((score, index) => {
            const daysAgo = scores.length - 1 - index + Number(!hasToday);
            return <div key={index}><dt>{daysAgo === 0 ? '오늘' : daysAgo === 1 ? '어제' : `${daysAgo}일 전`}</dt><dd>{score}점</dd></div>;
          })}
        </dl>
      </details>
    </div>
    <div className="demo-block">
      <div className="demo-block-heading"><h3>안부 및 조치 기록</h3></div>
      <div aria-live="polite">
        {events.length ? <ul className="demo-family-events">
          {events.map(event => <FamilyEvent key={event.id} event={event} featured={event === latestSos || event === lastCall}/>)}
        </ul> : <div className="demo-placeholder demo-card"><MessageCircleHeart size={31} aria-hidden="true"/><p>통화가 끝나면 이곳에서<br/>오늘의 안부를 볼 수 있어요.</p></div>}
      </div>
    </div>
  </>;
}

function DemoHeader({ brand, online, status }: { brand: ReactNode; online: boolean; status: string }) {
  return <header className="demo-header"><div className="demo-header-inner">
    {brand}
    {online ? <span className="demo-connection" data-online="true" role="status">{status}</span> : <Connection online={false}/>}
  </div></header>;
}

function DemoPhone({ brand, phoneKey }: { brand: ReactNode; phoneKey: string }) {
  const key = phoneKey;
  const { snapshot, online, expired, busy, error, send } = useDemoConnection(key);
  const senior = snapshot?.seniorId ? seniors[snapshot.seniorId] : undefined;
  const [call, setCall] = useState<{ id: string; generation: number; step: number } | null>(null);
  const [completedId, setCompletedId] = useState<string | null>(null);
  const active = call && call.generation === snapshot?.generation ? call : null;
  const latestSos = snapshot?.events.find(event => event.kind === 'sos');
  const lastCall = snapshot?.events.find(event => event.kind === 'call');
  const reviewing = !!lastCall && lastCall.id === completedId;

  function start() {
    if (!snapshot) return;
    setCompletedId(null);
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    setCall({ id, generation: snapshot.generation, step: 0 });
  }

  async function end() {
    if (active && await send({ type: 'call', id: active.id, answerCount: active.step + 1 })) {
      setCompletedId(active.id);
      setCall(null);
    }
  }

  return <div className="care-demo demo-phone"><div className="demo-phone-card">
    <DemoHeader brand={brand} online={online} status={active ? '통화 중' : reviewing ? '통화 종료' : '안부 통화'}/>
    <main className="demo-phone-workspace">
      <h1 className="sr-only">어르신 안부 화면</h1>
      {(!key || error || (!online && !expired)) && <p className="demo-message" role={error ? 'alert' : 'status'}>
        {!key ? '컴퓨터에서 만든 스마트폰 연결 주소를 열어 주세요.' : error || '컴퓨터의 시연 서버에 연결하고 있어요.'}
      </p>}
      {senior && <SeniorScreen name={senior.name} scenario={senior.defaultScenario} step={active?.step ?? null}
        reviewing={reviewing} back={() => setCompletedId(null)}
        disabled={!online || busy || expired} lastCall={lastCall} latestSos={latestSos}
        start={start} advance={() => { if (active) setCall({ ...active, step: active.step + 1 }); }}
        end={() => void end()} requestSos={() => void send({ type: 'sos' })}/>}
    </main>
  </div></div>;
}

function PhonePairing({ phoneKeys }: { phoneKeys?: Record<SeniorId, string> }) {
  const [origin, setOrigin] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    demoPhoneOrigin().then(
      url => { if (!cancelled) setOrigin(url); },
      () => { if (!cancelled) setMessage('스마트폰 주소를 불러오지 못했어요. 컴퓨터 화면을 새로고침해 주세요.'); },
    );
    return () => { cancelled = true; };
  }, []);

  async function copy(address: string, name: string) {
    try {
      await navigator.clipboard.writeText(address);
      setMessage(`${name} 어르신의 주소를 복사했어요.`);
    } catch {
      setMessage('주소 입력란의 내용을 직접 복사해 주세요.');
    }
  }

  return <details className="demo-pairing">
    <summary className="demo-reset"><Smartphone size={16} aria-hidden="true"/> 스마트폰 연결</summary>
    <div className="demo-pairing-popover">
      {origin && phoneKeys && seniorIds.map(seniorId => {
        const { name } = seniors[seniorId];
        const address = demoPhoneAddress(origin, phoneKeys[seniorId]);
        return <div className="demo-pairing-person" key={seniorId}>
          <label htmlFor={`phone-link-${seniorId}`}>{name} 어르신</label>
          <div className="demo-pairing-address">
            <input id={`phone-link-${seniorId}`} readOnly aria-label={`${name} 어르신 스마트폰 연결 주소`} value={address}
              onFocus={event => event.currentTarget.select()}/>
            <button type="button" className="demo-reset demo-icon" aria-label={`${name} 어르신 주소 복사`} title="주소 복사"
              onClick={() => void copy(address, name)}><Copy size={16} aria-hidden="true"/></button>
          </div>
        </div>;
      })}
      {message && <p className="demo-pairing-message" role="status">{message}</p>}
    </div>
  </details>;
}

type Sample = DemoScenario | 'sos';
function SampleControl({ disabled, send }: { disabled: boolean; send: (command: DemoCommand) => Promise<boolean> }) {
  const [sample, setSample] = useState<Sample>('warning');
  return <form className="demo-sample-control" onSubmit={event => {
    event.preventDefault();
    void send(sample === 'sos' ? { type: 'sos' } : { type: 'sample-call', scenario: sample });
  }}>
    <select aria-label="시연 데이터" value={sample} onChange={event => {
      const value = event.currentTarget.value;
      if (value === 'sos' || Object.hasOwn(scenarios, value)) setSample(value as Sample);
    }}>
      {Object.entries(scenarios).map(([value, scenario]) => <option key={value} value={value}>{scenario.title}</option>)}
      <option value="sos">긴급 · SOS 요청</option>
    </select>
    <button type="submit" className="demo-button demo-primary" disabled={disabled}>예시 보내기</button>
  </form>;
}

function DesktopScreens({ keys, openNew }: { keys: DemoKeys; openNew: () => void }) {
  const { snapshot, online, expired, busy, error, send } = useDemoConnection(keys.desktopKey);
  const requestedSenior = new URLSearchParams(location.search).get('senior');
  const managerSeniorId = seniorIds.find(id => id === requestedSenior);
  const [familySeniorId, setFamilySeniorId] = useState<SeniorId>(defaultSeniorId);
  const seniorId = managerSeniorId ?? familySeniorId;
  const senior = seniors[seniorId];
  const allEvents = snapshot?.events ?? [];
  const events = allEvents.filter(event => event.seniorId === seniorId);
  const latest = events[0];
  const [selection, setSelection] = useState<{ id: string; newestId: string } | null>(null);
  const selected = selection?.newestId === latest?.id
    ? events.find(event => event.id === selection?.id)
    : pendingSos(events) ?? (latest?.kind === 'sos' ? latest : events.find(event => eventLevel(event) === 'warning' && !event.action) ?? latest);
  const lastCall = events.find(event => event.kind === 'call');
  const hasToday = lastCall?.kind === 'call';
  const scores = hasToday ? [...senior.previousScores.slice(1), callScore(lastCall)] : senior.previousScores;
  const disabled = !online || busy || expired;
  useEffect(() => {
    if (latest?.kind === 'sos') {
      document.querySelectorAll('.demo-panel-body').forEach(panel => panel.scrollTo(0, 0));
    }
  }, [latest?.id]);

  return <div className="care-demo">
    <main className="demo-workspace">
      <h1 className="sr-only">동행AI 돌봄 시연</h1>
      <div className="demo-toolbar" aria-label="시연 조작">
        {expired ? <button className="demo-reset" type="button" onClick={openNew}>새 시연 만들기</button> : <>
          <SampleControl disabled={disabled} send={command => send(command, seniorId)}/>
          <div className="demo-toolbar-actions">
            <PhonePairing phoneKeys={snapshot?.phoneKeys}/>
            <button className="demo-reset demo-icon" type="button" disabled={disabled} aria-label="시연 초기화" title="시연 초기화"
              onClick={() => void send({ type: 'reset' })}><RotateCcw size={16} aria-hidden="true"/></button>
          </div>
        </>}
      </div>
      {(error || !online) && <p className="demo-message" role={error ? 'alert' : 'status'}>{error || '시연 서버에 연결하고 있어요.'}</p>}
      <div className="demo-panels">
        {roles.map(({ id, title }) => <section className="demo-panel device" id={id} key={id} aria-labelledby={`${id}-title`}>
          <div className="device-screen">
            <StatusBar/>
            <div className="demo-panel-heading device-appbar">
              {id === 'demo-manager' && managerSeniorId && <a href={managerAddress()} className="demo-back" aria-label="어르신 목록"><ChevronLeft size={23}/></a>}
              <h2 id={`${id}-title`}>{title}</h2>
              {id === 'demo-manager' && !managerSeniorId ? <Connection online={online}/> :
                <SosRequestButton active={!!pendingSos(events)} disabled={disabled}
                  request={() => void send({ type: 'sos', source: id === 'demo-manager' ? 'manager' : 'family' }, seniorId)}/>}
            </div>
            <div className="demo-panel-body device-content" key={id === 'demo-manager' && !managerSeniorId ? 'roster' : seniorId}
              tabIndex={0} aria-label={`${title} 화면 내용`}>
              {id === 'demo-manager' ? managerSeniorId
                ? <ManagerScreen seniorId={managerSeniorId} events={events} selected={selected} scores={scores} hasToday={hasToday} disabled={disabled}
                    select={id => {
                      if (latest) setSelection({ id, newestId: latest.id });
                      document.querySelector('#demo-manager .demo-panel-body')?.scrollTo(0, 0);
                    }}
                    acknowledge={id => void send({ type: 'acknowledge', id }, seniorId)}
                    record={(id, record) => void send({ type: 'record', id, record }, seniorId)}/>
                : <ManagerRoster events={allEvents}/>
                : <FamilyScreen seniorId={seniorId} events={events} scores={scores.slice(-7)} hasToday={hasToday} lastCall={lastCall}
                    pickSenior={managerSeniorId ? undefined : setFamilySeniorId}/>}
            </div>
            <div className="device-home" aria-hidden="true"><span/></div>
          </div>
        </section>)}
      </div>
    </main>
  </div>;
}

function DemoDesktop() {
  const [keys, setKeys] = useState(savedDemoKeys);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function openNew() {
    setBusy(true);
    setError('');
    try { setKeys(await createDemoSession()); }
    catch { setError('시연 서버에 연결할 수 없어요. 서버를 시작한 뒤 다시 연결해 주세요.'); }
    finally { setBusy(false); }
  }

  useEffect(() => { if (!keys) void openNew(); }, []);
  useEffect(() => { if (keys) rememberDemoKeys(keys); }, [keys]);

  return keys ? <DesktopScreens key={keys.desktopKey} keys={keys} openNew={() => {
    setKeys(null);
    void openNew();
  }}/> : <div className="care-demo">
    <main className="demo-workspace"><p className="demo-message" role={error ? 'alert' : 'status'}>{error || '시연을 준비하고 있어요.'}</p>
      {error && <button type="button" className="demo-reset" disabled={busy} onClick={() => void openNew()}>다시 연결</button>}
    </main>
  </div>;
}

function PairedPhone({ brand }: { brand: ReactNode }) {
  const [phoneKey, setPhoneKey] = useState(() => location.hash.slice(1));
  useEffect(() => {
    const update = () => setPhoneKey(location.hash.slice(1));
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return <DemoPhone key={phoneKey} brand={brand} phoneKey={phoneKey}/>;
}

export default function CareDemo({ brand, phone }: { brand: ReactNode; phone: boolean }) {
  return phone ? <PairedPhone brand={brand}/> : <DemoDesktop/>;
}
