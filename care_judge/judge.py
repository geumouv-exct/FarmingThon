"""최종 판정 judge 와 긴급 정렬 sort_urgent (표준 라이브러리만 사용, AI 호출 없음).

단계 순서와 문구는 모두 이 파일 맨 위 상수다. 최종 단계 규칙은 final_level 한 곳만 고치면 바뀐다.
"""
from datetime import date, timedelta

from .care_judge import urgent_help

LEVELS = ["정상", "관심", "주의", "긴급"]                    # 단계 크기 순서
NAMES = ["통증", "식사", "복약", "대화", "우울도", "기타"]     # 항목별에 담는 순서
GROUP = {"통증": 0, "식사": 1, "복약": 1, "대화": 1, "우울도": 2, "기타": 3}   # 문제항목 정렬 묶음
SIGNAL_KEYS = ["식사", "복약", "사람 만남", "통증", "위험 발언"]
PAIN_CUTS = (4, 6, 9)            # 통증이 이 점수 이상이면 단계가 한 칸씩 오름 (0~3 정상, 4~5 관심, 6~8 주의, 9~10 긴급)
PAIN_FOLLOW = (4, 8)             # 이 범위면 후속질문
FOLLOW_UP = "케어매니저 연결이 필요하신가요?"
NO_RESPONSE_URGENT = 2           # 연속무응답이 이 값 이상이면 기타 긴급
SELF_RISK = ("emergency", "self_harm")
PAIN_UNREADABLE = "통증 답을 알아듣지 못함"   # 통증 답은 했는데 점수를 못 읽었을 때 관심으로 넣는 근거
EMOTION_KO = {"happy": "기쁨", "calm": "평온", "sad": "슬픔", "angry": "분노"}
VOICE_FAIL = "음성 분석 불가"
ONE_DAY = timedelta(days=1)


def final_level(items):
    """항목별 리스트로 최종 단계를 정한다. 지금은 가장 높은 단계(임시 규칙). 비면 정상."""
    return max((i["단계"] for i in items), key=LEVELS.index, default=LEVELS[0])


def to_date(s):
    try:
        return date.fromisoformat(s)
    except (TypeError, ValueError):
        raise ValueError(f"날짜를 읽을 수 없습니다: {s!r}") from None


def flag(v):
    """True, False 또는 0, 1(SQLite 등)을 bool 로. 그 밖(None, 다른 값)은 None."""
    return v if isinstance(v, bool) else bool(v) if type(v) is int and v in (0, 1) else None


def streak(rows, day, key):
    """오늘 전날부터 거꾸로 key 값이 False(또는 0)인 날이 며칠 이어지는지. 기록이 없거나 None, True 인 날에서 멈춤."""
    n, d = 0, day - ONE_DAY
    while d in rows and flag(rows[d].get(key)) is False:
        n, d = n + 1, d - ONE_DAY
    return n


def days(n, what):
    return f"오늘 {what}" if n == 1 else f"{n}일 연속 {what}"


def judge(signals, emotion, today, history):
    if not isinstance(signals, dict) or any(not isinstance(signals.get(k), dict) for k in SIGNAL_KEYS):
        raise ValueError("signals 에 " + ", ".join(SIGNAL_KEYS) + " 다섯 칸이 모두 있어야 합니다")
    if not isinstance(today, dict) or not today.get("어르신ID") or not today.get("날짜"):
        raise ValueError("today 에 어르신ID 와 날짜가 있어야 합니다")
    if emotion is not None and not isinstance(emotion, dict):
        raise ValueError("emotion 은 dict 또는 None 이어야 합니다")
    day = to_date(today["날짜"])
    nr = today.get("연속무응답")
    nr = 0 if nr is None else nr
    if type(nr) is not int or nr < 0:
        raise ValueError("연속무응답은 0 이상 정수여야 합니다")
    sos_button = today.get("SOS버튼")
    sos_button = False if sos_button is None else flag(sos_button)       # True, False, 1, 0 만 받음
    if sos_button is None:
        raise ValueError("SOS버튼은 True 또는 False 여야 합니다")
    rows, bad_rows = {}, []                          # 날짜별 기록. 오늘 이후는 버리고 같은 날짜는 뒤 줄이 이김
    for h in history or []:                          # dict 가 아니거나 날짜를 못 읽는 줄은 건너뛰고 확인필요에 적음
        try:
            if not isinstance(h, dict):
                raise ValueError
            d = to_date(h.get("날짜"))
        except ValueError:
            bad_rows.append(f"기록 날짜 오류: {h.get('날짜') if isinstance(h, dict) else h}")
            continue
        if d < day:
            rows[d] = h

    by, check = {}, []

    def add(name, level, why):
        by[name] = {"항목": name, "단계": level, "근거": why}

    def read(name):
        """칸의 detail. unknown 이면 None(판정에서 뺌). 확인필요 대상이면 목록에 넣음(위험 발언 unknown 은 언급 없음이라 제외)."""
        s = signals[name]
        if s.get("needsCheck") or (s.get("value") == "unknown" and name != "위험 발언"):
            check.append(f"{name}: {s.get('reason')}")
        return None if s.get("value") == "unknown" else s.get("detail")

    # 우울도: DL.py 의 risk_level 을 그대로 씀
    count = emotion.get("valid_count") if emotion else None     # 없으면 risk_level 이 있는지로 봄
    if count is not None and type(count) is not int:
        raise ValueError("emotion valid_count 는 정수여야 합니다")
    usable = bool(emotion) and (count != 0 if count is not None else "risk_level" in emotion)
    if usable:
        if emotion.get("risk_level") not in LEVELS:
            raise ValueError(f"emotion risk_level 은 {LEVELS} 중 하나여야 합니다: {emotion.get('risk_level')!r}")
        add("우울도", emotion["risk_level"], emotion.get("reason"))
    else:
        check.append(VOICE_FAIL)
    check += bad_rows
    score = emotion.get("depression_score") if usable else None
    pct = emotion.get("mean_percentages") if usable else None

    meals = read("식사")
    if meals is not None:
        add("식사", LEVELS[min(meals, 3)], f"{meals}끼 거르심" if meals else "끼니를 모두 챙겨 드심")

    missed = None
    if signals["복약"].get("value") == "normal":      # 처방약 없음
        add("복약", LEVELS[0], "처방약 없음")
    elif (missed := read("복약")) is not None:
        # The app may already know the duration from the answer and prior calls.
        n = max(1 + streak(rows, day, "약먹음"), today.get("약빠뜨린날", 0)) if missed else 0
        add("복약", LEVELS[min(n, 3)], days(n, "약을 빠뜨리심") if n else "약을 챙겨 드심")

    talked = read("사람 만남")
    if talked is not None:
        n = 0 if talked else max(1 + streak(rows, day, "대화함"), today.get("대화없는날", 0))
        add("대화", LEVELS[min(n, 3)], days(n, "아무와도 이야기하지 않으심") if n else "오늘 이야기를 나누심")

    pain = read("통증")
    if pain is not None:
        add("통증", LEVELS[sum(pain >= c for c in PAIN_CUTS)], f"통증 {pain}점")
    elif signals["통증"].get("quote") or signals["통증"].get("answered"):  # 원문을 보관하지 않는 통화도 지원
        add("통증", LEVELS[1], PAIN_UNREADABLE)

    why = []                                          # 기타: (단계, 이유)
    if sos_button:
        why.append((LEVELS[3], "SOS 버튼을 누르심"))
    if nr >= NO_RESPONSE_URGENT:
        why.append((LEVELS[3], f"{nr}회 연속 전화를 받지 않으심"))
    risk = signals["위험 발언"]
    read("위험 발언")
    if risk.get("value") == "bad":
        quote = f": '{risk['quote']}'" if risk.get("quote") else ""
        if risk.get("detail") in SELF_RISK and not risk.get("needsCheck"):
            why.append((LEVELS[3], "위험 표현 확인" + quote))
        elif risk.get("detail") == "help":
            why.append((LEVELS[3 if urgent_help(risk.get("quote")) else 2], "도움 요청" + quote))   # 살려줘, 119 불러줘 는 긴급
        else:
            why.append((LEVELS[2], "위험 표현 후보, 확인 필요" + quote))
    if why:
        add("기타", max((lv for lv, _ in why), key=LEVELS.index), ", ".join(t for _, t in why))

    items = [by[n] for n in NAMES if n in by]
    level = final_level(items)
    sos = any(i["항목"] in ("통증", "기타") and i["단계"] == LEVELS[3] for i in items)
    follow = FOLLOW_UP if pain is not None and PAIN_FOLLOW[0] <= pain <= PAIN_FOLLOW[1] and not sos else None
    problems = sorted((dict(i) for i in items if i["단계"] != LEVELS[0]),
                      key=lambda i: (GROUP[i["항목"]], -LEVELS.index(i["단계"])))
    return {
        "어르신ID": today["어르신ID"], "날짜": today["날짜"], "최종단계": level, "SOS": sos, "후속질문": follow,
        "우울도": score,
        "4감정": {ko: pct.get(en) for en, ko in EMOTION_KO.items()} if pct else None,
        "항목별": items, "문제항목": problems, "확인필요": check,
        "저장용": {"날짜": today["날짜"],
                "약먹음": None if missed is None else not missed,
                "대화함": talked, "우울도": score},
    }


def sort_urgent(results):
    """최종단계가 긴급인 결과만 골라 정렬한 새 리스트. 통증 긴급, 정서(식사 복약 대화) 긴급 개수, 우울도 긴급, 어르신ID 순."""
    def key(r):
        hot = {i["항목"] for i in r["항목별"] if i["단계"] == LEVELS[3]}
        return ("통증" not in hot, -len(hot & {"식사", "복약", "대화"}), "우울도" not in hot, r["어르신ID"])
    return sorted((r for r in results if r["최종단계"] == LEVELS[3]), key=key)
