"""복지서비스 추천. 문제 항목(judge 출력의 "문제항목")과 구 이름으로 서비스 최대 3개를 고른다.
AI 호출과 무작위가 없어서 같은 입력이면 항상 같은 결과가 나온다."""
import csv
from functools import lru_cache
from pathlib import Path

CSV_PATH = Path(__file__).resolve().parent.parent / "동행AI_추천서비스.csv"
LEVELS = ("관심", "주의", "긴급")
GROUP = {"통증": 0, "식사": 1, "복약": 1, "대화": 1, "우울도": 2}  # 육체, 정서, 목소리
CONNECT = ("바로연결", "예약중개", "안내")
MAX_PICK = 3


@lru_cache(maxsize=None)
def _load(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return tuple(csv.DictReader(f))


def _check(problems, region):
    if not isinstance(region, str) or not region.strip():
        raise ValueError("region 은 비어 있지 않은 글자여야 합니다")
    if problems is None:
        return []
    if not isinstance(problems, list):
        raise ValueError("problems 는 목록이어야 합니다")
    for p in problems:
        if not isinstance(p, dict):
            raise ValueError("problems 의 원소는 dict 여야 합니다")
        if not isinstance(p.get("항목"), str):
            raise ValueError("문제 항목에 '항목' 글자가 없습니다")
        if p.get("단계") not in LEVELS:
            raise ValueError(f"단계는 관심, 주의, 긴급 중 하나여야 합니다: {p.get('단계')!r}")
        sites = p.get("통증부위", [])
        if not isinstance(sites, list) or not all(isinstance(s, str) and s.strip() for s in sites):
            raise ValueError("통증부위는 부위 이름 목록이어야 합니다")
    return problems


def _sorted_problems(problems):
    best = {}
    for p in problems:
        name = p["항목"]
        # 기타와 5개 밖 항목은 건너뜀. 같은 항목이 여러 번이면 가장 센 단계, 같으면 처음 것
        if name in GROUP and (name not in best or LEVELS.index(p["단계"]) > LEVELS.index(best[name]["단계"])):
            best[name] = p
    out = [p for p in problems if best.get(p["항목"]) is p]
    # 육체 > 정서 > 목소리, 같은 순위 안에서는 긴급 > 주의 > 관심 (같으면 입력 순서)
    return sorted(out, key=lambda p: (GROUP[p["항목"]], -LEVELS.index(p["단계"])))


def _ranked(rows, problem, region):
    """현재 통화의 통증 부위와 지역에 맞는 서비스만 정렬한다."""
    name, level = problem["항목"], problem["단계"]
    sites = problem.get("통증부위", []) if name == "통증" else []
    order = CONNECT if level == "긴급" else ("예약중개", "안내", "바로연결")
    # A national-only lookup must not include Seoul when the address is unknown.
    where = ("전국",) if region == "전국" else (region, "서울시", "전국")
    hits = []
    for row in rows:
        if name not in row["항목"].split(",") or row["지역"] not in where or row["연결방식"] not in order:
            continue
        site = row["통증부위"]
        if name == "통증" and site != "공통" and site not in sites:
            continue
        hits.append(row)

    def priority(row):
        # 긴급 바로연결은 항상 먼저 유지한다. 나머지는 부위 일치, 공통 순이다.
        immediate = level == "긴급" and row["연결방식"] == "바로연결"
        return (not immediate, row["통증부위"] not in sites,
                order.index(row["연결방식"]), where.index(row["지역"]))

    return sorted(hits, key=priority)


def recommend(problems, region, csv_path=None):
    region = region.strip() if isinstance(region, str) else region
    problems = _check(problems, region)
    rows = _load(str(csv_path or CSV_PATH))
    queue = [(p, _ranked(rows, p, region)) for p in _sorted_problems(problems)]
    picked, ids = [], set()
    progress = True
    while len(picked) < MAX_PICK and progress:
        progress = False
        for p, cands in queue:
            if len(picked) == MAX_PICK:
                break
            r = next((c for c in cands if c["서비스ID"] not in ids), None)
            if r is None:
                continue
            ids.add(r["서비스ID"])
            progress = True
            why = p.get("근거") or f"{p['항목']} {p['단계']}"
            if p["항목"] == "통증" and p.get("통증부위"):
                site = r["통증부위"]
                label = "·".join(p["통증부위"]) if site == "공통" else site
                why = f"{label} {why}"
            picked.append({
                "서비스ID": r["서비스ID"], "서비스명": r["서비스명"], "항목": p["항목"],
                "신청방법": r["신청방법"], "문의처": r["문의처"], "링크": r["링크"],
                "연결방식": r["연결방식"], "자격확인": "저소득" in r["요약"],
                "이유": f"{why}. 추천 서비스: {r['서비스명']}",
            })
    return picked
