// Track elapsed audio, not wall-clock timers, so a busy UI cannot clip a reply.
export class TurnDetector {
  constructor(rate) {
    this.rate = rate;
    this.total = 0;
    this.start = null;
    this.last = 0;
    this.above = 0;
    this.noise = 0.0008;
  }

  push(samples) {
    let power = 0;
    for (const value of samples) power += value * value;
    const rms = Math.sqrt(power / samples.length);
    this.total += samples.length;
    const t = this.total / this.rate;
    const chunk = samples.length / this.rate;
    const voiced = rms > Math.max(0.003, 3.2 * this.noise);
    if (this.start === null) {
      if (t <= 0.14) {
        this.noise = Math.min(0.003, this.noise * .7 + rms * .3);
      } else if (!voiced) {
        this.noise = Math.min(0.003, this.noise * .95 + rms * .05);
      }
      this.above = voiced ? this.above + chunk : 0;
      if (this.above >= 0.095) this.start = Math.max(0, t - this.above - .35);
      if (this.start === null) return t >= 10 ? 'empty' : 'waiting';
    }
    if (voiced) this.last = t;
    if (t - this.start >= 29.9 || (t - this.last >= 1.8 && t - this.start >= 2.1)) return 'done';
    return 'speaking';
  }
}

export function replyWav(detector, chunks, tail) {
  const { rate, total, start, last } = detector;
  const from = Math.floor(start * rate);
  // Use silence for the model's two-second minimum, without waiting to record it.
  const minEnd = from + 2 * rate;
  const samples = new Float32Array(Math.max(minEnd, total + (tail?.length ?? 0)));
  let offset = 0;
  for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length; }
  if (tail) samples.set(tail, offset);
  const end = tail ? samples.length : Math.max(minEnd, Math.floor((last + .45) * rate));
  return wav(samples.subarray(from, Math.min(end, from + 30 * rate)), rate);
}

export function wav(samples, rate) {
  const buffer = new ArrayBuffer(44 + 2 * samples.length);
  const view = new DataView(buffer);
  const text = (i, str) => [...str].forEach((c, j) => view.setUint8(i+j, c.charCodeAt(0)));
  const u32 = (i, n) => view.setUint32(i, n, true);
  const u16 = (i, n) => view.setUint16(i, n, true);
  text(0,'RIFF'); u32(4,buffer.byteLength - 8); text(8,'WAVEfmt '); u32(16,16);
  u16(20,1); u16(22,1); u32(24,rate); u32(28,rate*2); u16(32,2); u16(34,16);
  text(36,'data'); u32(40,samples.length*2);
  samples.forEach((v, i) => view.setInt16(44+i*2, Math.round(Math.max(-1,Math.min(v,1))*32767), true));
  return new Blob([buffer], {type:'audio/wav'});
}

export const emotions = [
  ['happy','기쁨','#eba63a'], ['calm','평온','#169587'],
  ['sad','슬픔','#658cd2'], ['angry','분노','#df7665'],
];

export function aggregate(turns) {
  const valid = turns.map(t => t.emotion_percentages)
    .filter(p => p && emotions.every(([key]) => Number.isFinite(p[key])));
  if (!valid.length) return null;
  const means = emotions.map(([key]) => valid.reduce((sum,p) => sum+p[key],0)/valid.length);
  // Use largest remainders so the displayed percentages sum to exactly 100.00.
  const total = means.reduce((a,b) => a+b);
  if (!total) return null;
  const raw = means.map(v => v*10000/total);
  const units = raw.map(Math.floor);
  const order = raw.map((v,i) => i).sort((a,b) => (raw[b]-units[b])-(raw[a]-units[a]));
  const remainder = 10000 - units.reduce((a,b) => a+b);
  for (let n=0;n<remainder;n++) units[order[n]]++;
  return {count:valid.length, values:units.map(v => v/100)};
}

// One entry per completed question. Keep missing answers in place for review only.
export async function summarizeAnswers(pending) {
  const review = await Promise.all(pending.map(async ({step, reply}) => ({step, reply: await reply})));
  const valid = review.flatMap(({reply}) =>
    reply?.emotion_percentages && reply.emotion_probabilities ? [reply] : []);
  // Average unrounded model outputs for grading, never the displayed percentages.
  const ratios = valid.length ? Object.fromEntries(emotions.map(([key]) => [
    key, valid.reduce((sum, row) => sum + row.emotion_probabilities[key], 0) / valid.length,
  ])) : undefined;
  const count = pending.filter(item => item.reply != null).length;
  return {review, count, ratios, stats: aggregate(valid)};
}

export function needsContactQuestion(pain) {
  return Number.isInteger(pain) && pain >= 4 && pain <= 8;
}
