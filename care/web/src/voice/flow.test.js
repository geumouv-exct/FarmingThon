import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { needsContactQuestion, aggregate, summarizeAnswers, TurnDetector, wav, replyWav } from './flow.js';

test('question review retains missing answers, excludes failures and grades raw probabilities', async () => {
  const answer = sad => ({
    emotion_percentages: {happy: 50, sad: 50, angry: 0, calm: 0},
    emotion_probabilities: {happy: 1 - sad, sad, angry: 0, calm: 0},
    emotion_ko: '기쁨', depression_score: 50, prosody: {mean_f0_hz: 132.5},
  });
  const {review, stats, ratios, count} = await summarizeAnswers([
    {step: 0, reply: Promise.resolve(answer(.49996))},
    {step: 1, reply: null},
    {step: 2, reply: Promise.resolve({transcript: '약 먹었어요', emotion_percentages: null})},
    {step: 3, reply: Promise.resolve(answer(.49998))},
  ]);
  assert.deepEqual(review.map(item => item.step), [0, 1, 2, 3]);
  assert.equal(review[1].reply, null);
  assert.equal(review[2].reply.transcript, '약 먹었어요');
  assert.equal(review[3].reply.prosody.mean_f0_hz, 132.5);
  assert.equal(count, 3);
  assert.equal(stats.count, 2);
  assert.equal(ratios.sad, (.49996 + .49998) / 2);
  const failed = await summarizeAnswers([{step: 0, reply: Promise.resolve(null)}]);
  assert.equal(failed.stats, null);
  assert.equal(failed.ratios, undefined);
});

// Each simulated frame lasts 20 ms.
const loud = new Float32Array(320).fill(.08);
const quiet = new Float32Array(320);
function feed(detector, frame, count) {
  let status;
  for (let i=0; i<count; i++) {
    status = detector.push(frame);
    if (status === 'empty' || status === 'done') break;
  }
  return status;
}

test('silence and a single click do not create an answer', () => {
  const detector = new TurnDetector(16000);
  detector.push(loud);
  assert.equal(feed(detector, quiet, 499), 'empty');
});

test('a short pause keeps the turn open and a longer pause ends it', () => {
  const detector = new TurnDetector(16000);
  feed(detector, quiet, 40);
  assert.equal(feed(detector, loud, 65), 'speaking');
  assert.equal(feed(detector, quiet, 70), 'speaking');
  feed(detector, loud, 20);
  assert.equal(feed(detector, quiet, 91), 'done');
});

test('continuous speech stops within the model input limit', () => {
  const detector = new TurnDetector(16000);
  assert.equal(feed(detector, loud, 1500), 'done');
  assert.ok(detector.total / detector.rate <= 30);
});

test('only scored replies contribute to the final probability table', () => {
  const missing = {emotion_percentages:null};
  assert.equal(aggregate([missing]),null);
  const stats = aggregate([missing,
    {emotion_percentages:{happy:40, calm:30, sad:10, angry:20}},
    {emotion_percentages:{happy:20, calm:10, sad:30, angry:40}},
  ]);
  assert.deepEqual(stats, {count:2, values:[30,20,20,30]});
  const rounded = aggregate([{emotion_percentages:{happy:33.33, calm:33.33, sad:33.33, angry:0}}]);
  assert.equal(rounded.values.reduce((a,b)=>a+Math.round(b*100),0),10000);
});

test('WAV contains mono PCM16 and the original sample rate', async () => {
  const view = new DataView(await wav(loud, 16000).arrayBuffer());
  assert.equal(view.byteLength,44+loud.length*2);
  assert.equal(view.getUint16(22,true),1);
  assert.equal(view.getUint32(24,true),16000);
  assert.equal(view.getUint16(34,true),16);
});

test('Next preserves the partial block and pads a short reply without waiting', async () => {
  const detector = new TurnDetector(16000);
  const chunks = Array(20).fill(loud);
  for (const frame of chunks) detector.push(frame);
  const tail = new Float32Array(128).fill(.5);
  const view = new DataView(await replyWav(detector,chunks,tail).arrayBuffer());
  assert.equal(view.byteLength,44+2*16000*2);
  const end = 44+2*(detector.total+tail.length);
  assert.equal(view.getInt16(end-2,true),16384);
  assert.equal(view.getInt16(end,true),0);
});

test('capture forwards replies for analysis and leaves speaker output silent', () => {
  let capture, chunk;
  vm.runInNewContext(readFileSync(new URL('../../public/reply-capture.js',import.meta.url),'utf8'), {
    AudioWorkletProcessor:class { port={postMessage(data){chunk=data}} },
    registerProcessor(name, Processor) { capture = new Processor(); },
  });
  const input = new Float32Array(128).fill(.25);
  const output = new Float32Array(128);
  for (let i=0;i<8;i++) capture.process([[input]],[[output]]);
  assert.ok(output.every(v=>v===0));
  assert.ok(chunk.every(v=>v===.25));
  capture.process([[input]],[[output]]);
  capture.port.onmessage({data:'flush'});
  assert.deepEqual([...chunk.tail],[...input]);
  assert.equal(capture.process([[input]],[[output]]),false);
});

test('only pain scores 4–8 trigger the optional manager question', () => {
  for (const score of [null,0,1,2,3,9,10]) assert.equal(needsContactQuestion(score), false);
  for (const score of [4,5,6,7,8]) assert.equal(needsContactQuestion(score), true);
});
