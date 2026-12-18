import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowRight, ArrowUpRight, Bell, CalendarDays, Check, CheckCircle2,
  ChevronRight, CircleAlert, ClipboardList, Clock3, HeartHandshake, HeartPulse, Home, LayoutList,
  ListChecks, MapPin, PhoneCall, RefreshCw, Search, ShieldCheck, Smartphone, UserRound, UsersRound } from 'lucide-react';
import { api, idempotencyKey, localTime, optionalLocation, roleNames, statuses } from './shared.js';
import { CareSections, WeeklyReport } from './sections.jsx';
import CareDemo from './care-demo';
import './style.css';

const roleIcons = { senior: UserRound, manager: LayoutList, guardian: UsersRound };
const dateLabel = () => new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', timeZone: 'Asia/Seoul',
}).format(new Date());

function Brand({ showSubtitle = false }) {
  return <a className="brand" href="/" aria-label="동행AI 홈">
    <span className="brand-icon"><HeartPulse size={23} strokeWidth={2.35}/></span>
    <span>동행<span className="brand-ai">AI</span>{showSubtitle && <small>돌봄 플랫폼</small>}</span>
  </a>;
}

function Badge({ status }) {
  const style = statuses[status];
  return <span className={'badge ' + style.color}><span className="badge-dot"/>{style.label}</span>;
}

function Avatar({ name, color = 'mint', large = false }) {
  return <span className={'avatar ' + color + (large ? ' large' : '')} aria-hidden="true">{name?.[0] ?? '어'}</span>;
}

function Banner({ icon: Icon = CircleAlert, children, tone = 'notice' }) {
  return <div className={'banner ' + tone} role={tone === 'error' ? 'alert' : 'status'}><Icon size={18}/>{children}</div>;
}

function Empty({ icon: Icon = ListChecks, title, children }) {
  return <div className="empty"><span className="empty-icon"><Icon size={23}/></span><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

function useData(role, config) {
  const [token, setToken] = useState(() => sessionStorage.getItem('care-session-' + role) ?? '');
  const [requests, setRequests] = useState(null);
  const [care, setCare] = useState(null);
  const [online, setOnline] = useState(false);
  const [authError, setAuthError] = useState('');
  const login = useCallback(async code => {
    try {
      const data = await api('/session', { method: 'POST', body: { role, code } });
      sessionStorage.setItem('care-session-' + role, data.token);
      setToken(data.token);
      setAuthError('');
    } catch (error) {
      setAuthError(error.message);
    }
  }, [role]);

  useEffect(() => {
    if (config?.demo && !token) login();
  }, [config, token, login]);

  const refresh = useCallback(async (includeCare = false, signal) => {
    if (!token) return;
    try {
      const data = await api('/requests', { token, signal });
      if (signal?.aborted) return;
      setRequests(data);
      setOnline(true);
      if (includeCare) {
        const careData = await api('/care', { token, signal });
        if (!signal?.aborted) setCare(careData);
      }
    } catch (error) {
      if (signal?.aborted) return;
      setOnline(false);
      if (error.status === 401) {
        sessionStorage.removeItem('care-session-' + role);
        setToken('');
      }
    }
  }, [token, role]);

  useEffect(() => {
    if (!token) return;
    let timer;
    let stopped = false;
    const controller = new AbortController();
    let cycle = 0;
    const update = async () => {
      await refresh(cycle++ % 5 === 0, controller.signal);
      if (!stopped) timer = window.setTimeout(update, 1800);
    };
    const foreground = () => {
      if (document.visibilityState === 'visible') refresh(true);
    };
    update();
    window.addEventListener('online', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      stopped = true;
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener('online', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [token, refresh]);

  const change = useCallback(async (path, method, body, raw) => {
    const result = await api(path, { token, method, body, raw, timeout: raw ? 60000 : 12000 });
    await refresh(!path.startsWith('/requests'));
    return result;
  }, [token, refresh]);
  return { token, requests, care, online, authError, login, refresh, change };
}

function Header({ role, page, setPage, online }) {
  return <header className="topbar">
    <div className="topbar-inner">
      <Brand showSubtitle/>
      <nav className="roles" aria-label="역할 선택">
        {Object.entries(roleNames).map(([key, name]) => {
          const Icon = roleIcons[key];
          return <a key={key} className={role === key ? 'active' : ''} aria-current={role === key ? 'page' : undefined} href={'/' + key}>
            <Icon size={16}/><span>{name}</span>
          </a>;
        })}
      </nav>
      <div className="top-right">
        <a className="icon-button" href="/?view=phones" aria-label="세 화면 모아보기" title="세 화면 모아보기"><LayoutList size={18}/></a>
        <span className="sync">
          <span className={'sync-dot ' + (online ? 'online' : '')}/><span>{online ? '자동 동기화' : '연결 확인 중'}</span>
        </span>
        <button className="icon-button phone-link" onClick={() => setPage(page === 'phone' ? 'overview' : 'phone')}
          aria-expanded={page === 'phone'} aria-label="휴대폰 연결 주소" title="휴대폰 연결 주소"><Smartphone size={19}/></button>
      </div>
    </div>
  </header>;
}

function PageTitle({ icon: Icon, title, children }) {
  return <div className="page-title">
    <div className="title-copy">
      <div className="context"><Icon size={15}/>{children[0]}</div>
      <h1>{title}</h1>
      <p>{children[1]}</p>
    </div>
    <div className="date-chip"><CalendarDays size={16}/>{dateLabel()}</div>
  </div>;
}

const roleTabs = {
  manager: [['overview', '도움 요청', Bell], ['calls', '케어콜', PhoneCall], ['services', '서비스 예약', ClipboardList]],
  guardian: [['overview', '돌봄 현황', HeartPulse], ['services', '서비스 예약', ClipboardList], ['memories', '가족 기록', HeartHandshake]],
  senior: [['overview', '내 돌봄', Home], ['condition', '컨디션 체크', ClipboardList], ['services', '서비스 예약', CalendarDays], ['memories', '가족 기록', HeartHandshake]],
};

function PageTabs({ role, page, setPage }) {
  return <nav className="page-tabs" aria-label="돌봄 메뉴">
    {roleTabs[role].map(([key, label, Icon]) => <button className={page === key ? 'active' : ''} key={key}
      onClick={() => setPage(key)} aria-current={page === key ? 'page' : undefined}><Icon size={16}/>{label}</button>)}
  </nav>;
}

function Stat({ status, count, onClick, active }) {
  const mapping = {
    pending: [Bell, '케어매니저의 접수를 기다려요'],
    accepted: [Activity, '케어매니저가 확인하고 있어요'],
    completed: [CheckCircle2, '조치 기록을 확인할 수 있어요'],
  };
  const [Icon, hint] = mapping[status];
  return <button className={'stat-card ' + status + (active ? ' selected' : '')} onClick={onClick} aria-pressed={active}>
    <span className="stat-content"><strong>{statuses[status].label}</strong>
      <span className="stat-number">{count}<small>건</small></span><span className="stat-hint">{hint}</span>
    </span>
    <span className="stat-icon"><Icon size={23} strokeWidth={1.85}/></span>
  </button>;
}

function Timeline({ request }) {
  const steps = Object.entries(statuses);
  if (request.events.some(item => item.status === 'followup')) {
    steps.splice(2, 0, ['followup', { verb: '현장 확인 요청 기록' }]);
  }
  return <ol className="timeline">
    {steps.map(([key, step]) => {
      const event = request.events.find(item => item.status === key);
      return <li className={event ? 'is-done' : ''} key={key}>
        <span className="timeline-dot">{event && <Check size={10} strokeWidth={3}/>}</span>
        <span>{step.verb}</span><time dateTime={event?.time}>{event ? localTime(event.time) : '대기'}</time>
      </li>;
    })}
  </ol>;
}

function RequestDetails({ request, role, change, onUpdate }) {
  const [note, setNote] = useState(request?.note || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!request) return <section className="panel details"><div className="panel-heading"><h2>요청 상세</h2></div>
    <Empty icon={ClipboardList} title="요청을 선택해 주세요">접수 정보와 처리 이력을 볼 수 있어요.</Empty></section>;
  const next = request.status === 'pending' ? 'accepted' : 'completed';
  async function update(followup = false) {
    setBusy(true);
    setError('');
    try {
      const path = '/requests/' + request.id;
      const updated = followup
        ? await change(path + '/followup', 'POST')
        : await change(path, 'PATCH', { status: next, note });
      onUpdate?.(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel details" aria-label="요청 상세">
    <div className="panel-heading"><h2>요청 상세</h2><Badge status={request.status}/></div>
    <div className="detail-body">
      <div className="detail-profile">
        <Avatar name={request.name} color={request.avatar} large/>
        <div><strong>{request.name} 어르신</strong><p>{request.source} · {localTime(request.created_at, true)}</p></div>
      </div>
      <div className="detail-message">{request.message}</div>
      {request.latitude != null && <a className="location" href={'https://www.openstreetmap.org/?mlat=' + request.latitude + '&mlon=' + request.longitude + '#map=17/' + request.latitude + '/' + request.longitude} target="_blank" rel="noreferrer"><MapPin size={15}/>요청 위치 보기 <ArrowUpRight size={14}/></a>}
      <div className="timeline-title">처리 이력</div>
      <Timeline request={request}/>
      {role === 'manager' && request.status === 'accepted' && <label className="note-label">조치 기록
        <textarea value={note} onChange={event => setNote(event.target.value)} maxLength={500} placeholder="보호자에게 공유할 조치 내용을 남겨 주세요."/></label>}
      {request.note && (role !== 'manager' || request.status === 'completed') && <p className="detail-message"><strong>조치 기록</strong><br/>{request.note}</p>}
      {error && <Banner tone="error">{error}</Banner>}
      {role === 'manager' && request.status === 'accepted' && !request.followup_at && <button
        className="button pale wide followup-button" disabled={busy} onClick={() => update(true)}>현장 확인 요청 기록 <MapPin size={16}/></button>}
      {role === 'manager' && request.status !== 'completed' && <button className="button primary wide" disabled={busy} onClick={() => update()}>
        {busy ? '저장 중…' : next === 'accepted' ? '요청 접수' : '처리 완료'}{!busy && (next === 'accepted' ? <ArrowRight size={17}/> : <Check size={17}/>)}
      </button>}
    </div>
  </section>;
}

function Manager({ data }) {
  const { requests, change, online, refresh } = data;
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const list = requests ?? [];
  const filtered = list.filter(item => (filter === 'all' || item.status === filter) &&
    (item.name + item.source + item.message).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const current = filtered.find(item => item.id === selected) ?? filtered[0];
  const count = key => list.filter(item => item.status === key).length;
  return <>
    <div className="stats">
      {Object.keys(statuses).map(key => <Stat key={key} status={key} count={count(key)} active={filter === key}
        onClick={() => setFilter(filter === key ? 'all' : key)}/>)}
    </div>
    <div className="dashboard-grid">
      <section className="panel requests">
        <div className="panel-heading list-heading"><div><h2>요청 목록 <span className="count">{filtered.length}</span></h2>
          <p>최근 도착한 도움 요청을 확인할 수 있어요.</p></div>
          <button className="icon-button" onClick={() => refresh(true)} title="새로고침" aria-label="요청 목록 새로고침"><RefreshCw size={17}/></button>
        </div>
        <div className="list-controls">
          <div className="filters" aria-label="요청 상태 필터">
            {[['all', '전체'], ...Object.entries(statuses).map(([key, value]) => [key, value.label])].map(([key, label]) =>
              <button key={key} className={filter === key ? 'active' : ''} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
          </div>
          <label className="search"><Search size={16}/><input placeholder="어르신 검색" aria-label="어르신 검색" value={search} onChange={event => setSearch(event.target.value)}/></label>
        </div>
        {!requests && <Empty icon={RefreshCw} title={online ? '요청을 불러오는 중이에요' : '서버 연결을 확인하고 있어요'}/>}
        {requests && !filtered.length && <Empty title="해당하는 요청이 없어요">검색어 또는 접수 상태를 바꿔 보세요.</Empty>}
        {filtered.length > 0 && <div className="table-wrap"><table>
          <thead><tr><th>어르신</th><th>요청 유형</th><th>요청 시각</th><th>상태</th><th><span className="sr-only">상세 보기</span></th></tr></thead>
          <tbody>{filtered.map(item => <tr key={item.id} className={item.id === current?.id ? 'current' : ''} onClick={() => setSelected(item.id)}>
            <td><button className="person" aria-label={item.name + ' 요청 상세'} aria-pressed={item.id === current?.id} onClick={() => setSelected(item.id)}>
              <Avatar name={item.name} color={item.avatar}/><span>{item.name}{item.sample === 1 && <small>예시</small>}</span></button></td>
            <td><span className={'table-type ' + item.kind}>{item.kind === 'help' ? <Bell size={15}/> : <PhoneCall size={15}/>}
              {item.kind === 'help' ? '도움 요청' : '안부 확인'}</span></td>
            <td>{localTime(item.created_at)}</td><td><Badge status={item.status}/></td><td><ChevronRight size={15}/></td>
          </tr>)}</tbody>
        </table></div>}
        <div className="list-footer"><span>총 {filtered.length}건</span><span><span className={'sync-dot ' + (online ? 'online' : '')}/>{online ? '자동으로 업데이트됩니다' : '연결을 확인하고 있어요'}</span></div>
      </section>
      <RequestDetails key={current?.id + current?.status} request={current} role="manager" change={change}
        onUpdate={updated => setSelected(updated.id)}/>
    </div>
  </>;
}

function Guardian({ data }) {
  const [selected, setSelected] = useState('');
  const { requests, care } = data;
  const current = requests?.find(item => item.id === selected) ?? requests?.[0];
  return <>
    <div className="guardian-hero">
      <Avatar name="김정희" large/><div><h2>김정희 어르신</h2><p>연결된 가족의 도움 요청과 돌봄 기록을 확인할 수 있어요.</p></div>
      {current && <Badge status={current.status}/>}
    </div>
    <div className="dashboard-grid">
      <section className="panel">
        <div className="panel-heading list-heading"><div><h2>도움 요청 기록</h2><p>요청별로 케어매니저의 처리 상황을 확인하세요.</p></div><Bell size={20}/></div>
        {!requests?.length && <Empty title={requests ? '아직 도움 요청이 없어요' : '도움 요청을 불러오는 중이에요'}/>}
        <div className="guardian-list">{requests?.map(item => <button className={item.id === current?.id ? 'active' : ''} onClick={() => setSelected(item.id)} key={item.id}>
          <span className="guardian-request-icon"><Bell size={18}/></span><span><strong>{item.kind === 'help' ? '도움 요청' : '안부 확인'} {item.sample === 1 && <small>예시</small>}</strong><time dateTime={item.created_at}>{localTime(item.created_at, true)} · {item.source}</time></span><Badge status={item.status}/><ChevronRight size={16}/>
        </button>)}</div>
      </section>
      <RequestDetails key={current?.id + current?.status} request={current} role="guardian"/>
    </div>
    <WeeklyReport care={care}/>
  </>;
}

function HelpPanel({ data, mobile, headingLevel: Heading = 'h1' }) {
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(null);
  const [key, setKey] = useState(() => sessionStorage.getItem('care-help-retry') || '');
  const latest = data.requests?.find(item => item.sample === 0 && item.kind === 'help');
  const request = latest && (!sent || latest.created_at >= sent.created_at) ? latest : sent;
  const active = request && request.status !== 'completed';
  async function send() {
    if (busy || active) return;
    setBusy(true);
    setError('');
    const id = key || idempotencyKey();
    setKey(id);
    sessionStorage.setItem('care-help-retry', id);
    try {
      const coordinates = share ? await optionalLocation() : null;
      const message = await data.change('/requests', 'POST', { id, source: mobile ? '스마트폰' : 'PC', location: coordinates });
      setSent(message);
      setKey('');
      sessionStorage.removeItem('care-help-retry');
    } catch (err) {
      setError(err.status ? err.message : '전송 여부를 확인하지 못했어요. 연결을 확인한 뒤 다시 눌러주세요.');
    } finally {
      setBusy(false);
    }
  }
  return <section className={'help-panel ' + (mobile ? 'mobile-help' : '')}>
    {request ? <div className={'help-progress ' + (active ? 'active' : '')} aria-live="polite">
      <span className="help-progress-icon">{request.status === 'completed' ? <CheckCircle2 size={25}/> : <Clock3 size={25}/>}</span>
      <div><strong>{request.status === 'pending' ? '요청을 보냈어요' : statuses[request.status].label}</strong>
        <p>{request.status === 'pending' ? '케어매니저의 접수를 기다리고 있어요.' : request.status === 'accepted'
          ? '케어매니저가 요청을 확인했어요.' : request.note || '케어매니저가 요청을 처리했어요.'}</p></div>
    </div> : <div className="help-intro"><span className="help-icon"><HeartHandshake size={34}/></span>
      {mobile && <><Heading>도움이 필요하세요?</Heading><p>아래 버튼을 누르면<br/>케어매니저에게 요청을 보내요.</p></>}</div>}
    {!active && <>
      {share && !window.isSecureContext && <Banner icon={MapPin}>현재 연결에서는 위치 공유가 어려워요. 도움 요청은 보낼 수 있어요.</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
      <button className="button help-button" disabled={busy || !data.token} onClick={send}>
        <Bell size={24}/>{busy ? '요청을 보내는 중…' : error ? '다시 요청하기' : '도움 요청하기'}
      </button>
      {window.isSecureContext && <label className="location-opt"><input type="checkbox" checked={share}
        onChange={event => setShare(event.target.checked)}/><MapPin size={17}/>현재 위치도 함께 보내기</label>}
    </>}
    {active && <Timeline request={request}/>}
  </section>;
}

function Senior({ data, setPage }) {
  return <div className="dashboard-grid senior-grid">
    <section className="panel senior-help">
      <div className="panel-heading list-heading"><div><h2>도움 요청</h2><p>버튼을 누르면 케어매니저에게 알려드려요.</p></div><HeartHandshake size={23}/></div>
      <HelpPanel data={data}/>
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>오늘의 컨디션</h2><Activity size={21}/></div>
      <div className="senior-condition">
        {data.care?.latest ? <><strong className="condition-value">{data.care.latest.score}<small> / 100점</small></strong><p>{data.care.latest.day} 기록</p></> :
          <p>10개의 질문에 답하고 오늘의 컨디션을 확인해 보세요.</p>}
        <button className="button primary wide" onClick={() => setPage('condition')}>컨디션 체크 시작 <ArrowRight size={16}/></button>
      </div>
    </section>
  </div>;
}

function Mobile({ data }) {
  return <div className="mobile-shell">
    <header className="mobile-header"><Brand/><span className={'mobile-status ' + (data.online ? 'up' : '')}><span className={'sync-dot ' + (data.online ? 'online' : '')}/>{data.online ? '연결됨' : '연결 확인 중'}</span></header>
    <main className="mobile-main"><HelpPanel data={data} mobile/>
      <a className="mobile-emergency" href="tel:119"><span className="emergency-icon"><PhoneCall size={20}/></span><span><strong>119 전화 걸기</strong><small>위급한 상황에서 이용하세요</small></span><ArrowUpRight size={18}/></a>
    </main>
  </div>;
}

function Login({ role, data, embedded = false }) {
  const [code, setCode] = useState('');
  const Container = embedded ? 'div' : 'main';
  return <Container className={embedded ? 'phone-login' : 'login panel'}>
    {embedded ? <h3>{roleNames[role]} 접속</h3> : <><Brand/><h1>{roleNames[role]} 화면</h1></>}
    <form onSubmit={event => { event.preventDefault(); data.login(code); }}>
      <label>접속 코드 <input type="password" value={code} autoComplete="current-password" required onChange={event => setCode(event.target.value)}/></label>
      {data.authError && <Banner tone="error">{data.authError}</Banner>}
      <button className="button primary wide">들어가기 <ArrowRight size={17}/></button>
    </form>
  </Container>;
}

function useConfig() {
  const [config, setConfig] = useState(null);
  const [configError, setConfigError] = useState(false);
  const configure = useCallback(() => {
    setConfigError(false);
    api('/config').then(setConfig).catch(() => setConfigError(true));
  }, []);
  useEffect(configure, [configure]);
  useEffect(() => {
    if (window.isSecureContext && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);
  return { config, configError, configure };
}

function PhoneFrame({ role, title, href, data, config, children }) {
  const Icon = roleIcons[role];
  return <section className={'phone-column phone-' + role} aria-labelledby={'device-' + role}>
    <div className="device-label">
      <span className="device-role-icon"><Icon size={17}/></span>
      <h2 id={'device-' + role}>{roleNames[role]}</h2>
      <a href={href} className="device-open" aria-label={roleNames[role] + ' 개별 화면 열기'} title="개별 화면 열기"><ArrowUpRight size={16}/></a>
    </div>
    <div className="device">
      <div className="device-screen">
        <div className="device-earpiece" aria-hidden="true"/>
        <div className="device-appbar">
          <strong>{title}</strong>
          <span className={'device-connection ' + (data.online ? 'connected' : '')} title={data.online ? '서버 연결됨' : '연결 확인 중'} aria-label={data.online ? '서버 연결됨' : '연결 확인 중'}/>
        </div>
        <div className="device-content">
          {config && !config.demo && !data.token ? <Login role={role} data={data} embedded/> : children}
        </div>
        <div className="device-home" aria-hidden="true"><span/></div>
      </div>
    </div>
  </section>;
}

function ManagerPhone({ data }) {
  const request = data.requests?.[0];
  const pending = data.requests?.filter(item => item.status === 'pending').length ?? 0;
  return <>
    <div className="device-summary">
      <span className="device-summary-icon"><Bell size={19}/></span>
      <div><strong>접수 대기 {pending}건</strong><span>새로 들어온 요청부터 볼 수 있어요.</span></div>
    </div>
    {request && <p className="device-section-label">최근 요청 {request.sample === 1 && <span>예시</span>}</p>}
    <RequestDetails key={request?.id + request?.status} request={request} role="manager" change={data.change}/>
  </>;
}

function GuardianPhone({ data }) {
  const request = data.requests?.[0];
  const name = data.care?.profile?.name || request?.name;
  return <>
    {name && <div className="device-family">
      <Avatar name={name} color={request?.avatar} large/>
      <div><strong>{name} 어르신</strong><span>연결된 가족</span></div>
    </div>}
    <section className="panel device-tracking">
      <div className="device-tracking-title"><h3>도움 요청 상태</h3>{request && <Badge status={request.status}/>}</div>
      {request ? <>
        <p className="device-request-time">{localTime(request.created_at, true)} · {request.source}{request.sample === 1 && ' · 예시'}</p>
        <Timeline request={request}/>
        {request.note && <div className="device-note"><strong>케어매니저 조치 기록</strong><p>{request.note}</p></div>}
      </> : <Empty title={data.requests ? '아직 도움 요청이 없어요' : '도움 요청을 불러오는 중이에요'}/>}
    </section>
  </>;
}

function PhonesPreview() {
  const { config, configError, configure } = useConfig();
  const senior = useData('senior', config);
  const manager = useData('manager', config);
  const guardian = useData('guardian', config);
  const connected = [senior, manager, guardian].filter(data => data.online).length;
  const linked = (data, otherRoles) => ({ ...data, change: async (...args) => {
    const result = await data.change(...args);
    void Promise.all(otherRoles.map(role => role.refresh()));
    return result;
  } });
  return <div className="phones-page">
    <header className="phones-topbar"><div className="phones-topbar-inner">
      <Brand showSubtitle/>
      <span className="phones-connection"><span className={'sync-dot ' + (connected === 3 ? 'online' : '')}/>
        {connected === 3 ? '세 화면 연결됨' : connected > 0 ? connected + '개 화면 연결됨' : '화면 연결 중'}</span>
    </div></header>
    <main className="phones-workspace">
      <div className="phones-intro">
        <h1>돌봄 현황 모아보기</h1>
        <p>어르신의 도움 요청부터 케어매니저 접수와 보호자 확인까지 한 화면에서 볼 수 있어요.</p>
      </div>
      {configError && <Banner tone="error">서버에 연결하지 못했어요. <button className="text-button" onClick={configure}>다시 확인</button></Banner>}
      <div className="phone-rail">
        <PhoneFrame role="senior" title="도움 요청" href="/mobile" data={senior} config={config}>
          <HelpPanel data={linked(senior, [manager, guardian])} mobile headingLevel="h3"/>
        </PhoneFrame>
        <PhoneFrame role="manager" title="요청 관리" href="/manager" data={manager} config={config}>
          <ManagerPhone data={linked(manager, [senior, guardian])}/>
        </PhoneFrame>
        <PhoneFrame role="guardian" title="가족 돌봄" href="/guardian" data={guardian} config={config}>
          <GuardianPhone data={guardian}/>
        </PhoneFrame>
      </div>
    </main>
  </div>;
}

function App({ role, mobile }) {
  const [page, setPage] = useState('overview');
  const { config, configError, configure } = useConfig();
  const data = useData(role, config);

  if (config && !config.demo && !data.token) return <Login role={role} data={data}/>;
  if (mobile) return <>{configError && <div className="mobile-retry"><Banner tone="error">서버에 연결하지 못했어요.</Banner><button className="button pale" onClick={configure}>연결 다시 확인</button></div>}<Mobile data={data}/></>;
  const [title, lead, Icon] = {
    manager: ['도움 요청 관리', '어르신의 도움 요청을 확인하고 조치 내용을 기록하세요.', Bell],
    guardian: ['가족 돌봄 현황', '어르신의 최근 도움 요청과 컨디션 변화를 확인하세요.', HeartHandshake],
    senior: ['내 돌봄', '오늘의 컨디션을 살피고 필요할 때 도움을 요청하세요.', UserRound],
  }[role];
  return <>
    <Header role={role} page={page} setPage={setPage} online={data.online}/>
    <main className="workspace">
      <PageTitle title={title} icon={Icon}>{roleNames[role] + ' 화면'}{lead}</PageTitle>
      <PageTabs role={role} page={page} setPage={setPage}/>
      {configError && <Banner tone="error">서버에 연결하지 못했어요. <button className="text-button" onClick={configure}>다시 확인</button></Banner>}
      {!data.online && data.requests && <Banner>연결이 끊겼어요. 마지막으로 확인한 상태를 표시하고 있습니다.</Banner>}
      {page === 'overview' && (role === 'manager' ? <Manager data={data}/> : role === 'guardian' ? <Guardian data={data}/> : <Senior data={data} setPage={setPage}/>)}
      {page === 'phone' && <section className="panel connection-panel"><div className="panel-heading"><h2>휴대폰으로 연결</h2><Smartphone size={20}/></div><div className="section-body">
        <p>PC와 같은 Wi-Fi에 연결한 뒤 휴대폰 브라우저에서 아래 주소를 열어 주세요.</p>
        <a className="button primary" href={config?.mobile || '/mobile'} target="_blank" rel="noreferrer">{config?.mobile || '도움 요청 화면 열기'}<ArrowUpRight size={16}/></a>
      </div></section>}
      {page !== 'overview' && page !== 'phone' && <CareSections page={page} role={role} data={data} demo={config?.demo} setPage={setPage}/>}
      <footer className="footer"><span><ShieldCheck size={15}/>동행AI 돌봄 서비스</span>{config?.demo && <span>시연 환경 · 예시 데이터 사용</span>}</footer>
    </main>
  </>;
}

function CareLanding({ mobile }) {
  const { config, configError } = useConfig();
  if (config?.demoOnly) return <CareDemo brand={<Brand/>} phone={mobile}/>;
  if (config || configError) return mobile ? <App role="senior" mobile/> : <PhonesPreview/>;
  return <main className="workspace" role="status">돌봄 화면에 연결하고 있어요.</main>;
}

const path = window.location.pathname.split('/')[1];
const search = new URLSearchParams(window.location.search);
const view = search.get('view');
const deployedView = document.querySelector('meta[name="care-demo-view"]')?.content;
const mobile = path === 'mobile' || (!path && window.matchMedia('(max-width: 580px)').matches);
const role = mobile ? 'senior' : Object.hasOwn(roleNames, path) ? path : 'manager';
const root = createRoot(document.getElementById('root'));

if (deployedView === 'desktop' || deployedView === 'senior') {
  root.render(<CareDemo brand={<Brand/>} phone={deployedView === 'senior'}/>);
} else if (!path && view === 'demo') {
  root.render(<CareDemo brand={<Brand/>} phone={search.get('device') === 'senior'}/>);
} else if (!path && view === 'phones') {
  root.render(<PhonesPreview/>);
} else if (!path) {
  root.render(<CareLanding mobile={mobile}/>);
} else {
  root.render(<App role={role} mobile={mobile}/>);
}
