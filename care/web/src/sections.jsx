import React, { useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, ClipboardList, HeartHandshake, Image,
  Mic, PhoneCall, Upload, Volume2 } from 'lucide-react';
import { localTime, today } from './shared.js';

const bookingLabels = { requested: '요청됨', confirmed: '예약 확인', completed: '이용 완료' };
const callLabels = { scheduled: '발신 예약', dispatching: '발신 준비', calling: '통화 연결 중',
  completed: '응답 완료', missed: '미응답', failed: '발신 실패' };
const archiveNames = { message: '음성 메시지', album: '추억 사진', will: '음성 유언장 초안' };

function Message({ error, success }) {
  if (!error && !success) return null;
  return <div className={'banner ' + (error ? 'error' : 'success')} role={error ? 'alert' : 'status'}>{error || success}</div>;
}

function Panel({ title, description, icon: Icon, children, className = '' }) {
  return <section className={'panel section-panel ' + className}><div className="panel-heading list-heading"><div><h2>{title}</h2>
    {description && <p>{description}</p>}</div>{Icon && <Icon size={21}/>}</div>{children}</section>;
}

export function WeeklyReport({ care }) {
  const values = care?.days?.filter(item => item.score !== null) ?? [];
  return <Panel title="주간 컨디션 리포트" description="최근 7일간 어르신이 기록한 컨디션이에요." icon={Activity} className="weekly-panel">
    <div className="section-body">
      {values.length ? <div className="weekly-chart" aria-label="최근 7일 기록">
        {care.days.map(item => <div key={item.day}><strong>{item.score ?? '—'}</strong><span className="chart-track"><span style={{ height: (item.score ?? 0) + '%' }}/></span><small>{item.day.slice(5).replace('-', '/')}</small></div>)}
      </div> : <p className="muted">컨디션 체크를 마치면 주간 변화가 여기에 표시돼요.</p>}
    </div>
  </Panel>;
}

function Condition({ data, setPage }) {
  const [answers, setAnswers] = useState([]);
  const [step, setStep] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const questions = data.care?.questions;
  if (!questions) return <Panel title="컨디션 체크"><div className="section-body"><p>질문을 불러오는 중이에요.</p></div></Panel>;
  async function advance() {
    if (step < questions.length - 1) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const output = await data.change('/condition', 'POST', { answers });
      setResult(output.score);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return <Panel title="컨디션 체크" icon={ClipboardList}>
    <div className="section-body check-form">
      {result !== null ? <div className="check-result"><CheckCircle2 size={34}/><h3>오늘의 컨디션 점수</h3>
        <strong>{result}<small> / 100점</small></strong><p>현재 답변을 바탕으로 한 활동 참고 점수예요.</p>
        <button className="button primary" onClick={() => setPage('services')}>추천 서비스 보기 <ArrowRight size={17}/></button></div> : <>
        <div className="check-progress"><span>질문 {step + 1} / {questions.length}</span><progress max={questions.length} value={step + 1}/></div>
        <fieldset><legend>{questions[step]}</legend>
          <div className="answers">{['전혀 없어요', '조금 있어요', '꽤 있어요', '많이 있어요'].map((answer, index) => <label key={answer}
            className={answers[step] === index ? 'checked' : ''}><input type="radio" name={'answer-' + step} checked={answers[step] === index}
              onChange={() => setAnswers(previous => Object.assign([...previous], { [step]: index }))}/>{answer}</label>)}</div>
        </fieldset>
        <Message error={error}/>
        <div className="check-actions"><button className="button pale" onClick={() => setStep(Math.max(0, step - 1))} disabled={step === 0 || busy}><ArrowLeft size={17}/>이전</button>
          <button className="button primary" onClick={advance} disabled={answers[step] === undefined || busy}>
            {busy ? '저장 중…' : step === questions.length - 1 ? '결과 보기' : '다음'}<ArrowRight size={17}/></button></div>
      </>}
    </div>
  </Panel>;
}

function BookingRow({ item, data, role, run }) {
  const [feedback, setFeedback] = useState('');
  const canUpdate = role === 'manager' && item.state !== 'completed';
  return <li className="record-row"><div><strong>{item.service}</strong><p>{item.day} 방문 희망일 · {bookingLabels[item.state]}</p>
    {item.feedback && <p>이용 후기 · {item.feedback}</p>}</div>
    {canUpdate && <button className="button pale" onClick={() => run(
      () => data.change('/bookings/' + item.id, 'PATCH', { state: item.state === 'requested' ? 'confirmed' : 'completed' }),
      '예약 상태를 갱신했어요.')}>{item.state === 'requested' ? '예약 확인' : '이용 완료'}</button>}
    {!canUpdate && role !== 'manager' && item.state === 'completed' && !item.feedback && <form className="feedback" onSubmit={event => {
      event.preventDefault();
      run(() => data.change('/bookings/' + item.id, 'PATCH', { state: 'feedback', feedback }), '이용 후기를 남겼어요.');
    }}><input aria-label="이용 후기" placeholder="이용 후기" required maxLength={300} value={feedback} onChange={event => setFeedback(event.target.value)}/>
      <button className="button pale">남기기</button></form>}
  </li>;
}

function useAction() {
  const [notice, setNotice] = useState({});
  const current = useRef(false);
  const [busy, setBusy] = useState(false);
  async function run(action, success) {
    if (current.current) return;
    current.current = true;
    setBusy(true);
    setNotice({});
    try {
      await action();
      setNotice({ success });
    } catch (err) {
      setNotice({ error: err.message });
    } finally {
      current.current = false;
      setBusy(false);
    }
  }
  return { notice, run, busy };
}

function Services({ data, role }) {
  const [selected, setSelected] = useState('');
  const [day, setDay] = useState(today);
  const { notice, run, busy } = useAction();
  const score = data.care?.latest?.score;
  const display = [...(data.care?.services ?? [])].sort((a, b) => {
    if (score == null) return 0;
    const band = score >= 65 ? 'high' : 'low';
    return Number(b.score === band) - Number(a.score === band);
  });
  return <>
    {role !== 'manager' && <Panel title="생활 서비스" description={score == null ? '필요한 서비스를 골라 케어매니저에게 요청하세요.' : '최근 컨디션에 맞는 서비스를 먼저 보여드려요.'} icon={HeartHandshake}>
      <div className="section-body">
        <div className="services-grid">{display.map(item => <button key={item.id} className={'service-card ' + (selected === item.id ? 'chosen' : '')}
          aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
          <CalendarDays size={19}/><strong>{item.title}</strong><span>{item.detail}</span>
        </button>)}</div>
        {selected && <form className="inline-form" onSubmit={event => {
          event.preventDefault();
          run(async () => { await data.change('/bookings', 'POST', { service: selected, day }); setSelected(''); }, '서비스 예약을 요청했어요.');
        }}><label>방문 희망일 <input type="date" value={day} min={today()} required onChange={event => setDay(event.target.value)}/></label>
          <button className="button primary" disabled={busy}>예약 요청</button></form>}
        <Message {...notice}/>
      </div>
    </Panel>}
    <Panel title="예약 내역" icon={CalendarDays}>
      <div className="section-body">
        {!data.care?.bookings?.length && <p className="muted">아직 예약 요청이 없어요.</p>}
        <ul className="record-list">{data.care?.bookings?.map(item => <BookingRow key={item.id} {...{ item, data, role, run }}/>)}</ul>
        {role === 'manager' && <Message {...notice}/>}
      </div>
    </Panel>
  </>;
}

function Calls({ data, demo }) {
  const [when, setWhen] = useState('');
  const [wav, setWav] = useState(null);
  const { run, busy, notice } = useAction();
  const care = data.care;
  return <div className="feature-grid">
    <Panel title="안부 전화" icon={PhoneCall} description="예약된 시간에 전화를 걸고 응답과 확인 요청을 기록해요.">
      <div className="section-body">
        {care?.voiceEnabled ? <form className="inline-form" onSubmit={event => {
          event.preventDefault();
          run(() => data.change('/calls', 'POST', { scheduledAt: new Date(when).toISOString() }), '케어콜을 예약했어요.');
        }}>
          <label>발신 시간 <input type="datetime-local" value={when} required onChange={event => setWhen(event.target.value)}/></label>
          <button className="button primary" disabled={busy}>발신 예약</button>
        </form> : <p className="muted">실제 발신 연동이 설정되어 있지 않아요.</p>}
        {demo && <div className="demo-controls"><strong>시뮬레이션</strong><div className="filters">
          {[['completed', '정상 응답'], ['missed', '미응답'], ['help', '도움 요청']].map(([state, label]) => <button key={state} disabled={busy}
            onClick={() => run(() => data.change('/calls/demo', 'POST', { state }), '케어콜 결과를 기록했어요.')}>{label}</button>)}
        </div></div>}
        <ul className="record-list">{care?.calls?.map(item => <li className="record-row" key={item.id}><div>
          <strong>{callLabels[item.state] ?? item.state}{item.help && ' · 도움 요청'}</strong><p>{localTime(item.scheduledAt || item.created_at, true)}</p>
        </div>{item.sample && <small className="pill">시뮬레이션</small>}</li>)}</ul>
      </div>
    </Panel>
    <Panel title="음성 분석" icon={Activity} description="녹음 파일에서 감정 분류와 모델의 상태 추정치를 확인해요.">
      <div className="section-body">
        {care?.modelEnabled ? <form className="inline-form" onSubmit={event => {
          event.preventDefault();
          if (wav) run(() => data.change('/analysis', 'POST', wav, true), '음성 분석을 완료했어요.');
        }}><label>음성 파일 <input type="file" accept=".wav,audio/wav" required onChange={event => setWav(event.target.files[0])}/></label>
          <button className="button primary" disabled={!wav || busy}><Upload size={16}/>분석</button>
        </form> : <p className="muted">TensorFlow 모델 경로가 설정되면 WAV 분석을 사용할 수 있어요.</p>}
        <ul className="record-list">{care?.signals?.map(item => <li key={item.id} className="record-row"><div>
          <strong>{item.emotion_ko}{Number.isFinite(item.depression_score_estimate) && ' · 추정치 ' + Math.round(item.depression_score_estimate) + '점'}</strong>
          <p>{item.day} · {item.dataset_kind === 'synthetic' ? '합성 학습 모델' : '모델 참고 신호'}</p>
        </div></li>)}</ul>
      </div>
    </Panel><div className="feature-notice"><Message {...notice}/></div>
  </div>;
}

function MemoryPlayback({ item, token }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let localUrl;
    fetch('/api/memories/' + item.id, { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('media');
        return response.blob();
      }).then(blob => {
        if (controller.signal.aborted) return;
        localUrl = URL.createObjectURL(blob);
        setUrl(localUrl);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (localUrl) URL.revokeObjectURL(localUrl); };
  }, [open, item.id, token]);
  if (!open) return <button className="button pale" onClick={() => setOpen(true)}>{item.type.startsWith('audio') ? <Volume2 size={16}/> : <Image size={16}/>} 열기</button>;
  if (failed) return <span className="muted">파일을 열 수 없어요.</span>;
  if (!url) return <span className="muted">불러오는 중…</span>;
  return item.type.startsWith('audio') ? <audio controls src={url}/> : <img className="memory-image" alt={item.title} src={url}/>;
}

function Memories({ data, role }) {
  const [items, setItems] = useState([]);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('message');
  const [file, setFile] = useState(null);
  const [recording, setRecording] = useState(false);
  const recorder = useRef(null);
  const media = useRef(null);
  const form = useRef(null);
  const { run, busy, notice } = useAction();
  const load = async () => {
    const response = await fetch('/api/memories', { headers: { Authorization: 'Bearer ' + data.token } });
    if (!response.ok) throw new Error('가족 기록을 불러오지 못했어요.');
    setItems(await response.json());
  };
  useEffect(() => { if (data.token) load().catch(() => {}); }, [data.token]);
  useEffect(() => () => {
    if (recorder.current) recorder.current.onstop = null;
    media.current?.getTracks().forEach(track => track.stop());
  }, []);
  async function toggleRecording() {
    if (recording) {
      recorder.current.stop();
      return;
    }
    await run(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      media.current = stream;
      try {
        const type = ['audio/webm', 'audio/mp4'].find(mime => MediaRecorder.isTypeSupported(mime));
        const device = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
        const parts = [];
        device.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
        device.onstop = () => {
          setFile(new Blob(parts, { type: device.mimeType.split(';')[0] }));
          stream.getTracks().forEach(track => track.stop());
          setRecording(false);
        };
        recorder.current = device;
        device.start();
        setRecording(true);
      } catch (error) {
        stream.getTracks().forEach(track => track.stop());
        throw error;
      }
    });
  }
  return <Panel title="가족 기록" description="가족과 나누고 싶은 음성 메시지나 추억 사진을 보관하세요." icon={HeartHandshake}>
    <div className="section-body">
      <form ref={form} className="inline-form archive-form" onSubmit={event => {
        event.preventDefault();
        if (!file) return;
        const query = new URLSearchParams({ title, category, type: file.type.split(';')[0] });
        run(async () => { await data.change('/memories?' + query, 'POST', file, true); await load(); setFile(null); setTitle(''); form.current.reset(); }, '가족 기록을 저장했어요.');
      }}>
        <label>기록 유형 <select value={category} onChange={event => { setCategory(event.target.value); setFile(null); }}>
          <option value="message">음성 메시지</option><option value="album">추억 사진</option>{role === 'senior' && <option value="will">음성 유언장 초안</option>}</select></label>
        <label>제목 <input required maxLength={80} value={title} onChange={event => setTitle(event.target.value)}/></label>
        <label>파일 <input type="file" key={category} accept={category === 'album' ? 'image/jpeg,image/png,image/webp' : 'audio/wav,audio/mpeg,audio/mp4,audio/webm'} onChange={event => setFile(event.target.files[0])}/></label>
        {category !== 'album' && navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in window && <button className="button pale" type="button" disabled={busy} onClick={toggleRecording}><Mic size={16}/>{recording ? '녹음 끝내기' : '직접 녹음'}</button>}
        <button className="button primary" disabled={!file || busy || recording}>저장</button>
      </form>
      {category === 'will' && <p className="muted">음성 초안은 비공개로 저장되며, 가족 공유는 직접 설정할 수 있어요.</p>}
      {file && <p className="muted">{file.name || '녹음 파일 준비 완료'}</p>}
      <Message {...notice}/>
      <ul className="record-list">
        {items.map(item => <li className="record-row memory-row" key={item.id}><div><strong>{item.title}</strong>
          <p>{archiveNames[item.category]} · {localTime(item.created_at, true)}{item.category === 'will' && ' · ' + (item.shared ? '가족 공유' : '비공개')}</p></div>
          <div className="memory-actions"><MemoryPlayback item={item} token={data.token}/>
          {role === 'senior' && item.category === 'will' && <button className="button pale" disabled={busy} onClick={() => run(async () => {
            await data.change('/memories/' + item.id, 'PATCH', { shared: !item.shared });
            await load();
          }, '공유 설정을 저장했어요.')}>{item.shared ? '공유 중지' : '가족과 공유'}</button>}</div></li>)}
      </ul>
    </div>
  </Panel>;
}

export function CareSections(props) {
  const { page } = props;
  if (page === 'condition') return <Condition {...props}/>;
  if (page === 'services') return <Services {...props}/>;
  if (page === 'calls') return <Calls {...props}/>;
  if (page === 'memories') return <Memories {...props}/>;
  return null;
}
