import type { EmotionScores, VoiceReply } from '../care-demo-connection';
import type { Ratios } from '../../../shared/care-demo';

export class TurnDetector {
  constructor(rate: number);
  push(samples: Float32Array): 'waiting' | 'empty' | 'done' | 'speaking';
}
export function replyWav(detector: TurnDetector, chunks: Float32Array[], tail?: Float32Array): Blob;
export const emotions: readonly [keyof EmotionScores, string, string][];
export function aggregate(turns: { emotion_percentages: EmotionScores }[]): {count: number; values: number[]} | null;

export function needsContactQuestion(pain: number | null): boolean;
export type PendingAnswer = {step: number; reply: Promise<VoiceReply | null> | null};
export function summarizeAnswers(pending: PendingAnswer[]): Promise<{
  review: {step: number; reply: VoiceReply | null}[];
  count: number;
  ratios?: Ratios;
  stats: ReturnType<typeof aggregate>;
}>;
