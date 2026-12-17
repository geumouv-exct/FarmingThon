import fixtures from './care-demo.json';

export const questions = fixtures.questions;
export const scenarios = fixtures.scenarios;
export type DemoScenario = keyof typeof scenarios;
export type SeniorId = keyof typeof fixtures.seniors;
type SeniorProfile = { name: string; age: number; gender: string; defaultScenario: DemoScenario; previousScores: number[] };
export const defaultSeniorId: SeniorId = 'kim-youngsoon';
export const seniors = fixtures.seniors as Record<SeniorId, SeniorProfile>;
export const seniorIds = Object.keys(seniors) as SeniorId[];
export const levels = { normal: '정상', attention: '관심', warning: '주의', urgent: '긴급' } as const;
export const sosSources = { senior: '어르신', manager: '케어매니저', family: '보호자·가족' } as const;
type SosSource = keyof typeof sosSources;

export type CareAction = '전화 확인' | '방문 일정 앞당김' | '복지서비스 안내' | '다음 통화에서 재확인';
type ActionRecord = { kind: CareAction; note: string; time: string };

export type CareEvent = {
  id: string;
  seniorId: SeniorId;
  time: string;
  acknowledged: boolean;
  acknowledgedAt?: string;
  action: ActionRecord | null;
} & ({ kind: 'call'; scenario?: DemoScenario; answerCount: number } | { kind: 'sos'; source?: SosSource });

export type DemoSnapshot = {
  version: number;
  generation: number;
  events: CareEvent[];
  seniorId?: SeniorId;
  phoneKeys?: Record<SeniorId, string>;
};
export type DemoCommand =
  | { type: 'call'; id: string; answerCount: number }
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
  return scenarios[event.scenario ?? 'warning'].answers.slice(0, event.answerCount);
}

export function eventLevel(event: CareEvent): keyof typeof levels {
  if (event.kind === 'sos') return 'urgent';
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
