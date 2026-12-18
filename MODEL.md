# FarmingThon · 한국어 음성 감정 분석

한 사람이 말한 **2~30초 WAV** 한 개에서 기쁨, 평온, 슬픔, 분노의 추정 확률을 반환합니다. TensorFlow로 학습한 Keras LSTM을 PyTorch 백엔드에서 실행합니다. 가중치와 전처리 설정이 패키지에 포함되어 있어 Google 인증, 별도 모델 다운로드, 앱 서버가 필요 없습니다.

합성 음성으로 학습한 시연용 모델입니다. 실제 고령층의 음성에서 성능을 검증하지 않았습니다. 확률은 모델의 분류 결과이며 슬픔의 강도나 우울도 점수를 뜻하지 않습니다. 긴급 대응 여부를 이 값만으로 결정하지 마세요.

## 바로 설치하기

Git과 Python 3.12를 준비하고 새 가상환경에서 아래 명령을 실행합니다. 통합본 루트에서 설치하면 동봉된 모델을 불러옵니다.

```sh
python -m pip install .
python -m voice_emotion --self-test
```

설치 확인은 임시로 만든 3초 신호를 전처리하고 실제 모델을 실행합니다. 성공하면 `"status": "ok"`와 네 개의 라벨이 출력됩니다. 첫 실행에서는 음성 처리 라이브러리 초기화에 시간이 걸릴 수 있습니다.

## WAV 파일 분석하기

```sh
python -m voice_emotion --audio "answer.wav"
```

`answer.wav`를 실제 파일 경로로 바꾸세요. 16 kHz 모노 PCM WAV를 권장합니다. 다른 샘플레이트와 스테레오 입력은 16 kHz 모노로 변환합니다. 무음, 유성음 0.2초 미만, 길이 범위를 벗어난 녹음은 오류로 처리합니다. 여러 사람의 음성이 섞인 긴 통화는 먼저 답변별로 나누세요.

## Python 서비스에 연결하기

```python
from voice_emotion import Predictor, InvalidAudioError

model = Predictor()  # 프로세스 시작 시 한 번만 불러옵니다.

def analyze_answer(wav_path):
    try:
        result = model.predict(wav_path)
    except InvalidAudioError:
        return None  # 분석할 수 없는 답변은 평균에서 제외합니다.
    return result["emotion_percentages"]

print(analyze_answer("answer.wav"))
```

| 반환 필드 | 값 |
| --- | --- |
| `emotion` / `emotion_ko` | 확률이 가장 높은 감정의 영문 키와 한국어 이름 |
| `emotion_probabilities` | `happy`, `calm`, `sad`, `angry` 순서의 0~1 실수 |
| `emotion_percentages` | 같은 키의 0~100 값. 소수점 두 자리 단위로 반올림하며 합계는 100 |
| `depression_score` | 문항별 표시용 우울도. 슬픔 확률 × 100을 소수 둘째 자리까지 반올림 |
| `prosody.speech_rate_ratio` | 전체 프레임 중 에너지 기준을 넘은 프레임의 비율(0~1) |
| `prosody.mean_f0_hz` | 유성음 구간의 평균 기본주파수(Hz) |
| `prosody.mean_energy` | 프레임별 RMS의 평균 |
| `dataset_kind` | 학습 데이터 유형 `synthetic` |

## 안부 통화에 연결한 방식

GitHub `DL` 브랜치의 [DL.py](https://github.com/geumouv-exct/FarmingThon/blob/8d6b0bda30d6e4dae192c1a2efdc4d1eb1e2d7ed/DL.py)에서 문항별 요약, 운율 통계, 판정 사유를 가져와 기존 LSTM과 통화 흐름에 맞췄습니다. 운율 통계는 기존 전처리 중 계산한 값으로 표시하며 등급에 추가 가중치를 주지 않습니다.

어르신 화면은 기본 질문 6개의 최종 답변을 문항별로 보여 줍니다. 미응답과 분석 실패는 평균에서 제외하고, 연락 의사 확인은 집계하지 않습니다. 서버는 반올림 전 확률의 평균으로 통화 우울도를 계산하고 기존 우선순위에 따라 적용한 규칙을 `voiceResult.reason`으로 돌려줍니다. 문항별 분석과 사유는 어르신 통화 종료 화면에서만 확인할 수 있습니다.

음성 파일은 로컬에서 처리합니다. 읽을 수 없는 파일은 `ValueError`, 경로가 없으면 `FileNotFoundError`가 발생합니다. 파일별 오류를 0%로 대체하지 마세요.

## 실행 환경과 구성

- macOS Apple Silicon, Python 3.12, Keras 3.16.0, PyTorch 2.15.0 CPU에서 검증했습니다. 이 환경에서 PyTorch 2.16.0 실행이 중단되어 2.15.0을 지정했습니다.
- Keras를 먼저 사용하는 앱에서는 프로세스 시작 전에 `KERAS_BACKEND=torch`, `KERAS_TORCH_DEVICE=cpu`를 지정하세요. 이미 다른 Keras 백엔드를 불러온 경우 별도 Python 프로세스에서 실행하세요.
- `voice_emotion/audio_features.py`에서 MFCC, 기본주파수, 에너지 등 프레임당 특징 26개를 추출합니다. `predictor.py`가 `metadata.json`의 평균과 표준화 계수를 적용하고 `model.keras`로 추론합니다. 체크포인트와 메타데이터는 함께 사용하세요.
