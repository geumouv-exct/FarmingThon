import { createContext, useContext, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Activity, ArrowRight, BatteryFull, BellRing, ChartNoAxesColumnIncreasing, Check, CheckCheck, ChevronDown,
  ChevronLeft, ChevronRight, CircleCheck, Clock3, Copy, HandHeart, MessageCircleHeart, Phone, PhoneCall,
  PhoneOff, RotateCcw, Signal, Siren, Smartphone, UserPlus, Wifi,
} from 'lucide-react';
import {
  availableActions, callAnswers, callScore, defaultSeniorId, eventLevel, eventStatus, levels, questions, scenarios, seniors as baseSeniors, sosSources,
} from '../../shared/care-demo';
import type { SeniorProfile, CareAction, CareEvent, DemoCommand, DemoScenario, Grade, RankChange, RosterRow, SeedRecord, SeniorId } from '../../shared/care-demo';
import { createDemoSession, demoPhoneAddress, demoPhoneOrigin, rememberDemoKeys, savedBook, savedDemoKeys, useDemoConnection } from './care-demo-connection';
import type { DemoKeys, VoiceReply } from './care-demo-connection';
import seniorQuestions from '../../shared/senior-call.json';
import { useSeniorCall } from './voice/use-senior-call';
import { emotions } from './voice/flow.js';
import './care-demo.css';
import { AddMember, QuestionHistory } from './member-records';
import { ServiceList } from './senior-services';

const Directory = createContext<Record<string, SeniorProfile>>(baseSeniors);

const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' });
const dateTimeFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });
const timeLabel = (time: string) => timeFormat.format(new Date(time));
const dateTimeLabel = (time: string) => dateTimeFormat.format(new Date(time));
const eventTitle = (event: CareEvent) => event.kind === 'sos' ? 'SOS 요청' : '안부 통화';
const pendingSos = (events: CareEvent[]) => events.find((event): event is Extract<CareEvent, {kind: 'sos'}> =>
  event.kind === 'sos' && !event.action);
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
  if (event.kind === 'call' && event.voiceOnly) return null;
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
  const { name, age, gender } = useContext(Directory)[seniorId];
  return <div className="demo-profile">
    <span className="demo-avatar" data-person={seniorId} aria-hidden="true"/>
    <div><h3>{name} 어르신</h3><p className="demo-person-meta">{age ? age+'세 · ' : ''}{gender}</p></div>
  </div>;
}

function sampleSummary(sample: SeedRecord) {
  if (sample.safety) return '안전 신호';
  const count = sample.emotional.filter(level => level === sample.grade).length;
  if (sample.grade === 'normal') return `통증 ${sample.pain}점 · 활동 ${sample.drop}점 하락`;
  if (sample.pain >= {urgent: 9, warning: 6, attention: 4}[sample.grade]) return `통증 ${sample.pain}점`;
  if (count) return `정서 ${levels[sample.grade]} ${count}건`;
  return `목소리 ${levels[sample.grade]} · ${sample.voice.score}점`;
}

function RosterExample({ row }: {row: RosterRow}) {
  const {sample, preview, grade} = row;
  return <div className="demo-card demo-seed-detail">
    <div className="demo-block-heading">
      <h3>{preview ? '예시 통화 결과' : '가상 기록'}</h3>
      {grade && <span className={`demo-status ${grade}`}>{levels[grade]}</span>}
    </div>
    {sample && <>
      <p>{sample.time} 접수 · {sampleSummary(sample)}</p>
      {!sample.safety && <dl>
        <div><dt>통증</dt><dd>{sample.pain} / 10점</dd></div>
        {sample.emotional.map((grade,i) => <div key={i}><dt>{['식사','복약','대화'][i]}</dt><dd className={`demo-status ${grade}`}>{levels[grade]}</dd></div>)}
        <div><dt>목소리</dt><dd className={`demo-status ${sample.voice.level}`}>{levels[sample.voice.level]}</dd></div>
        <div><dt>우울도</dt><dd>전날 {sample.yesterday} → 오늘 {sample.voice.score}점</dd></div>
        <div><dt>활동 점수</dt><dd>{sample.activity}점 · {sample.drop}점 하락</dd></div>
        <div><dt>14일 평균</dt><dd>{sample.average}점</dd></div>
      </dl>}
    </>}
    {preview && <p>{timeLabel(preview.time)} · 답변 {preview.answerCount}개</p>}
    <p>시연용 데이터입니다. 안부 통화를 마치면 새 결과로 순위가 바뀝니다.</p>
  </div>;
}

function ManagerRoster({ events, rows, change }: { events: CareEvent[]; rows: RosterRow[]; change?: RankChange }) {
  const seniors = useContext(Directory);
  const [filter, setFilter] = useState<Grade | null>(null);
  const grades: Grade[] = ['urgent','warning','attention','normal'];
  const [lastUpdate, setLastUpdate] = useState(change?.time);
  const manualQueue = events.filter(e => e.kind === 'sos' && e.manualSource && !e.action).map(e => e.id).join(',');
  useEffect(() => {
    if (manualQueue) {
      setFilter(null);
      document.querySelector('#demo-manager .demo-panel-body')?.scrollTo(0, 0);
    }
  }, [manualQueue]);
  useEffect(() => {
    if (!change || change.time === lastUpdate) return;
    setLastUpdate(change.time);
    setFilter(null);
    document.querySelector('#demo-manager .demo-panel-body')?.scrollTo(0, 0);
  }, [change?.time, lastUpdate]);
  const updatedGrade = change && rows.find(r => r.seniorId === change.seniorId)?.grade;
  const visible = rows.map((row, i) => ({...row, rank: i+1})).filter(row => !filter || row.grade === filter);
  return <section aria-labelledby="demo-roster-title">
    <div className="demo-block-heading">
      <h3 id="demo-roster-title">담당 어르신 <span>{rows.length}</span></h3>
      <span>긴급도순</span>
    </div>
    <div className="demo-grade-filters" role="group" aria-label="등급별 보기">
      <button type="button" aria-pressed={!filter} onClick={() => setFilter(null)}>전체</button>
      {grades.map(g => <button type="button" key={g} className={`demo-status ${g}`} aria-pressed={filter===g}
        onClick={() => setFilter(filter === g ? null : g)}>{levels[g]} {rows.filter(r => r.grade === g).length}</button>)}
    </div>
    {change && <div role="status" className="demo-rank-change">
      <a href={managerAddress(change.seniorId)}>
        <span>{timeLabel(change.time)} · {change.preview ? '예시 통화' : '통화 반영'}<strong>{seniors[change.seniorId].name} 어르신</strong></span>
        {updatedGrade && <span className={`demo-status ${updatedGrade}`}>{levels[updatedGrade]}</span>}
        <b>{change.before === change.after ? `${change.after}위 유지` : `${change.before}위 → ${change.after}위`}</b>
        <ChevronRight size={16}/>
      </a>
    </div>}
    <ol className="demo-roster">
      {visible.map(({seniorId, eventId, grade, sample, preview, rank}) => {
        const latest = events.find(event => event.id === eventId && event.seniorId === seniorId);
        const status = sample ? sampleSummary(sample) : preview ? '예시 통화'
          : latest?.kind === 'sos' && latest.manualSource && !latest.action ? sosSources[latest.manualSource] + ' 직접 SOS'
          : latest?.kind === 'sos' && latest.priority && !latest.action ? '안전 신호' : latest?.painAlert ? '통증 '+latest.painAlert+'점 · SOS'
          : latest?.contact === 'yes' && !latest.action ? '연락 요청' : latest?.checks?.length && !latest.action ? '답변 확인 필요'
          : latest ? eventTitle(latest) : '통화 대기';
        return <li key={seniorId}><a className="demo-roster-link demo-card" href={managerAddress(seniorId)}
          data-updated={change?.seniorId === seniorId}>
          <strong className="demo-roster-rank">{rank}<span className="sr-only">위</span></strong>
          <div className="demo-roster-person">
            <strong>{seniors[seniorId].name} 어르신</strong>
            {sample && <span className="demo-seed-tag">가상</span>}
            <small>{status}{(sample || preview || latest) ? ' · ' : ''}{sample?.time ?? (preview ? timeLabel(preview.time) : latest ? timeLabel(latest.kind === 'sos' ? latest.manualAt ?? latest.time : latest.time) : '')}
              {seniors[seniorId].scheduledTime && ' · '+seniors[seniorId].scheduledTime+' 예약'}</small>
          </div>
          {grade ? <span className={`demo-status ${grade}`}>{levels[grade]}</span> : latest && <ActionStatus event={latest}/>}
          <ChevronRight size={15} aria-hidden="true"/>
        </a></li>;
      })}
    </ol>
    {!visible.length && <p className="demo-placeholder">해당 등급의 어르신이 없어요.</p>}
  </section>;
}

function ScoreChart({ scores, hasToday }: { scores: (number | null)[]; hasToday: boolean }) {
  if (!scores.some(score => score != null)) return <p className="demo-person-meta">활동 기록이 없습니다.</p>;
  const day = new Intl.DateTimeFormat('ko-KR', { weekday: 'short', timeZone: 'Asia/Seoul' });
  const today = Date.now();
  return <div className="demo-chart" role="img"
    aria-label={`${hasToday ? '오늘까지' : '어제까지'} 최근 ${scores.length}일 활동범위 점수. 오래된 순서로 ${scores.map(s => s == null ? '기록 없음' : s+'점').join(', ')}`}>
    <div className="demo-chart-bars" aria-hidden="true">
      {scores.map((score, index) => <div className="demo-chart-track" key={index} title={score == null ? '기록 없음' : `${score}점`}>
        {score != null && <span className={index === scores.length - 1 ? 'latest' : undefined} style={{ height: `${score}%`, minHeight: 2 }}/>}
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
  voice: ReturnType<typeof useSeniorCall> & { begin: (sample: boolean) => void };
  name: string;
  disabled: boolean;
  lastCall?: Extract<CareEvent, { kind: 'call' }>;
  latestSos?: Extract<CareEvent, { kind: 'sos' }>;
  requestSos: () => void;
};

function formatVoiceScore(score: number) {
  const rounded = Number(score.toFixed(2));
  // Don't display a higher grade's cutoff when the raw value falls just short.
  return (rounded === 30 || rounded === 50) && score < rounded ? score : rounded;
}

function AnswerReview({step, reply}: {step: number; reply: VoiceReply | null}) {
  const scores = reply?.emotion_percentages;
  const stats = reply?.prosody;
  return <article className="demo-answer-review">
    <strong>{step + 1}. {seniorQuestions[step].question}</strong>
    <span>{reply?.transcript || '받아쓴 내용이 없어요.'}</span>
    {scores && reply.emotion_probabilities ? <>
      <b>주요 감정 {reply.emotion_ko} · 우울도 {reply.depression_score}점</b>
      <ul aria-label="답변의 감정별 확률">
        {emotions.map(([key, label, color]) => <li key={key}>
          <i aria-hidden="true" style={{background: color}}/>{label} {scores[key].toFixed(2)}%
        </li>)}
      </ul>
      {stats && <dl aria-label="운율 통계">
        <dt>음성 활성 비율</dt><dd>{(stats.speech_rate_ratio * 100).toFixed(1)}%</dd>
        <dt>평균 음높이</dt><dd>{stats.mean_f0_hz.toFixed(1)} Hz</dd>
        <dt>평균 에너지</dt><dd>{stats.mean_energy.toFixed(5)} RMS</dd>
      </dl>}
    </> : <small>목소리를 분석할 수 없어 평균에서 제외했어요.</small>}
  </article>;
}

function SeniorScreen({ name, disabled, lastCall, latestSos, requestSos, voice }: SeniorProps) {
  const sosInProgress = !!latestSos && !latestSos.action;
  const manualPending = sosInProgress && !!latestSos.manualSource;
  const showSos = latestSos && (sosInProgress || !lastCall || (latestSos.action?.time ?? latestSos.time) >= lastCall.time);
  const source = latestSos?.manualSource ?? latestSos?.source;
  const sosTitle = source === 'manager' || source === 'family'
    ? '도움 요청이 왔어요' : '도움을 요청했어요';
  const sosMessage = latestSos?.action ? '케어매니저가 조치를 기록했어요.'
    : latestSos?.acknowledged ? '케어매니저가 확인 중이에요.' : '케어매니저의 확인을 기다리고 있어요.';
  const SosIcon = latestSos?.action ? Check : latestSos?.acknowledged ? PhoneCall : Siren;
  const { screen } = voice;
  const followUp = screen?.step === seniorQuestions.length;
  const last = followUp || screen?.step === seniorQuestions.length - 1;
  if (screen?.support) {
    const failed = screen.support === 'unrecognized';
    return <div className="demo-senior-screen">
      <div className="demo-senior-greeting" role="alert">
        <span className="demo-halo"><HandHeart size={56} aria-hidden="true"/></span>
        <h2>{screen.status}</h2>
        <p>{failed ? '통화를 다시 시작하거나 도움이 필요하면 SOS를 눌러 주세요.'
          : voice.sample ? '예시 통화를 멈췄어요. 실제 요청은 보내지 않았어요.'
          : screen.support === 'sent' ? '안부 질문을 멈추고 케어매니저에게 긴급 요청을 보냈어요.'
          : '긴급 요청을 보내지 못했어요. SOS를 눌러 다시 요청해 주세요.'}</p>
        {!failed && latestSos?.priority && <p>{sosMessage}</p>}
      </div>
      <div className="demo-call-controls">
        {screen.offerCounseling && <a className="demo-button demo-primary" href="tel:+82109?oai_link_source=model_response_hotline">
          <PhoneCall aria-hidden="true"/>자살예방상담전화 109</a>}
        <SosRequestButton active={manualPending} disabled={disabled} request={requestSos}/>
        <button type="button" className="demo-button demo-secondary" onClick={voice.back}>처음으로</button>
      </div>
    </div>;
  }
  if (screen) {
    const { result } = screen;
    const finished = result !== undefined;
    return <div className="demo-senior-screen">
      {finished || screen.finalizing ? <div className="demo-senior-greeting demo-senior-review">
        <span className="demo-mascot" aria-hidden="true"/>
        <h2 role="status">{screen.status}</h2>
        {screen.notice && <p role="status">{screen.notice}</p>}
        {result ? <section className="demo-emotions">
          {screen.voiceResult && <div className="demo-voice-score">
            <strong>목소리 판정 · {levels[screen.voiceResult.level]}</strong>
            <b>우울도 {formatVoiceScore(screen.voiceResult.score)}점{screen.voiceResult.label && ' · 우울함'}</b>
            <span>{screen.voiceResult.reason}</span>
            <small>목소리에서 추정한 슬픔 비율이에요. 의학적 진단에는 사용할 수 없어요.</small>
          </div>}
          <h3>감정별 확률</h3>
          <table aria-label="감정별 확률">
            <thead><tr><th>감정</th><th colSpan={2}>답변 {result.count}개 평균</th></tr></thead>
            <tbody>{emotions.map(([key, label, color], i) => <tr key={key}>
              <th scope="row">{label}</th>
              <td><div><span style={{width: result.values[i] + '%', background: color}}/></div></td>
              <td>{result.values[i].toFixed(2)}%</td>
            </tr>)}</tbody>
          </table>
          <small>이 화면에서만 보이는 참고용 결과예요. 합성 음성으로 학습한 모델을 사용해요.</small>
        </section> : finished && <p>분석할 수 있는 답변이 없어요.</p>}
        {result && screen.services !== undefined && <section className="senior-services" aria-label="추천 복지서비스">
          <h3>{voice.sample ? '예시 통화 추천 서비스' : '추천 서비스'}</h3>
          <ServiceList services={screen.services}/>
        </section>}
        {!!screen.review?.length && <details>
          <summary>질문별 감정과 {voice.sample ? '예시 답변' : '내 답변'} 보기</summary>
          <small>자동으로 받아쓴 내용은 실제 말씀과 다를 수 있어요. 음성 활성 비율은 녹음 중 소리가 감지된 구간의 비율이에요.</small>
          <section className="demo-answer-list" aria-label="질문별 분석" tabIndex={0}>
            {screen.review.map(item => <AnswerReview key={item.step} {...item}/>)}
          </section>
        </details>}
        {screen.error && <p role="alert">{screen.error}</p>}
      </div> : <div className="demo-dialogue" aria-live="polite">
        <span className="demo-mascot" aria-hidden="true"/>
        <div className="demo-progress" aria-hidden="true">
          {seniorQuestions.map((q, i) => <span key={q.question} data-complete={i <= screen.step}/>)}
        </div>
        <span>{voice.sample ? '예시 통화' : '안부 도우미'} · {followUp ? '연락 의사 확인' : seniorQuestions[screen.step].section + ' 질문 · ' + (screen.step + 1) + ' / ' + seniorQuestions.length}</span>
        <h2>{followUp ? '케어매니저 연결이 필요하신가요?' : seniorQuestions[screen.step].question}</h2>
        <div className="demo-answer"><Activity aria-hidden="true"/>{screen.status}
          <p>{screen.detail ?? '말씀이 끝나면 자동으로 넘어가요.'}</p>
        </div>
      </div>}
      <div className="demo-call-controls">
        {finished ? <button className="demo-button demo-primary" onClick={voice.back}>처음으로</button> :
          !screen.finalizing && <div className="demo-call-buttons">
            <button className="demo-button demo-danger" onClick={voice.stop}><PhoneOff aria-hidden="true"/>통화 종료</button>
            <button className="demo-button demo-primary" disabled={!screen.speaking} onClick={voice.next}>
              {last ? '답변 완료' : '다음'}<ArrowRight aria-hidden="true"/>
            </button>
          </div>}
        <SosRequestButton active={manualPending} disabled={disabled} request={requestSos}/>
        {showSos && <p role="status">{sosMessage}</p>}
      </div>
    </div>;
  }
  return <div className="demo-senior-screen">
    <div className="demo-senior-greeting" role="status">
      {showSos ? <>
        <span className="demo-halo" data-complete={!!latestSos.action}><SosIcon size={58} aria-hidden="true"/></span>
        <h2>{latestSos.action ? '조치를 마쳤어요' : latestSos.acknowledged ? '요청을 확인했어요' : sosTitle}</h2>
        <p>{sosMessage}</p>
      </> : <>
        <span className="demo-mascot" aria-hidden="true"/>
        <h2>{name} 어르신, 안녕하세요!</h2>
        <p>오늘 안부를 들려주세요.</p>
      </>}
    </div>
    <div className="demo-call-controls">
      {!showSos && <p className="demo-call-guide">질문이 끝나면 편하게 말씀하세요.<br/>필요하면 한 번 더 여쭤볼게요.</p>}
      {voice.error && <p role="alert">{voice.error}</p>}
      <button type="button" className="demo-button demo-primary" onClick={() => voice.begin(false)} disabled={disabled}>
        <PhoneCall aria-hidden="true"/> 안부 통화 시작
      </button>
      <SosRequestButton active={manualPending} disabled={disabled} request={requestSos}/>
      <p>받아쓰기를 위해 답변 음성을 Google Cloud로 보내요.<br/>긴급 표현이 감지되면 케어매니저에게 알려요.<br/>우울도와 문항별 판정은 돌봄 순위에 사용해요.</p>
      <button type="button" className="demo-example-link" disabled={disabled} onClick={() => voice.begin(true)}>마이크 없이 예시 통화</button>
      <p>예시 통화는 가상 기록의 순위만 바꿔요.</p>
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
  desktopKey: string;
  version: number;
  seniorId: SeniorId;
  events: CareEvent[];
  selected?: CareEvent;
  row?: RosterRow;
  rank: number;
  scores: (number | null)[];
  hasToday: boolean;
  disabled: boolean;
  select: (id: string) => void;
  acknowledge: (id: string) => void;
  record: (id: string, record: CareRecord) => void;
};

function Evidence({ event }: { event: Extract<CareEvent, { kind: 'call' }> }) {
  if (event.voiceOnly) return null;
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
  if (event.manualSource) return sosSources[event.manualSource] + ' 화면에서 직접 SOS를 요청했어요.';
  return event.source ? `${sosSources[event.source]} 화면에서 SOS를 요청했어요.` : 'SOS 요청이 접수됐어요.';
}

function ManagerScreen({ desktopKey, version, seniorId, row, rank, events, selected, scores, hasToday, disabled, select, acknowledge, record }: ManagerProps) {
  const name = useContext(Directory)[seniorId].name;
  const charts = <QuestionHistory key={seniorId} id={seniorId} name={name} desktopKey={desktopKey} version={version}/>;
  const urgent = selected && eventLevel(selected) === 'urgent' && !selected.action;
  const waiting = events.filter(event => !event.alarmId && eventLevel(event) !== 'normal' && !event.action).length;
  const selectedLevel = selected && eventLevel(selected);
  const summaries = {
    normal: '평소와 같아요',
    attention: '한 끼를 거르셨어요',
    warning: '식사와 외출에 변화가 있어요',
    urgent: '긴급 요청이 있어요',
  };
  return <>
    <div className="demo-block-heading"><Profile seniorId={seniorId}/>{rank > 0 && <span>현재 {rank}위</span>}</div>
    {selected && !selected.action && (selected.contact === 'yes' || !!selected.checks?.length) &&
      <div className="demo-card" role="status">
        {selected.contact === 'yes' && <strong>어르신이 케어매니저 연락을 요청했어요.</strong>}
        {!!selected.checks?.length && <p>확인이 필요한 답변 · {selected.checks.join(' · ')}</p>}
      </div>}
    {!urgent && charts}
    {row && (row.sample || row.preview) && <RosterExample row={row}/>}
    {selected && <div className="demo-event-detail" key={selected.id}>
      {selected.kind === 'sos' ? <div className="demo-card demo-alarm" data-complete={!!selected.action}>
        <div className="demo-block-heading">
          <h3>{selected.action ? <CircleCheck/> : <Siren/>} {selected.manualSource ? '직접 SOS 요청' : selected.priority ? '긴급 신호' : 'SOS 요청'}</h3>
          <ActionStatus event={selected}/>
        </div>
        {(selected.manualSource || !selected.priority) && <p>{sosOrigin(selected)}</p>}
        {selected.priority && <p>안부 통화 중 긴급 신호가 감지됐어요.</p>}
        {selected.painAlert && <p>통증 {selected.painAlert}점으로 긴급 요청이 접수됐어요.</p>}
        {rank === 1 && (selected.manualSource || selected.priority) && !selected.action && <p>다른 요청보다 먼저 어르신의 안전을 확인해 주세요.</p>}
        <time dateTime={selected.manualAt ?? selected.priorityAt ?? selected.time}>{dateTimeLabel(selected.manualAt ?? selected.priorityAt ?? selected.time)}</time>
      </div> : <div className="demo-card">
        <div className="demo-block-heading">
          <h3><Phone size={17}/>안부 통화</h3>
          <time dateTime={selected.time}>{timeLabel(selected.time)}</time>
        </div>
        <div className="demo-block-heading demo-result">
          <h3>{selected.voiceOnly ? '안부 통화를 마쳤어요' : summaries[eventLevel(selected)]}</h3>
          {selected.voiceOnly && selected.grade ? <span className={`demo-status ${selected.grade}`}>{levels[selected.grade]}</span> : <RiskBadge event={selected}/>}
        </div>
        <Evidence event={selected}/>
      </div>}
      {selectedLevel === 'normal' ? <p className="demo-saved"><CircleCheck size={18}/>가족 리포트에 반영했어요.</p>
        : selected.action ? <div className="demo-card">
          <Response event={selected}/>
          <p className="demo-saved" role="status"><CheckCheck size={18}/>가족에게 공유했어요.</p>
        </div>
        : selected.alarmId ? <button className="demo-button demo-ack" onClick={() => select(selected.alarmId!)}>연결된 SOS 요청 확인</button>
        : selected.kind === 'sos' && !selected.acknowledged ? <button type="button" className="demo-button demo-ack" onClick={() => acknowledge(selected.id)} disabled={disabled}>
          <BellRing size={18} aria-hidden="true"/> SOS 요청 확인
        </button> : <CareForm actions={availableActions(selected)} disabled={disabled} onRecord={action => record(selected.id, action)}/>}
    </div>}
    {urgent && charts}
    {!row?.sample && !row?.preview && events.length !== 1 && <div className="demo-block">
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
      <li><time dateTime={event.manualAt ?? event.time}>{timeLabel(event.manualAt ?? event.time)}</time>{sosOrigin(event)}</li>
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
            <dt>요청한 역할</dt><dd>{event.manualSource ? sosSources[event.manualSource] : event.source ? sosSources[event.source] : '기록 없음'}</dd>
            <dt>케어매니저 확인</dt><dd>{event.acknowledgedAt
              ? <time dateTime={event.acknowledgedAt}>{dateTimeLabel(event.acknowledgedAt)}</time>
              : event.acknowledged ? '확인됨' : '확인 대기'}</dd>
          </>}
          {event.kind === 'call' && !event.voiceOnly && <><dt>활동범위 점수</dt><dd>{callScore(event)}점</dd></>}
          {event.action && <><dt>조치 기록 시각</dt><dd><time dateTime={event.action.time}>{dateTimeLabel(event.action.time)}</time></dd></>}
        </dl>
        {event.kind === 'call' && !event.voiceOnly && <>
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
  scores: (number | null)[];
  hasToday: boolean;
  lastCall?: CareEvent;
};

function FamilyScreen({ seniorId, events, scores, hasToday, lastCall }: FamilyProps) {
  const recentScore = scores[scores.length - 1];
  const latestSos = pendingSos(events) ?? (events[0]?.kind === 'sos' ? events[0] : undefined);
  const summaries = {
    normal: '오늘은 평소와 비슷하게 지내셨어요.',
    attention: '입맛이 없어 아침을 거르셨어요.',
    warning: '무릎 통증으로 사흘째 외출을 쉬셨어요.',
    urgent: '케어매니저가 긴급 요청을 확인하고 있어요.',
  };
  return <>
    <Profile seniorId={seniorId}/>
    {latestSos?.kind === 'sos' && <SosTimeline event={latestSos}/>}
    <div className="demo-family-report demo-card">
      <div className="demo-block-heading"><h3>주간 상태 리포트</h3>{lastCall ? <RiskBadge event={lastCall}/> : <ChartNoAxesColumnIncreasing size={19} aria-hidden="true"/>}</div>
      {recentScore != null && <div className="demo-score"><strong>{recentScore}<small>점</small></strong><span>{hasToday ? '오늘' : '어제'} 활동범위</span></div>}
      <ScoreChart scores={scores} hasToday={hasToday}/>
      <p className="demo-report-summary">{lastCall?.kind === 'call' && lastCall.voiceOnly
        ? '오늘 안부 통화를 마쳤어요.' : lastCall ? summaries[eventLevel(lastCall)] : '오늘 안부 통화 기록을 기다리고 있어요.'}</p>
      <details className="demo-disclosure demo-scores-disclosure">
        <summary>날짜별 점수 <ChevronDown size={15} aria-hidden="true"/></summary>
        <dl className="demo-daily-scores">
          {scores.map((score, index) => {
            const daysAgo = scores.length - 1 - index + Number(!hasToday);
            return <div key={index}><dt>{daysAgo === 0 ? '오늘' : daysAgo === 1 ? '어제' : `${daysAgo}일 전`}</dt><dd>{score == null ? '기록 없음' : score+'점'}</dd></div>;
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
  const senior = snapshot?.seniorId ? baseSeniors[snapshot.seniorId] ?? (snapshot.displayName ? {name:snapshot.displayName} : undefined) : undefined;
  const latestSos = snapshot?.events.find(event => event.kind === 'sos');
  const lastCall = snapshot?.events.find(event => event.kind === 'call');
  const voice = useSeniorCall(key, snapshot?.generation, expired);

  function begin(sample: boolean) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    void voice.start(id, (answerCount, signals, ratios, completed, receive) =>
      send({ type: 'call', id, answerCount, signals, ratios, completed, preview: sample, voiceOnly: true }, undefined, receive), sample);
  }

  return <div className="care-demo demo-phone"><div className="demo-phone-card">
    <DemoHeader brand={brand} online={online} status={voice.screen?.support || voice.screen?.result !== undefined ? '통화 종료' : voice.screen ? '통화 중' : '안부 통화'}/>
    <main className="demo-phone-workspace">
      <h1 className="sr-only">어르신 안부 화면</h1>
      {(!key || error || (!online && !expired)) && <p className="demo-message" role={error ? 'alert' : 'status'}>
        {!key ? '컴퓨터에서 만든 스마트폰 연결 주소를 열어 주세요.' : error || '컴퓨터의 시연 서버에 연결하고 있어요.'}
      </p>}
      {senior && <SeniorScreen name={senior.name} voice={{...voice, begin}}
        disabled={!online || busy || expired} lastCall={lastCall} latestSos={latestSos}
        requestSos={() => void send({ type: 'sos' })}/>}
    </main>
  </div></div>;
}

function PhonePairing({ phoneKeys, current }: { phoneKeys?: Record<SeniorId, string>; current: SeniorId }) {
  const seniors = useContext(Directory);
  const seniorIds = Object.keys(seniors);
  const [origin, setOrigin] = useState('');
  const [message, setMessage] = useState('');
  const [person, setPerson] = useState<SeniorId>(current);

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
      <label className="demo-pairing-select">통화할 어르신
        <select value={person} onChange={e => { setPerson(e.target.value as SeniorId); setMessage(''); }}>
          {seniorIds.map(id => <option key={id} value={id}>{seniors[id].name}</option>)}
        </select>
      </label>
      {origin && phoneKeys && [person].map(seniorId => {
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
          <a href={address} className="demo-button demo-primary demo-open-call" target="_blank" rel="noopener noreferrer">
            <PhoneCall size={16}/>{name} 어르신 화면 열기
          </a>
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
  const { snapshot, online, expired, busy, error, send, addMember } = useDemoConnection(keys.desktopKey);
  const seniors: Record<string, SeniorProfile> = {...baseSeniors};
  for (const [id, person] of Object.entries(snapshot?.members ?? {})) seniors[id] = {...person, previousScores:[]};
  const seniorIds = Object.keys(seniors);
  const requestedSenior = new URLSearchParams(location.search).get('senior');
  const managerSeniorId = seniorIds.find(id => id === requestedSenior);
  const [adding, setAdding] = useState(false);
  const toolbarSeniorId = managerSeniorId ?? defaultSeniorId;
  const previousScores = managerSeniorId ? seniors[managerSeniorId].previousScores : [];
  const allEvents = snapshot?.events ?? [];
  const events = allEvents.filter(event => event.seniorId === managerSeniorId);
  const roster = snapshot?.roster ?? [];
  const top = allEvents.find(event => event.id === roster[0]?.eventId && event.seniorId === roster[0]?.seniorId);
  const safety = top?.kind === 'sos' && (top.manualSource || top.priority) && !top.action ? top : null;
  const safetyId = safety ? safety.id + ':' + (safety.manualAt ?? '') : undefined;
  const pending = pendingSos(events);
  const rankIndex = roster.findIndex(row => row.seniorId === managerSeniorId);
  const focusId = roster[rankIndex]?.eventId;
  const focus = events.find(event => event.id === focusId);
  const [selection, setSelection] = useState<{ id: string; focusId: string; safetyId?: string } | null>(null);
  const selected = selection && selection.focusId === focusId && selection.safetyId === safetyId
    ? events.find(event => event.id === selection.id) ?? focus : focus;
  const managerEvents = focus ? [focus, ...events.filter(event => event !== focus)] : events;
  const lastCall = events.find(event => event.kind === 'call');
  const hasToday = roster[rankIndex]?.hasToday ?? false;
  const scores = roster[rankIndex]?.activityHistory ?? previousScores;
  const disabled = !online || busy || expired;
  useEffect(() => {
    if (!adding && (safety || focus?.kind === 'sos')) document.querySelector('#demo-manager .demo-panel-body')?.scrollTo(0, 0);
  }, [safetyId, focus?.id, adding]);

  return <Directory.Provider value={seniors}><div className="care-demo">
    <main className="demo-workspace">
      <h1 className="sr-only">동행AI 돌봄 시연</h1>
      <div className="demo-toolbar" aria-label="시연 조작">
        {expired ? <button className="demo-reset" type="button" onClick={openNew}>{savedBook(keys.desktopKey) ? '회원·기록 이어서 연결' : '새 시연 만들기'}</button> : <>
          <SampleControl disabled={disabled} send={command => send(command, toolbarSeniorId)}/>
          <div className="demo-toolbar-actions">
            <PhonePairing key={toolbarSeniorId} current={toolbarSeniorId} phoneKeys={snapshot?.phoneKeys}/>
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
              {id === 'demo-manager' && !managerSeniorId ? <><Connection online={online}/>
                {!adding && <button type="button" className="member-add" disabled={disabled} onClick={() => setAdding(true)}>
                  <UserPlus size={16}/>어르신 추가</button>}</> :
                managerSeniorId && <SosRequestButton active={id === 'demo-manager' ? !!pending : !!pending?.manualSource} disabled={disabled}
                  request={() => void send({ type: 'sos', source: id === 'demo-manager' ? 'manager' : 'family' }, managerSeniorId)}/>}
            </div>
            {id === 'demo-manager' && safety && <div role="alert" className="demo-first-alert">
              <a href={managerAddress(safety.seniorId)}>
                <Siren size={21} aria-hidden="true"/>
                <span><strong>{safety.manualSource ? '1순위 SOS' : '긴급 신호'} · {seniors[safety.seniorId].name} 어르신</strong>
                  {safety.manualSource && sosSources[safety.manualSource] + ' 직접 요청 · '}
                  {safety.acknowledged ? '확인 중' : '먼저 확인해 주세요'}</span>
                <ChevronRight size={19} aria-hidden="true"/>
              </a>
            </div>}
            <div className="demo-panel-body device-content" key={managerSeniorId ?? (id === 'demo-manager' && adding ? 'registration' : 'roster')}
              tabIndex={id === 'demo-family' && !managerSeniorId ? undefined : 0} aria-label={`${title} 화면 내용`}>
              {id === 'demo-manager' ? managerSeniorId
                ? <ManagerScreen desktopKey={keys.desktopKey} version={snapshot?.version ?? 0} row={roster[rankIndex]} rank={rankIndex+1} seniorId={managerSeniorId} events={managerEvents} selected={selected} scores={scores} hasToday={hasToday} disabled={disabled}
                    select={id => {
                      if (focusId) setSelection({ id, focusId, safetyId });
                      document.querySelector('#demo-manager .demo-panel-body')?.scrollTo(0, 0);
                    }}
                    acknowledge={id => void send({ type: 'acknowledge', id }, managerSeniorId)}
                    record={(id, record) => void send({ type: 'record', id, record }, managerSeniorId)}/>
                : adding ? <AddMember disabled={disabled} save={addMember} close={() => setAdding(false)}/>
                : <ManagerRoster events={allEvents} rows={roster} change={snapshot?.rankChange}/>
                : managerSeniorId && <FamilyScreen seniorId={managerSeniorId} events={events} scores={scores.slice(-7)} hasToday={hasToday} lastCall={lastCall}/>}
            </div>
            <div className="device-home" aria-hidden="true"><span/></div>
          </div>
        </section>)}
      </div>
    </main>
  </div></Directory.Provider>;
}

function DemoDesktop() {
  const [keys, setKeys] = useState(savedDemoKeys);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function openNew() {
    setBusy(true);
    setError('');
    try { setKeys(await createDemoSession(savedDemoKeys()?.desktopKey)); }
    catch (err) { setError(err instanceof Error ? err.message : '시연 서버에 연결할 수 없어요. 서버를 시작한 뒤 다시 연결해 주세요.'); }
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
