import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, UserPlus, X } from 'lucide-react';
import { levels } from '../../shared/care-demo';
import type { ChartData, DailyRecord, Member } from '../../shared/care-demo';
import { readChart } from './care-demo-connection';
import './member-records.css';

export function AddMember({disabled, save}: {disabled: boolean; save: (member: Member) => Promise<string>}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '').trim();
    const fields = {name:text('name'), gender:text('gender'), residence:text('residence'), conditions:text('conditions') || '없음',
      medication:text('medication') === 'yes', scheduledTime:text('scheduledTime')};
    if (!fields.name || !fields.residence) { setError('이름과 거주지를 입력해 주세요.'); return; }
    if (!/^(1[89]|2[0-3]):[0-5][0-9]$/.test(fields.scheduledTime)) { setError('예약 시간은 오후 6시부터 선택할 수 있어요.'); return; }
    setSaving(true);
    setError('');
    try {
      const id = await save(fields);
      modal.current?.close();
      location.assign('/?view=demo&senior=' + encodeURIComponent(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장하지 못했습니다. 연결을 확인해 주세요.');
      setSaving(false);
    }
  }
  return <>
    <button type="button" className="member-add" disabled={disabled} onClick={() => {
      setError(''); modal.current?.showModal();
    }}><UserPlus size={16}/>어르신 추가</button>
    <dialog className="member-dialog" ref={modal} aria-labelledby="member-title" onCancel={e => { if (saving) e.preventDefault(); }}>
      <form onSubmit={submit}>
        <div className="member-top"><h2 id="member-title">어르신 회원 추가</h2>
          <button type="button" aria-label="닫기" disabled={saving} onClick={() => modal.current?.close()}><X/></button>
        </div>
        <p>로컬 시연용입니다. 가상 정보를 입력해 주세요.</p>
        <div className="member-pair">
          <label>이름<input name="name" placeholder="이름 입력" maxLength={60} autoComplete="off" required/></label>
          <label>성별<select name="gender" required defaultValue="">
            <option value="" disabled>선택</option>
            {['여성','남성','기타','미기재'].map(v => <option key={v}>{v}</option>)}
          </select></label>
        </div>
        <label>거주지<input name="residence" placeholder="시·군·구, 읍·면·동" autoComplete="off" maxLength={200} required/></label>
        <label>지병<input name="conditions" placeholder="없으면 비워 두세요" maxLength={200} autoComplete="off"/></label>
        <fieldset><legend>복약 여부</legend>
          <div className="member-pair">
            <label><input type="radio" name="medication" value="yes" required/>복약 중</label>
            <label><input type="radio" name="medication" value="no" required/>복약 안 함</label>
          </div>
        </fieldset>
        <label>안부 통화 예약 시간<input type="time" name="scheduledTime" min="18:00" max="23:59" step="60" defaultValue="18:00" required/></label>
        <p>한국 시간 18:00~23:59 · 매일 같은 시간으로 저장됩니다.</p>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="demo-button demo-primary" disabled={saving}>{saving ? '등록 중…' : '회원 등록'}</button>
      </form>
    </dialog>
  </>;
}

const labels = ['통증 위치', '통증도', '식사', '복약', '대인교류'];
const shortDate = (day: DailyRecord) => day.date.slice(5).replace('-', '/');
function value(day: DailyRecord, i: number) {
  const unknown = day.source ? '미확인' : '기록 없음';
  if (i === 0) return day.locations.join(' · ') || unknown;
  if (i === 1) return day.pain == null ? unknown : day.pain + '점';
  const grade = day.emotional[i-2];
  return grade ? levels[grade] : unknown;
}

function Charts({days, index, select}: {days:DailyRecord[]; index:number; select:(index:number)=>void}) {
  const current = days[index];
  return <>
    <div className="day-picker">
      <button disabled={!index} onClick={() => select(index-1)} aria-label="이전 날짜"><ChevronLeft size={18}/></button>
      <b aria-live="polite">{shortDate(current)}{index === 13 ? ' 오늘' : ''} · {current.source ?? '기록 없음'}</b>
      <button disabled={index === 13} onClick={() => select(index+1)} aria-label="다음 날짜"><ChevronRight size={18}/></button>
    </div>
    {labels.map((label, i) => <div key={label} className="question-series">
      <h4>{label}<span>{value(current,i)}</span></h4>
      <div role="group" className="question-cells" data-series={i} aria-label={label+' 14일 기록'}>
        {days.map((day,d) => {
          const title = shortDate(day)+' '+label+' '+value(day,i);
          const site = day.locations[0];
          const grade = i >= 2 ? day.emotional[i-2] : null;
          return <button key={day.date} aria-label={title} title={title} aria-pressed={index === d}
            data-grade={grade ?? 'unknown'} onClick={() => select(d)}>
            {i === 0 ? <span className="site-cell">{site ? site === '없음' ? '없음' : site.slice(0,2)+(day.locations.length>1 ? '+' : '') : '–'}</span> :
              i === 1 ? day.pain == null ? '–' : <><span>{day.pain}</span><i style={{height: (2 + 3.1*day.pain)+'px'}}/></> :
                grade ? levels[grade].slice(0,1) : '–'}
          </button>;
        })}
      </div>
    </div>)}
    <div className="series-dates"><span>{shortDate(days[0])}</span><span>{shortDate(days[6])}</span><span>{shortDate(days[13])}</span></div>
    <div className="series-key">{Object.entries(levels).map(([g,v]) => <span data-grade={g} key={g}>{v}</span>)}<span>– 미확인</span></div>
    <small>칸을 누르면 해당 날짜의 기록을 볼 수 있어요.{days.some(d=>d.source==='가상') && ' 가상 기록이 포함되어 있어요.'}</small>
  </>;
}

export function QuestionHistory({id, desktopKey, version, name}: {id:string; desktopKey:string; version:number; name:string}) {
  const [data, setData] = useState<ChartData>();
  const [index, select] = useState(13);
  const [error, setError] = useState(false);
  const [reload, retry] = useState(0);
  const modal = useRef<HTMLDialogElement>(null);
  const day = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date());
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    readChart(desktopKey, id, controller.signal).then(response => {
      if (!controller.signal.aborted) setData(response);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [desktopKey,id,version,reload,day]);
  if (error) return <button className="demo-reset" onClick={() => retry(n=>n+1)}>14일 기록 다시 불러오기</button>;
  if (!data) return <p role="status">기록을 불러오고 있어요.</p>;
  const {member, days} = data;
  const series = <Charts days={days} index={index} select={select}/>;
  return <>
    {member && <dl className="demo-card member-info">
      <div><dt>거주지</dt><dd>{member.residence}</dd></div>
      <div><dt>지병</dt><dd>{member.conditions}</dd></div>
      <div><dt>복약 여부</dt><dd>{member.medication ? '복약 중' : '복약 안 함'}</dd></div>
      <div><dt>통화 예약</dt><dd>매일 {member.scheduledTime}</dd></div>
    </dl>}
    <section className="demo-card question-history" aria-label="질문별 14일 기록">
      <div className="member-top"><h3>질문별 14일 기록</h3>
        <button onClick={() => modal.current?.showModal()} aria-label="차트 크게 보기"><Maximize2 size={17}/></button>
      </div>
      {series}
      <dialog ref={modal} className="member-dialog history-dialog" aria-label="질문별 14일 기록 크게 보기">
        <div className="member-top"><h2>{name} 어르신 · 14일 기록</h2>
          <button aria-label="닫기" onClick={() => modal.current?.close()}><X/></button></div>
        {series}
      </dialog>
    </section>
  </>;
}
