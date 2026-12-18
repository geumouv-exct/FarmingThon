"""Inference only. The order of the features and labels matches the saved checkpoint."""
import json
import os
from pathlib import Path
import sys

import numpy as np

from .audio_features import FEATURES, extract_audio_with_prosody

EMOTIONS = {"happy": "기쁨", "calm": "평온", "sad": "슬픔", "angry": "분노"}
LABELS = tuple(EMOTIONS)


def emotion_percentages(probabilities):
    if not np.isfinite(probabilities).all() or np.any(probabilities < 0) or probabilities.sum() <= 0:
        raise ValueError("모델이 유효한 감정 확률을 반환하지 않았습니다.")
    points = probabilities / probabilities.sum() * 10_000
    rounded = np.floor(points).astype(int)
    remaining = 10_000 - rounded.sum()
    rounded[np.argsort(-(points - rounded), kind="stable")[:remaining]] += 1
    return dict(zip(LABELS, (int(value) / 100 for value in rounded), strict=True))


class Predictor:
    """Load once and reuse for consecutive single-speaker clips."""

    def __init__(self):
        directory = Path(__file__).resolve().parent
        metadata = json.loads((directory / "metadata.json").read_text(encoding="utf-8"))
        if (metadata["schema_version"] != 1 or metadata["task"] != "emotion"
                or metadata["features"] != FEATURES or tuple(metadata["labels"]) != LABELS
                or metadata.get("feature_profile", "standard") != "standard"):
            raise ValueError("모델과 음성 특징 설정이 일치하지 않습니다.")
        self.dataset_kind = metadata["dataset_kind"]
        self.mean = np.asarray(metadata["mean"], dtype=np.float32)
        self.scale = np.asarray(metadata["scale"], dtype=np.float32)
        if (self.mean.shape != (len(FEATURES),) or self.scale.shape != self.mean.shape
                or not np.isfinite(self.mean).all() or not np.isfinite(self.scale).all()
                or (self.scale <= 0).any()):
            raise ValueError("정규화 설정을 확인하세요.")
        if "keras" not in sys.modules:
            os.environ.setdefault("KERAS_BACKEND", "torch")
            os.environ.setdefault("KERAS_TORCH_DEVICE", "cpu")
            if os.environ["KERAS_BACKEND"] != "torch":
                raise RuntimeError("새 프로세스에서 KERAS_BACKEND=torch로 실행하세요.")
        import keras
        if keras.backend.backend() != "torch":
            raise RuntimeError("Keras를 불러오기 전에 KERAS_BACKEND=torch로 설정하세요.")
        self.model = keras.models.load_model(directory / "model.keras", compile=False)

    def predict(self, audio_path):
        """Return JSON-compatible probabilities and percentages for one audio file."""
        import torch
        features, prosody = extract_audio_with_prosody(Path(audio_path))
        features = (features - self.mean) / self.scale
        with torch.inference_mode():
            probabilities = self.model(features[None], training=False)["emotion"][0].cpu().numpy()
        if probabilities.shape != (len(LABELS),):
            raise ValueError("모델의 감정 출력 수가 올바르지 않습니다.")
        label = LABELS[int(probabilities.argmax())]
        return {
            "emotion": label,
            "emotion_ko": EMOTIONS[label],
            "emotion_probabilities": dict(zip(LABELS, map(float, probabilities), strict=True)),
            "emotion_percentages": emotion_percentages(probabilities),
            "depression_score": round(float(probabilities[LABELS.index("sad")]) * 100, 2),
            "prosody": prosody,
            "dataset_kind": self.dataset_kind,
        }
