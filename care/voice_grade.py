"""Daily voice score as specified for the demo, independent of storage and other signals."""
from math import isclose, isfinite
from pydantic import BaseModel, ConfigDict, model_validator


class Ratios(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, allow_inf_nan=False)
    happy: float
    sad: float
    angry: float
    calm: float

    @model_validator(mode='after')
    def check_sum(self):
        values = self.model_dump().values()
        if not all(0 <= v <= 1 for v in values) or not isclose(sum(values), 1, abs_tol=1e-6):
            raise ValueError('네 감정 비율은 0~1 사이이며 합계가 1이어야 합니다.')
        return self


def assess_voice(ratios: Ratios, yesterday: float | None = None):
    if yesterday is not None and (not isfinite(yesterday) or not 0 <= yesterday <= 100):
        raise ValueError('전날 우울도는 0~100 범위여야 합니다.')
    score = round(ratios.sad * 100, 10)
    label = None
    if score >= 50:
        level = 'urgent'
    elif yesterday is not None and 16 <= yesterday < 25 and score >= 2 * yesterday:
        level = 'warning'
    elif yesterday is not None and 8 <= yesterday < 16 and score >= 2 * yesterday:
        level = 'attention'
    elif score >= 30:
        level, label = 'attention', '우울함'
    else:
        level = 'normal'
    return {'score': score, 'level': level, 'label': label}
