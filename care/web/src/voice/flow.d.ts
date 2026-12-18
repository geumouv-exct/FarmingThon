import type { EmotionScores } from '../care-demo-connection';

export class TurnDetector {
  constructor(rate: number);
  push(samples: Float32Array): 'waiting' | 'empty' | 'done' | 'speaking';
}
export function replyWav(detector: TurnDetector, chunks: Float32Array[], tail?: Float32Array): Blob;
export const emotions: readonly [keyof EmotionScores, string, string][];
export function aggregate(turns: { emotion_percentages: EmotionScores }[]): {count: number; values: number[]} | null;

export function needsContactQuestion(pain: number | null): boolean;
