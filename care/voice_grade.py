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


def _rise_reason(previous: float, lower: int, upper: int) -> str:
    # Avoid rounding the previous score into a different comparison band.
    value = f'{previous:.2f}점' if round(previous, 2) < upper else f'{upper}점 미만'
    return (f'오늘 우울도가 어제({value})의 2배 이상이에요. '
            f'전날 {lower}점 이상 {upper}점 미만 기준을 적용했어요.')


def assess_voice(ratios: Ratios, yesterday: float | None = None):
    if yesterday is not None and (not isfinite(yesterday) or not 0 <= yesterday <= 100):
        raise ValueError('전날 우울도는 0~100 범위여야 합니다.')
    score = round(ratios.sad * 100, 10)
    label = None
    if score >= 50:
        level = 'urgent'
        reason = '오늘 우울도가 50점 이상이에요.'
    elif yesterday is not None and 16 <= yesterday < 25 and score >= 2 * yesterday:
        level = 'warning'
        reason = _rise_reason(yesterday, 16, 25)
    elif yesterday is not None and 8 <= yesterday < 16 and score >= 2 * yesterday:
        level = 'attention'
        reason = _rise_reason(yesterday, 8, 16)
    elif score >= 30:
        level, label = 'attention', '우울함'
        reason = '오늘 우울도가 30점 이상 50점 미만이에요.'
    else:
        level = 'normal'
        reason = ('오늘 우울도가 30점 미만이에요.' if yesterday is None else
                  '오늘 우울도가 30점 미만이고 전날 대비 상승 기준에도 해당하지 않아요.')
    return {'score': score, 'level': level, 'label': label, 'reason': reason}
