"""Korean STT and a finite set of prewritten TTS prompts for senior calls."""
from functools import lru_cache
from pathlib import Path
import json
import os

from fastapi import HTTPException

QUESTIONS = json.loads(Path(__file__).with_name('shared').joinpath('senior-call.json').read_text('utf-8'))
PROMPTS = {
    'ask-6': '케어매니저 연결이 필요하신가요?',
    'retry-6': '케어매니저에게 연락을 요청할까요? 네 또는 아니요로 말씀해 주세요.',
    'example-6': '아니요, 괜찮습니다.',
    'confirm-pain': '지금 아프신 정도를 숫자 하나로 다시 말씀해 주세요.',
    'physical': '안부 질문은 여기서 멈출게요. 화면에서 긴급 요청 상태를 확인해 주세요.',
    'support': '말씀해 주셔서 고맙습니다. 안부 질문은 여기서 멈출게요. 지금 바로 상담이 필요하시면 자살예방 상담전화 일 공 구로 전화하실 수 있어요.',
    'closing': '오늘 이야기해 주셔서 고맙습니다. 편안한 하루 보내세요.',
    'quiet': '목소리가 잘 들리지 않아 통화를 마칠게요. 다음에 다시 만나요.',
}
for index, item in enumerate(QUESTIONS):
    question = item.get('spoken', item['question'])
    intro = '안녕하세요, 어르신. ' if index == 0 else (
        '이제 몸 상태를 여쭤볼게요. ' if item['section'] != QUESTIONS[index - 1]['section'] else '')
    PROMPTS[f'ask-{index}'] = intro + question
    PROMPTS[f'retry-{index}'] = '잘 들리지 않았어요. 다시 여쭤볼게요. ' + question
    PROMPTS[f'example-{index}'] = item['example']


def google_client(client):
    import google.auth
    config = Path.home() / 'Library/Application Support/DonghaengAI/gcloud'
    if (config / 'application_default_credentials.json').is_file():
        os.environ.setdefault('CLOUDSDK_CONFIG', str(config))
    credentials, _ = google.auth.default(scopes=['https://www.googleapis.com/auth/cloud-platform'])
    return client(credentials=credentials, transport='rest')


@lru_cache(maxsize=len(PROMPTS))
def prompt_audio(line):
    # Never synthesize a transcript or arbitrary text. Cache only fixed prompts.
    if line not in PROMPTS:
        raise HTTPException(404, '등록된 음성 안내가 아닙니다.')
    try:
        from google.cloud import texttospeech_v1 as tts
        with google_client(tts.TextToSpeechClient) as client:
            response = client.synthesize_speech(
                input=tts.SynthesisInput(text=PROMPTS[line]),
                voice=tts.VoiceSelectionParams(language_code='ko-KR'),
                audio_config=tts.AudioConfig(audio_encoding=tts.AudioEncoding.MP3, speaking_rate=0.94),
                timeout=15, retry=None,
            )
        if not response.audio_content:
            raise ValueError('Empty Google TTS audio')
        return response.audio_content
    except Exception as exc:
        raise HTTPException(503, 'Google 음성 안내를 사용할 수 없어요. 연결과 인증을 확인해 주세요.') from exc


def transcribe(path):
    from google.cloud import speech_v1 as speech
    import numpy as np
    import soundfile as sf
    import soxr

    samples, rate = sf.read(path, dtype='float32', always_2d=True)
    mono = samples.mean(axis=1)
    if not np.isfinite(mono).all():
        raise ValueError('Invalid audio')
    if rate != 16000:
        mono = soxr.resample(mono, rate, 16000)
    pcm = np.rint(np.clip(mono, -1, 1) * 32767).astype('<i2').tobytes()
    with google_client(speech.SpeechClient) as client:
        response = client.recognize(
            config=speech.RecognitionConfig(
                encoding=speech.RecognitionConfig.AudioEncoding.LINEAR16,
                language_code='ko-KR', sample_rate_hertz=16000, model='latest_short',
                enable_automatic_punctuation=True,
            ),
            audio=speech.RecognitionAudio(content=pcm), timeout=25, retry=None,
        )
    return ' '.join(row.alternatives[0].transcript for row in response.results if row.alternatives).strip()
