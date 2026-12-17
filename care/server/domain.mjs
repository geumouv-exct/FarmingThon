export const people = {
  'kim': { name: '김정희', initials: '김', color: 'mint' },
  'lee': { name: '이영수', initials: '이', color: 'blue' },
  'park': { name: '박순자', initials: '박', color: 'rose' },
  'choi': { name: '최영자', initials: '최', color: 'yellow' },
};
export const senior = 'kim';
export const questions = [
  '오늘 몸에 통증이 어느 정도 있나요?',
  '평소보다 피로하거나 기운이 없나요?',
  '입맛이 없거나 식사를 거르셨나요?',
  '어젯밤 잠을 자기 어려웠나요?',
  '움직이거나 걷기 힘드셨나요?',
  '어지럽거나 몸의 균형을 잡기 어려웠나요?',
  '일상생활을 하는 데 불편함이 있었나요?',
  '오늘 기분이 가라앉았나요?',
  '외롭거나 마음이 답답했나요?',
  '밖에 나가거나 사람을 만나는 것이 부담스러웠나요?',
];
export const services = [
  { id: 'meal', title: '식사 배달', detail: '집에서 편하게 받아보는 따뜻한 한 끼', score: 'low' },
  { id: 'hospital', title: '병원 동행', detail: '이동부터 병원 방문까지 도움을 받아요', score: 'low' },
  { id: 'home', title: '방문요양', detail: '집에서 필요한 일상생활 도움을 받아요', score: 'low' },
  { id: 'outing', title: '동네 나들이', detail: '가벼운 산책과 가까운 곳으로 나들이를 가요', score: 'high' },
  { id: 'beauty', title: '방문 미용', detail: '집에서 편하게 미용 서비스를 받아요', score: 'high' },
];
export const now = () => new Date().toISOString();
export const seoulDate = (value = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(value);
export const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export async function seedDemo(db) {
  const date = new Date();
  const iso = minutes => new Date(date.getTime() - minutes * 60000).toISOString();
  const examples = [
    ['demo-1', 'lee', 'help', '스마트폰', '대화를 나누거나 생활에 도움이 필요하다고 요청했어요.', 'pending', iso(8), null, null, null],
    ['demo-2', 'park', 'checkin', '케어콜', '예정된 케어콜에 응답이 없어 안부 확인이 필요해요.', 'pending', iso(36), null, null, null],
    ['demo-3', 'choi', 'help', '스마트폰', '집에서 일상생활 도움을 요청했어요.', 'accepted', iso(72), iso(63), null, '전화로 상황을 확인하고 있습니다.'],
    ['demo-4', 'kim', 'help', '스마트폰', '어르신이 도움을 요청했어요.', 'completed', iso(110), iso(105), iso(92), '전화로 상황을 확인하고 가족에게 안내했어요.'],
    ['demo-5', 'choi', 'checkin', '케어콜', '케어콜 확인 요청이 도착했어요.', 'completed', iso(195), iso(186), iso(167), '전화로 안부를 확인했어요.'],
  ];
  for (const row of examples) {
    await db.query(`INSERT INTO help_requests (id, senior, kind, source, message, status, created_at,
      accepted_at, completed_at, note, sample) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT (id) DO NOTHING RETURNING id`, ...row);
  }
}

export function toRequest(row) {
  return {
    ...row,
    name: people[row.senior]?.name ?? '어르신',
    avatar: people[row.senior]?.color ?? 'mint',
    events: [
      { status: 'pending', time: row.created_at },
      row.accepted_at && { status: 'accepted', time: row.accepted_at },
      row.followup_at && { status: 'followup', time: row.followup_at },
      row.completed_at && { status: 'completed', time: row.completed_at },
    ].filter(Boolean),
  };
}

export async function addRecord(db, id, person, kind, payload, time = now()) {
  await db.query(`INSERT INTO records(id, senior, kind, created_at, payload) VALUES(?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING RETURNING id`, id, person, kind, time, JSON.stringify(payload));
}

export async function readRecords(db, kind, person = senior) {
  const rows = await db.query('SELECT * FROM records WHERE senior = ? AND kind = ? ORDER BY created_at DESC, id DESC LIMIT 100', person, kind);
  return rows.map(({ payload, ...row }) => ({ ...row, ...JSON.parse(payload) }));
}
