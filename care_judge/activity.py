"""활동범위 점수: 설문 5문항 답을 0~100점으로 바꾼다. 표준 라이브러리만 쓴다."""
from decimal import Decimal
from fractions import Fraction
from math import floor

# 배점표: 항목별 만점. 숫자만 바꾸면 된다(합계가 100이 아니어도 100점 만점으로 환산한다).
MAX = {"식사": 20, "복약": 20, "대화": 20, "통증": 20, "우울도": 20}

# 항목: (입력 키, 입력 최대값, 최대값 초과를 최대값으로 볼지, 정수만 받을지)
ITEMS = {
    "식사": ("거른끼니", 3, False, True),
    "복약": ("약빠뜨린날", 3, True, True),
    "대화": ("대화없는날", 3, True, True),
    "통증": ("통증", 10, False, True),
    "우울도": ("우울도", 100, False, False),
}

# 점수 구간: (하한, 이름). 위에서부터 처음 맞는 구간.
BANDS = [(70, "70 이상"), (40, "40~69"), (0, "39 이하")]
RECOMMEND = {
    "70 이상": "나들이, 경로당 프로그램 등 바깥 활동 추천",
    "40~69": "가벼운 산책, 식사 모임, 말벗 추천",
    "39 이하": "식사 지원, 병원 동행, 방문 돌봄 상담 추천",
}

# 근거 문구. {v} 는 입력값, {s} 는 항목 점수.
REASON = {
    "식사": "{v}끼 거름",
    "복약": "{v}일 약 빠뜨림",
    "대화": "{v}일 이야기 안 함",
    "통증": "{v}점",
    "우울도": "{v}",
}
# 입력이 최대값(3)을 넘으면 원래 값은 적지 않는다.
REASON_OVER = {"복약": "{top}일 이상 약 빠뜨림", "대화": "{top}일 이상 이야기 안 함"}


def _half_up(x: Fraction, places: int) -> Fraction:
    # 정확한 분수 그대로 한 번만 사사오입한다(round() 는 짝수 반올림이라 안 씀). x 는 0 이상.
    return Fraction(floor(x * 10**places + Fraction(1, 2)), 10**places)


def _plain(v) -> str:
    # 지수 표기 없이 적는다: 32 -> "32", 32.25 -> "32.25", 1e-9 -> "0.000000001"
    return format(Decimal(str(v)).normalize(), "f")


def _check(name, v, integer_only):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise ValueError(f"{name}: 숫자가 아닌 값입니다 ({v!r})")
    if isinstance(v, float):
        if v != v or v in (float("inf"), float("-inf")):
            raise ValueError(f"{name}: NaN 이나 무한대는 쓸 수 없습니다")
        if integer_only:
            raise ValueError(f"{name}: 정수만 쓸 수 있습니다 ({v!r})")
    if v < 0:
        raise ValueError(f"{name}: 0보다 작을 수 없습니다 ({v!r})")


def activity_score(answers: dict) -> dict:
    if not isinstance(answers, dict):
        raise ValueError("answers 는 dict 여야 합니다")
    known = {key for key, *_ in ITEMS.values()}
    extra = [k for k in answers if k not in known]
    if extra:
        raise ValueError(f"알 수 없는 항목입니다: {extra}")

    scores, shown, used, missing = {}, {}, {}, []
    for item, (key, top, cap, integer_only) in ITEMS.items():
        v = answers.get(key)
        if v is None:
            missing.append(item)
            continue
        _check(key, v, integer_only)
        if v > top and not cap:
            raise ValueError(f"{key}: 0~{top} 범위를 벗어났습니다 ({v!r})")
        used[item] = v
        x = Fraction(str(min(v, top)))  # str 을 거쳐 0.1 같은 값도 소수 그대로 계산
        scores[item] = MAX[item] * (top - x) / top
    if not scores:
        raise ValueError("값이 있는 항목이 하나도 없습니다")

    total = sum(scores.values()) * 100 / sum(MAX[i] for i in scores)  # 반올림 전 값으로 합산, 100점 만점 환산
    point = int(_half_up(total, 0))
    band = next(name for low, name in BANDS if point >= low)

    per_item = {i: float(_half_up(s, 1)) for i, s in scores.items()}
    reasons = []
    for item, s in scores.items():
        if s == MAX[item]:
            continue
        v = used[item]
        top = ITEMS[item][1]
        if ITEMS[item][2] and v > top:
            text = REASON_OVER[item].format(top=top)
        else:
            text = REASON[item].format(v=_plain(v))
        reasons.append(f"{item}: {text} → {per_item[item]}점")
    if missing:
        reasons.append(f"{', '.join(missing)}: 값 없음, 나머지 {len(scores)}개 항목으로 100점 만점 환산")
    return {"점수": point, "구간": band, "항목별": per_item, "근거": reasons}


if __name__ == "__main__":
    import json
    print(json.dumps(activity_score({"거른끼니": 1, "약빠뜨린날": 0, "대화없는날": 2, "통증": 6, "우울도": 32}), ensure_ascii=False, indent=1))
