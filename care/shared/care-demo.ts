import fixtures from './care-demo.json';

export const questions = fixtures.questions;
export const scenarios = fixtures.scenarios;
export type DemoScenario = keyof typeof scenarios;
export type SeniorId = string;
export type Member = {
  name: string; gender: string; residence: string; conditions: string; medication: boolean; scheduledTime: string;
};
export type DailyRecord = {
  date: string; source: string | null; locations: string[]; pain: number | null; emotional: (Grade | null)[];
};
export type Service = {
  서비스ID: string; 서비스명: string; 항목: string; 이유: string; 연결방식: string;
  신청방법: string; 문의처: string; 링크: string; 자격확인: boolean;
};
export type ChartData = {
  member: Member | null; days: DailyRecord[];
  assessments: Record<string, {activity: number | null}>;
};
export type CallResult = {voiceResult?: VoiceResult; services?: Service[] | null};
export type SeniorProfile = { name: string; age?: number; gender: string; scheduledTime?: string; previousScores: number[] };
export const defaultSeniorId: SeniorId = 'kim-youngsoon';
export const seniors = fixtures.seniors as Record<SeniorId, SeniorProfile>;

export const levels = { normal: '정상', attention: '관심', warning: '주의', urgent: '긴급' } as const;
export const sosSources = { senior: '어르신', manager: '케어매니저', family: '보호자·가족' } as const;
type SosSource = keyof typeof sosSources;

export type CareAction = '전화 확인' | '방문 일정 앞당김' | '복지서비스 안내' | '다음 통화에서 재확인';
type ActionRecord = { kind: CareAction; note: string; time: string };

export type Grade = keyof typeof levels;
export type Signals = {
  checks: string[];
  contact?: 'yes' | 'no' | 'unknown';
  emotional: (Grade | null)[];
  pain: number | null;
  painAnswered?: boolean;
  locations: string[];
};
export type Ratios = Record<'happy' | 'calm' | 'sad' | 'angry', number>;
export type VoiceResult = {score: number; level: Grade; label: '우울함' | null; reason: string};
export type SeedRecord = {time: string; grade: Grade} & ({safety: true} | {
  safety?: false; emotional: Grade[]; pain: number; voice: Omit<VoiceResult, 'reason'>; yesterday: number;
  average: number; activity: number; drop: number;
});
export type RosterRow = {
  activityHistory: (number | null)[]; hasToday: boolean;
  seniorId: SeniorId; eventId: string | null; grade?: Grade; sample?: SeedRecord;
  preview?: {time: string; answerCount: number};
};
export type RankChange = {seniorId: SeniorId; before: number; after: number; time: string; preview: boolean};

export type CareEvent = {
  id: string;
  seniorId: SeniorId;
  time: string;
  acknowledged: boolean;
  checks?: string[];
  contact?: Signals['contact'];
  alarmId?: string;
  painAlert?: number;
  acknowledgedAt?: string;
  action: ActionRecord | null;
} & ({ kind: 'call'; scenario?: DemoScenario; grade?: Grade; answerCount: number; voiceOnly?: boolean } | { kind: 'sos'; source?: SosSource; manualSource?: 'senior' | 'family'; manualAt?: string; priority?: boolean; priorityAt?: string });

export type DemoSnapshot = {
  bookKey?: string | null;
  version: number;
  generation: number;
  events: CareEvent[];
  roster?: RosterRow[];
  rankChange?: RankChange;
  seniorId?: SeniorId;
  phoneKeys?: Record<SeniorId, string>;
  displayName?: string;
  members?: Record<string, Pick<Member, 'name'|'gender'|'scheduledTime'>>;
};
export type DemoCommand =
  | { type: 'call'; id: string; answerCount: number; completed: boolean; voiceOnly?: boolean; preview?: boolean; signals?: Signals; ratios?: Ratios }
  | { type: 'sample-call'; scenario: DemoScenario }
  | { type: 'sos'; source?: Exclude<SosSource, 'senior'> }
  | { type: 'reset' }
  | { type: 'acknowledge'; id: string }
  | { type: 'record'; id: string; record: Omit<ActionRecord, 'time'> };

export function eventStatus(event: CareEvent) {
  if (eventLevel(event) === 'normal') return '기록됨';
  if (event.action) return '조치 기록 완료';
  if (event.acknowledged) return '확인 중';
  return '확인 대기';
}

export function callAnswers(event: Extract<CareEvent, { kind: 'call' }>) {
  if (event.voiceOnly) return [];
  return scenarios[event.scenario ?? 'warning'].answers.slice(0, event.answerCount);
}

export function eventLevel(event: CareEvent): keyof typeof levels {
  if (event.kind === 'sos') return 'urgent';
  if (event.grade) return event.grade;
  const answers = callAnswers(event);
  if (answers.some(answer => answer.level === 'warning')) return 'warning';
  return answers.some(answer => answer.level === 'attention') ? 'attention' : 'normal';
}

export function callScore(event: Extract<CareEvent, { kind: 'call' }>) {
  return Math.min(...callAnswers(event).map(answer => answer.score));
}

export function availableActions(event: CareEvent): readonly CareAction[] {
  return fixtures.actions[eventLevel(event)] as CareAction[];
}
