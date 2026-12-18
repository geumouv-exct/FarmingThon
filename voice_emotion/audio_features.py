"""Frame-aligned MFCC and prosody features for single-speaker audio."""

from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

SAMPLE_RATE = 16_000
FRAME = 1024
HOP = 320
MIN_SECONDS = 2
MAX_SECONDS = 30
FEATURES = [
    *(f"mfcc_{i}" for i in range(20)),
    "log_f0", "voiced", "log_energy", "active",
    "energy_run_seconds", "clip_seconds",
]


class InvalidAudioError(ValueError):
    """A readable recording that does not meet the audio input requirements."""


def extract_audio_with_prosody(path: Path) -> tuple[np.ndarray, dict[str, float]]:
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(f"녹음 파일을 찾을 수 없습니다: {path}")
    try:
        info = sf.info(path)
    except sf.LibsndfileError as error:
        raise ValueError(f"녹음 파일을 읽을 수 없습니다: {path}") from error
    if not MIN_SECONDS <= info.duration <= MAX_SECONDS:
        raise InvalidAudioError(f"{path}의 녹음 길이는 {MIN_SECONDS}~{MAX_SECONDS}초여야 합니다.")
    audio, sample_rate = librosa.load(path, sr=SAMPLE_RATE, mono=True)
    if not np.isfinite(audio).all() or np.max(np.abs(audio)) < 1e-4:
        raise InvalidAudioError(f"{path}에 분석할 음성 신호가 충분하지 않습니다.")

    energy = librosa.feature.rms(y=audio, frame_length=FRAME, hop_length=HOP)[0]
    mfcc = librosa.feature.mfcc(
        y=audio, sr=sample_rate, n_mfcc=20, n_fft=FRAME, hop_length=HOP, n_mels=64
    )
    f0, voiced, _ = librosa.pyin(
        audio, sr=sample_rate, fmin=55, fmax=500, frame_length=FRAME, hop_length=HOP
    )
    hop_seconds = HOP / sample_rate
    if np.count_nonzero(voiced) * hop_seconds < 0.2:
        raise InvalidAudioError(f"{path}의 유성음이 0.2초 미만입니다.")

    active = energy >= max(1e-4, np.percentile(energy, 95) * 0.1)
    boundaries = np.r_[0, np.flatnonzero(active[1:] != active[:-1]) + 1, len(active)]
    lengths = np.diff(boundaries)
    run_seconds = np.repeat(lengths * hop_seconds, lengths)
    features = np.column_stack((
        mfcc.T, np.log(np.where(voiced, f0, 1.0)), voiced,
        np.log(np.maximum(energy**2, 1e-10)), active, run_seconds,
        np.full_like(energy, len(audio) / sample_rate),
    )).astype(np.float32)
    if not np.isfinite(features).all():
        raise InvalidAudioError(f"{path}에서 유효한 음성 특징을 추출하지 못했습니다.")
    # DL.py uses the fraction of active frames, not syllables per second.
    voiced_f0 = f0[voiced & np.isfinite(f0)]
    return features, {
        "speech_rate_ratio": round(float(np.mean(active)), 3),
        "mean_f0_hz": round(float(np.mean(voiced_f0)) if voiced_f0.size else 0.0, 1),
        "mean_energy": round(float(np.mean(energy)), 5),
    }


def extract_audio(path: Path) -> np.ndarray:
    return extract_audio_with_prosody(path)[0]
