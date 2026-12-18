"""Run a local file through the packaged classifier."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import soundfile as sf

from . import Predictor
from .audio_features import SAMPLE_RATE


def self_test(predictor):
    """Exercise WAV decoding, preprocessing and the real weights without speech data."""
    with TemporaryDirectory() as tmp:
        wav = Path(tmp) / "tone.wav"
        t = np.arange(3 * SAMPLE_RATE) / SAMPLE_RATE
        signal = 0.2 * np.sin(2 * np.pi * 180 * t)
        sf.write(wav, signal, SAMPLE_RATE)
        result = predictor.predict(wav)
    probabilities = result["emotion_probabilities"]
    if (set(probabilities) != {"happy", "calm", "sad", "angry"}
            or not np.isclose(sum(probabilities.values()), 1)
            or not np.isclose(sum(result["emotion_percentages"].values()), 100)):
        raise RuntimeError("출력 검증 실패")
    stats = result["prosody"]
    if (not np.isclose(stats["mean_f0_hz"], 180, atol=2)
            or not np.isclose(stats["mean_energy"], 0.2 / np.sqrt(2), atol=0.002)
            or stats["speech_rate_ratio"] != 1
            or result["depression_score"] != round(probabilities["sad"] * 100, 2)):
        raise RuntimeError("문항별 음성 통계 검증 실패")
    return {"status": "ok", "backend": "torch", "labels": list(probabilities)}


def main():
    parser = argparse.ArgumentParser(description="한국어 음성 파일 한 개에서 네 감정의 확률을 추정합니다.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--audio", type=Path, help="한 명이 말한 2~30초 WAV 파일")
    group.add_argument("--self-test", action="store_true", help="임시 테스트 신호로 설치 확인")
    args = parser.parse_args()
    try:
        model = Predictor()
        output = self_test(model) if args.self_test else model.predict(args.audio)
    except (ValueError, OSError, RuntimeError) as error:
        parser.error(str(error))
    print(json.dumps(output, ensure_ascii=False, allow_nan=False, indent=2))


if __name__ == "__main__":
    main()
