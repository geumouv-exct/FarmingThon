import { useEffect, useRef, useState } from 'react';
import questions from '../../../shared/senior-call.json';
import { analyzeRecording, screenTurn, getSpeech } from '../care-demo-connection';
import type { Ratios, Signals, VoiceResult } from '../../../shared/care-demo';
import type { VoiceReply } from '../care-demo-connection';
import { needsContactQuestion, aggregate, TurnDetector, replyWav } from './flow.js';

type Screen = {
  step: number;
  status: string;
  detail?: string;
  speaking?: boolean;
  finalizing?: boolean;
  result?: ReturnType<typeof aggregate>;
  review?: {step: number; text: string}[];
  error?: string;
  voiceResult?: VoiceResult;
  offerCounseling?: boolean;
  notice?: string;
  support?: 'sent' | 'unsent' | 'unrecognized';
};

type Session = {
  ctx: AudioContext;
  controller: AbortController;
  stream?: MediaStream;
  next?: () => void;
  stop?: () => void;
  ended: boolean;
};

function release(call: Session) {
  call.stream?.getTracks().forEach(track => track.stop());
  if (call.ctx.state !== 'closed') void call.ctx.close().catch(() => {});
}

function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    function stop() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', stop, {once: true});
  });
}

function play(call: Session, buffer: AudioBuffer, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const source = call.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(call.ctx.destination);
    function stop() {
      source.stop();
      source.disconnect();
      reject(signal.reason);
    }
    source.onended = () => {
      signal.removeEventListener('abort', stop);
      source.disconnect();
      resolve();
    };
    signal.addEventListener('abort', stop, {once: true});
    source.start();
  });
}

function listen(call: Session, step: number, show: (screen: Screen) => void, example?: AudioBuffer) {
  const { ctx, controller: { signal }, stream } = call;
  const source = example ? ctx.createBufferSource() : ctx.createMediaStreamSource(stream!);
  const capture = new AudioWorkletNode(ctx, 'reply-capture', {channelCount: 1, channelCountMode: 'explicit'});
  const detector = new TurnDetector(ctx.sampleRate);
  const chunks: Float32Array[] = [];
  show({step, status: example ? '예시 답변을 듣고 있어요.' : '지금 말씀해 주세요.'});

  return new Promise<Blob | null>((resolve, reject) => {
    let spoken = false;
    let flushing = false;
    let finished = false;
    const watchdog = setTimeout(() => finish(null, new Error('마이크 응답이 늦어요. 다시 시도해 주세요.')), 43000);
    function cancel() { finish(null, signal.reason); }
    function finish(clip: Blob | null, error?: Error) {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      signal.removeEventListener('abort', cancel);
      call.next = call.stop = undefined;
      stream?.getTracks().forEach(track => { track.enabled = false; });
      capture.port.onmessage = null;
      capture.port.postMessage('stop');
      source.disconnect();
      capture.disconnect();
      if (error) reject(error);
      else resolve(clip);
    }
    call.next = () => {
      if (flushing || !spoken) return;
      flushing = true;
      capture.port.postMessage('flush');
    };
    call.stop = () => {
      call.ended = true;
      if (spoken) call.next?.();
      else finish(null);
    };
    signal.addEventListener('abort', cancel, {once: true});
    capture.onprocessorerror = () => finish(null, new Error('마이크 소리를 처리하지 못했어요.'));
    capture.port.onmessage = ({data}) => {
      if (data.tail) return finish(replyWav(detector, chunks, data.tail));
      chunks.push(data);
      const state = detector.push(data);
      if (flushing) return;
      if (state === 'empty') return finish(null);
      if (state === 'done') return finish(replyWav(detector, chunks));
      if (state === 'speaking' && !spoken) {
        spoken = true;
        show({step, status: example ? '예시 답변을 받아쓰고 있어요.' : '잘 듣고 있어요.', speaking: true});
      }
    };
    // The microphone and sample audio only reach the silent worklet, never the speakers.
    source.connect(capture);
    capture.connect(ctx.destination);
    if (example && source instanceof AudioBufferSourceNode) {
      source.buffer = example;
      source.start(ctx.currentTime + 0.25);
    } else {
      stream?.getTracks().forEach(track => { track.enabled = true; });
    }
  });
}

export function useSeniorCall(phoneKey: string, generation: number | undefined, expired: boolean) {
  const current = useRef<Session | null>(null);
  const [screen, setScreen] = useState<Screen | null>(null);
  const [sample, setSample] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setScreen(null);
    setError('');
    function cancel() {
      const call = current.current;
      if (call) {
        current.current = null;
        call.controller.abort();
        release(call);
      }
      setScreen(null);
    }
    window.addEventListener('pagehide', cancel);
    return () => {
      window.removeEventListener('pagehide', cancel);
      cancel();
    };
  }, [phoneKey, generation, expired]);

  async function start(callId: string, recordCompletion: (count: number, signals: Signals, ratios: Ratios | undefined, receive: (r: VoiceResult) => void) => Promise<boolean>, demo = false) {
    if (current.current || expired || generation === undefined) return;
    if ((!demo && !navigator.mediaDevices?.getUserMedia) || !window.AudioContext || !window.AudioWorkletNode) {
      setError('마이크를 지원하는 브라우저에서 HTTPS 또는 localhost로 열어 주세요.');
      return;
    }
    setError('');
    setSample(demo);
    const call: Session = {ctx: new AudioContext(), controller: new AbortController(), ended: false};
    current.current = call;
    const signal = call.controller.signal;
    const pending: {step: number; reply: Promise<VoiceReply | null>}[] = [];
    const notices = new Set<string>();
    const signals: Signals = {emotional: [null, null, null], pain: null, locations: [], checks: []};

    let painSent: boolean | undefined;
    function flag(...checks: string[]) {
      signals.checks = Array.from(new Set([...signals.checks, ...checks]));
    }

    async function prompt(step: number, line: string, finalizing = false) {
      const controller = new AbortController();
      const playback = AbortSignal.any([controller.signal, signal]);
      call.stop = () => { call.ended = true; controller.abort(); };
      setScreen({step, finalizing, status: finalizing ? '마무리 인사를 준비하고 있어요.' : '질문을 준비하고 있어요.',
        detail: '잠시만 기다려 주세요.'});
      try {
        const bytes = await getSpeech(phoneKey, line, playback);
        const buffer = await call.ctx.decodeAudioData(bytes);
        playback.throwIfAborted();
        setScreen({step, finalizing, status: finalizing ? '통화를 마칠게요.' : '질문을 들려드리고 있어요.',
          detail: demo ? '예시 답변은 소리 없이 처리해요.' : '질문이 끝나면 대답해 주세요.'});
        await play(call, buffer, playback);
        if (!finalizing) await pause(250, playback);
      } catch {
        signal.throwIfAborted();
        if (call.ended) return;
        if (demo) throw new Error('예시 음성을 재생할 수 없어요. Google Cloud 연결을 확인해 주세요.');
        notices.add('일부 질문은 음성 안내를 재생하지 못했어요.');
        if (!finalizing) {
          setScreen({step, status: '음성 안내를 재생하지 못했어요.', detail: '질문을 읽고 잠시 후 답해 주세요.'});
          await pause(4000, playback).catch(() => signal.throwIfAborted());
        }
      } finally {
        call.stop = undefined;
      }
    }

    setScreen({step: 0, status: demo ? '예시 통화를 준비하고 있어요.' : '마이크를 연결하고 있어요.',
      detail: demo ? '마이크를 사용하지 않아요.' : '처음에는 마이크 사용을 허용해 주세요.'});
    try {
      await call.ctx.resume();
      signal.throwIfAborted();
      if (!demo) {
        call.stream = await navigator.mediaDevices.getUserMedia({audio: {
          channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
        }});
        if (signal.aborted) { release(call); return; }
        call.stream.getTracks().forEach(track => {
          track.enabled = false;
          track.onended = () => { call.ended = true; call.stop?.(); };
        });
      }
      await call.ctx.audioWorklet.addModule('/reply-capture.js');
      signal.throwIfAborted();
      for (let step = 0; step <= questions.length && !call.ended; step++) {
        const followUp = step === questions.length;
        if (followUp && !needsContactQuestion(signals.pain)) break;
        if (followUp) signals.contact = 'unknown';
        // Generate silent sample input only when the explicit no-microphone mode is selected.
        const example = demo ? getSpeech(phoneKey, 'example-' + step, signal)
          .then(bytes => call.ctx.decodeAudioData(bytes)).catch(() => null) : null;
        await prompt(step, 'ask-' + step);
        if (call.ended) break;
        const input = await example;
        signal.throwIfAborted();
        if (demo && !input) throw new Error('예시 답변을 준비하지 못했어요.');
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt) {
            await prompt(step, step === 5 ? 'confirm-pain' : 'retry-' + step);
            if (call.ended) break;
          }
          const clip = await listen(call, step, setScreen, input ?? undefined);
          signal.throwIfAborted();
          if (!clip && call.ended) break;
          setScreen({step, status: '말씀을 확인하고 있어요.', detail: '잠시만 기다려 주세요.'});
          call.stop = () => { call.ended = true; };
          const turn = clip && await screenTurn(phoneKey, callId, clip, step, generation, demo, signal).catch(() => null);
          signal.throwIfAborted();
          call.stop = undefined;
          if (turn?.urgent && turn.pain != null && clip) {
            // The server has already attempted the SOS. Do not wait for LSTM to stop listening.
            call.ended = true;
            call.stream?.getTracks().forEach(track => track.stop());
            signals.pain = turn.pain;
            flag(...(turn.checks ?? []));
            painSent = turn.sent;
            pending.push({step, reply: analyzeRecording(phoneKey, clip, signal, false)
              .then(row => ({...row, transcript: turn.transcript})).catch(() => ({emotion_percentages:null, transcript: turn.transcript}))});
            setScreen({step, finalizing:true, status: demo ? '예시 통화로 실제 요청은 보내지 않았어요.'
              : turn.sent ? '케어매니저에게 긴급 요청을 보냈어요.' : '긴급 요청을 다시 보내고 있어요.'});
            try {
              const bytes = await getSpeech(phoneKey, 'physical', signal);
              await play(call, await call.ctx.decodeAudioData(bytes), signal);
            } catch { signal.throwIfAborted(); }
            break;
          }
          if (turn?.urgent) {
            call.stream?.getTracks().forEach(track => track.stop());
            setScreen({step, status: '말씀해 주셔서 고맙습니다.', offerCounseling: turn.support, support: turn.sent ? 'sent' : 'unsent'});
            try {
              const bytes = await getSpeech(phoneKey, turn.support ? 'support' : 'physical', signal);
              await play(call, await call.ctx.decodeAudioData(bytes), signal);
            } catch { /* The support screen remains available without TTS. */ }
            release(call);
            return;
          }
          if (followUp) {
            if (turn) flag(...turn.checks.filter(item => item !== '연락 여부'));
            if (turn && turn.contact != null) {
              signals.contact = turn.contact ? 'yes' : 'no';
              break;
            }
            if (!attempt && !call.ended) continue;
            break;
          }
          const transcript = turn?.transcript?.trim();
          if (clip && turn && transcript) {
            if (step === 5 && turn.pain === null && !attempt && !call.ended) {
              flag(...turn.checks);
              continue;
            }
            flag(...turn.checks);
            if (step >= 1 && step <= 3) signals.emotional[step - 1] = turn.emotional;
            if (step === 4) signals.locations = turn.locations;
            if (step === 5) {
              signals.pain = turn.pain;
              if ((turn.pain === 0 && signals.locations.some(site => site !== '없음')) ||
                  (turn.pain && signals.locations.includes('없음'))) flag('통증');
            }
            pending.push({step, reply: analyzeRecording(phoneKey, clip, signal, false)
              .then(row => ({...row, transcript})).catch(() => ({emotion_percentages: null, transcript}))});
            break;
          }
          if (step > 0 && (attempt || call.ended)) {
            flag(['', '식사', '복약', '대인교류', '통증', '통증'][step]);
            if (clip) pending.push({step, reply: analyzeRecording(phoneKey, clip, signal, false)
              .then(row => ({...row, stt_error: true})).catch(() => null)});
            break;
          }
          if (attempt || call.ended || (clip && !turn)) {
            release(call);
            setScreen({step, status: '첫 답변을 확인하지 못했어요.', support: 'unrecognized'});
            return;
          }
        }
      }
      call.stream?.getTracks().forEach(track => track.stop());
      if (needsContactQuestion(signals.pain) && !signals.contact) signals.contact = 'unknown';
      if (signals.contact === 'unknown') flag('연락 여부');
      if (!call.ended) await prompt(questions.length - 1, pending.length ? 'closing' : 'quiet', true);
      release(call);
      if (painSent === undefined) setScreen({step: 0, status: '통화 결과를 정리하고 있어요.', finalizing: true});
      const results = await Promise.all(pending.map(item => item.reply));
      signal.throwIfAborted();
      const stats = aggregate(results.flatMap(row => row?.emotion_percentages
        ? [{emotion_percentages: row.emotion_percentages}] : []));
      const review = pending.map(({step}, i) => ({step, text: results[i]?.transcript || '받아쓴 내용이 없어요.'}));
      if (results.some(row => row?.stt_error)) notices.add('Google 받아쓰기를 일부 완료하지 못했어요.');
      if (results.some(row => !row?.emotion_percentages)) notices.add('분석하지 못한 답변은 평균에서 제외했어요.');
      const probabilities = results.flatMap(row => row?.emotion_probabilities ? [row.emotion_probabilities] : []);
      let ratios: Ratios | undefined;
      let voiceResult: VoiceResult | undefined;
      if (probabilities.length) {
        const average = (key: keyof Ratios) => probabilities.reduce((sum, row) => sum + row[key], 0) / probabilities.length;
        ratios = {happy: average('happy'), calm: average('calm'), sad: average('sad'), angry: average('angry')};
      }
      const saved = pending.length > 0 && await recordCompletion(pending.length, signals, ratios, value => { voiceResult = value; });
      if (pending.length && !saved) {
        notices.add(demo && voiceResult ? '이미 통화나 SOS 기록이 있어 예시 순위는 반영하지 않았어요.' : '통화 완료 기록을 보내지 못했어요.');
      }
      signal.throwIfAborted();
      if (!demo && painSent === false && !saved) {
        setScreen({step:5, status:'긴급 요청을 확인해 주세요.', support:'unsent'});
        return;
      }
      const notice = demo ? undefined : painSent !== undefined ? '케어매니저에게 긴급 요청을 보냈어요.'
        : saved && signals.contact === 'yes' ? '케어매니저에게 연락을 요청했어요.'
        : saved && signals.contact === 'unknown' ? '연락이 필요한지 케어매니저가 확인할 수 있도록 표시했어요.' : undefined;
      setScreen({step: 0, notice, status: demo ? '예시 통화를 마쳤어요' : '안부 통화를 마쳤어요',
        result: stats, voiceResult, review, error: [...notices].join(' ')});
    } catch (failure) {
      if (signal.aborted) return;
      call.controller.abort();
      release(call);
      setScreen(null);
      setError(failure instanceof DOMException && failure.name === 'NotAllowedError'
        ? '마이크 사용을 허용한 뒤 다시 시작해 주세요.' : demo ? '예시 통화를 시작하지 못했어요. Google 음성 연결을 확인해 주세요.'
        : '마이크 연결을 확인한 뒤 다시 시작해 주세요.');
    } finally {
      if (current.current === call) current.current = null;
    }
  }

  function stop() {
    const call = current.current;
    if (!call) return;
    if (call.stop) call.stop();
    else {
      current.current = null;
      call.controller.abort();
      release(call);
      setScreen(null);
    }
  }
  function back() {
    const call = current.current;
    if (call) {
      current.current = null;
      call.controller.abort();
      release(call);
    }
    setScreen(null);
  }
  return {screen, error, sample, start, stop, next: () => current.current?.next?.(), back};
}
