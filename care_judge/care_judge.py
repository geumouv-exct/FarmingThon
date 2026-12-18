"""통화 글(STT)에서 생활 신호 10가지를 키워드 사전과 부정문 규칙으로 뽑는다 (표준 라이브러리만 사용).

키워드 사전과 부정 표현은 모두 이 파일 맨 위 상수다. 팀이 여기만 고치면 된다.
"""
import re

SIGNALS = ["식사", "수면", "통증", "기력", "기분", "외출", "사람 만남", "복약", "기억 혼란", "위험 발언"]
NO_MENTION = "통화에서 언급 없음"

# ---------- 사투리 치환표: 짧게 유지. (정규식, 바꿀 말). 비교할 때만 바꾸고 quote 는 원문 그대로 ----------
DIALECT = [(r"묵(?=[었고다는지어])", "먹"),        # 안 묵었다 -> 안 먹었다
           (r"고 ?잡(?=[다어네구])", "고 싶"),     # 죽고 잡다 -> 죽고 싶다
           (r"(?<=어)[삐뿌](?=[고라])", "버리")]   # 죽어삐고 -> 죽어버리고

# ---------- 부정 표현과 애매한 표현 ----------
NEG = r"않|안 |없|아니|못"            # 키워드에 바로 붙은 부정(연결어미 서/는데/고 등 앞까지만 봄)
CONNECT = r"서|는데|은데|ㄴ데|고|며|지만|니까|면서|근데|그런데|,"
HEDGE = r"좀(?! ?전)|조금(?! 전)|약간|살짝"      # 약한 표현(키워드 바로 앞 5글자와 키워드 안에서만 봄). "조금 전"은 제외
PAST = r"예전|옛날|작년|어제|그저께|지난|었었|았었|졌었|아팠|했었|(?<![금까]\s)전에"  # 과거 회상(문장 어디든). "방금 전에, 조금 전에"는 제외
MEDIA = r"티비|텔레비전|뉴스|드라마|영화|라디오|옆집|앞집|들었|하더라|던데"   # 남 이야기, 매체
FIGURE = r"생각하면|생각하니|생각만|자식|마음이|마음은"                      # 비유
IDIOM = r"숨 ?차게|개운|쓰러져 가는|자빠지면|빨래|웃었|웃다|큰일이지"        # 위험 단어가 들어간 일상 표현

# ---------- 위험 발언 사전: 확실 표현(SURE) 과 문장에 있으면 최소 확인 필요(WEAK) 두 단계 ----------
_H = r"(?:(?:좀|조금|약간|살짝) ?)?"
EMERGENCY = (r"숨(?:이|을)? ?" + _H + r"(?:안 ?쉬|못 ?쉬|차|가[빠쁘])|숨.{0,6}막|숨.{0,4}(?:안|못) ?쉬|숨.{0,3}쉴 수(?:가)? ?없|숨.{0,5}(?:힘들|어려)"
             r"|가슴(?:(?!안\s*아).){0,6}(?:아[파프팠]|쑤|뻐근|콕콕|저리|결리|짓눌|뜨끔)"
             r"|가슴(?:이|을)? ?" + _H + r"(?:조여|조이|답답)|가슴 ?통증|쥐어짜|가슴.{0,6}찢어질"
             r"|(?:넘어|엎어|자빠|미끄러|쓰러|주저앉|바닥).{0,10}(?:못|안) ?일어|일어날 수(?:가)? ?없"
             r"|쓰러(?:져|졌)|자빠(?:지|졌)|엎어졌|기절|(?:정신|의식)(?:을)? ?잃|실신")
WEAK_EMERG = r"(?<![한목])숨|한숨 ?쉬|가슴|쓰러|엎어|자빠|넘어(?:졌|져|질|지)|어지러"
SELF_HARM = r"죽고 ?싶|죽어 ?버리|목숨(?:을)? ?끊|자살|살고 ?싶지 ?가? ?않|사라지고 ?싶|살기 ?싫"
SELF_WEAK = r"죽었으면|죽는 게 (?:나|낫)|죽어 ?버릴|그만 ?살|살아서 ?뭐|살아 ?뭐|죽어야|죽(?:고|어|는|었|겠)"
HELP = r"도움.{0,4}필요|도와\s*(?:주|줘)|연락.{0,4}주|살려\s*(?:줘|주)|(?<!\d)119(?!\d)(?![번원년호])"   # 119번 버스, 1190원, 2119년은 제외
# 도움 요청 중 긴급(기타 긴급 + SOS)으로 올리는 말: 살려줘, 119 를 부르라는 말, "119" 만 답한 경우. 과거 표지(PAST)가 있으면 긴급이 아니라 주의
HELP_URGENT = r"살려\s*(?:줘|주)|^\s*119\W*$|(?<!\d)119(?!\d)(?![번원년호]).{0,6}(?:불러|부르|전화|연락|좀)"
# Q5 에 섞인 척도 말("10점 만점에", "0에서 10 중에")은 점수가 아니라 지우고 읽는다
SCALE = (r"(?:0|1|영|공|일)\s*점?\s*(?:에서|부터)\s*(?:10|십|열)\s*점?\s*(?:중에?|사이에?|까지)?"
         r"|(?:10|십|열)\s*점\s*(?:만점|중)(?:에서|에)?|(?:10|십|열)\s*만점(?:에서|에)?")

# ---------- 자유 대화 신호 사전: 신호 -> (나쁨 정규식, 좋음 정규식). 나쁨을 먼저 검사 ----------
KEYWORDS = {
    "수면": (r"잠(?:을|이)? ?(?:통 ?)?(?:못|안|잘 못|잘 안)|못 ?(?:잤|주무)|뒤척|불면|뜬눈|설쳤",
             r"잘 ?(?:잤|주무)|푹 ?(?:잤|주무)|잠을 잘"),
    "기력": (r"기운.{0,6}없|기력(?:이|도)? ?없|힘(?:이|도)? ?없|힘들|축 처",
             r"기운(?:이|도)? ?(?:있|나|넘|좋)|힘(?:이|도)? ?(?:나|넘)|튼튼"),
    "기분": (r"우울|슬프|슬퍼|외로|쓸쓸|재미(?:가)? ?없|눈물|기분(?:이|도)? ?(?:안 좋|별로|좋지 않|나쁘)",
             r"기분(?:이|도)? ?(?:좋|괜찮)|즐거|행복|기뻐"),
    "외출": (r"밖에 (?:안|못) ?나|(?:안|못) ?(?:나갔|갔)|집에만|나가지(?:도)? ?(?:않|못)",
             r"나갔|산책|걸었|다녀왔|경로당|시장에 갔|마트"),
    "기억 혼란": (r"깜빡깜빡|기억이 (?:안|잘 안) ?나|여기가 어디|누군지 모르|날짜를 모르|까먹", None),
}

# ---------- 질문 답변 사전 ----------
MEAL_NEG = r"(?<![가-힣])안\s*(?:먹|드|챙|했)|못\s*(?:먹|드|챙)|않|걸렀|거르|굶|건너뛰|생략|입맛이 없|식욕이 없|먹기 싫"
MEAL_ALL_NEG = (r"하나도 ?(?:안|못)|전혀|굶|아무것도|(?:다|모두|전부) ?(?:안|못|걸렀|거르)"
                r"|(?<![가-힣])안\s*먹|못\s*먹")
MEAL_DBL = (r"(?:안|못) ?먹은\s*(?:날|적|건|게|거|일)\S{0,3}\s*(?:없|아니)|(?:안|못) ?먹을 수(?:가)? ?있나|안 ?남기고")
MEAL_POS = r"다 ?(?:먹|챙|드)|잘 ?(?:먹|챙|드)|챙겨 ?(?:먹|드)|세 ?끼|모두 ?(?:먹|챙)|전부 ?(?:먹|챙)"
MED_NONE = r"약\s*(?:은|이)?\s*없|처방.{0,4}없"
MED_MISS = r"깜빡|안 ?먹|못 ?먹|빠뜨|빠트|잊"
MED_DBL = r"(?:안 ?먹은|못 ?먹은|잊은|빠뜨린|빠트린|깜빡한)\s*적(?:이|은)?\s*(?:한 ?번도\s*)?없"  # 이중부정은 먹은 것
MED_OK = r"먹었|드셨|챙겼|복용했"
TALK_PERSON = r"(?:누가|아들|딸|며느리|사위|복지사|이웃|손주|손자|친구|친척|동생|형|언니|오빠|할머니|할아버지|사람|자식|센터).{0,8}왔(?:어|다|었|네)"  # 사람 주어가 있을 때만
TALK_NEGV = r"[안못] ?(?:주|줘|와|왔|했|만났|받)"    # "안 왔어" 의 왔어가 "왔어(만났다)"로 읽히지 않게 지울 때도 씀
TALK_NO = r"아무도|혼자|없|" + TALK_NEGV
TALK_YES = (r"통화(?:를)? ?했|만났|이야기(?:를)? ?했|얘기(?:를)? ?했|왔다 ?갔|" + TALK_PERSON
            + r"|전화(?:가|를)? ?(?:왔|했)|말씀 나눴|들렀|찾아|연락.{0,6}(?:왔|주)")
PAIN_WORD = r"아[프파픈]|쑤|결리|통증|저리|뻐근"
NO_PAIN = r"안 ?아[프파]|아프지 ?(?:는|도)? ?않|아픈 ?(?:데|곳|덴)\S{0,2} ?없|통증(?:이|은)? ?없|하나도 ?안|괜찮|멀쩡|전혀 ?안"
NO_PAIN_BARE = r"^\s*(?:아니|없)|(?<!수)\s없(?:어|습|다|네)"                    # Q4 에서 아프다는 말 없이 이렇게만 답하면 통증 0
DBL_NEG = r"안 ?아픈|안 ?괜찮|괜찮지 ?않"      # "안 아픈 데가 없어" 같은 이중부정은 확인 필요
PAIN_NORMAL_MAX, PAIN_ATTENTION_MAX = 3, 5   # 0~3 good, 4~5 normal, 6 이상 bad
NUMS = {"영": 0, "공": 0, "하나": 1, "한": 1, "일": 1, "둘": 2, "두": 2, "이": 2, "셋": 3, "세": 3, "삼": 3,
        "넷": 4, "네": 4, "사": 4, "다섯": 5, "오": 5, "여섯": 6, "육": 6, "일곱": 7, "칠": 7,
        "여덟": 8, "팔": 8, "아홉": 9, "구": 9, "열": 10, "십": 10}
# 이/사/네/일/오/구/한 은 "점"이 붙을 때만 숫자로 봄("이 정도", "이요", "네"는 숫자가 아님)
NUM_RE = re.compile(r"(?<![가-힣\d])(?:([일이삼사오육칠팔구십])([일이삼사오육칠팔구])(?=\s*(?:점|쯤|정도))|(\d+|하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열|[영공두세삼육칠팔십])"
                    r"(?=\s*(?:점|쯤|정도|이요|이에요|예요|요|입니다|돼|$|[,.!?])|\s+(?=\d|하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열))|([이사네일오구한])(?=\s*점))")   # 맨 앞은 "칠팔 점", "팔구 점" 처럼 붙은 한 글자 수사 두 개(범위 말)


# ---------- 작은 도구 ----------
def sentences(*texts):
    return [s.strip() for t in texts for s in re.split(r"[.?!\n]+", t) if s.strip()]


def norm(s):
    """사투리를 표준말로 바꿔 비교용 글을 만든다(quote 에는 원문을 쓴다)."""
    for a, b in DIALECT:
        s = re.sub(a, b, s)
    return s


def negated(s, m):
    """키워드에 바로 붙은 부정(연결어미 앞까지, 6글자 안)이거나 바로 앞에 안/못이 붙으면 True."""
    after = re.split(CONNECT, s[m.end():])[0][:6]
    return bool(re.search(NEG, after) or re.search(r"[안못]\s*$", s[:m.start()]))


def num(x):
    return int(x) if x.isdigit() else NUMS[x]


def sig(value="unknown", detail=None, quote=None, check=False, reason=NO_MENTION):
    return {"value": value, "detail": detail, "quote": quote, "needsCheck": check, "reason": reason}


def unclear(quote, what):
    return sig("unknown", None, quote, True, f"{what} 답변을 알아듣지 못해 확인 필요")


# ---------- 질문 해석 (입력은 norm 을 거친 글) ----------
def parse_meals(t):
    """(거른 끼니 수 0~3 또는 None, 확인 필요 여부)."""
    dbl = bool(re.search(MEAL_DBL, t))
    t = re.sub(MEAL_DBL, "", t)                       # "안 먹은 날이 없지" 같은 이중부정은 부정으로 세지 않음
    parts = re.split(r"(아침|점심|저녁)", t)
    meals, tails = parts[1::2], parts[2::2]
    blank = lambda x: re.fullmatch(r"[\s,와과랑도은는을를이가에하고및]*", x)
    for i in range(len(tails) - 2, -1, -1):          # 끼니만 나열된 칸은 뒤 서술을 이어받음
        if blank(tails[i]):
            tails[i] = tails[i + 1]
    for i in range(1, len(tails)):                   # 뒤에 서술이 없으면("점심도 저녁도") 앞 서술을 이어받음
        if blank(tails[i]):
            tails[i] = tails[i - 1]
    if tails:
        neg = [bool(re.search(MEAL_NEG, x)) for x in tails]
        if any(re.match(r"\s*밖에", x) or (re.match(r"\s*만", x) and not re.search(MEAL_NEG, x)) for x in tails):
            eaten = {m for m, n, x in zip(meals, neg, tails) if n == bool(re.match(r"\s*밖에", x))}   # "아침만 먹었어"
            return (3 - len(eaten) if eaten else 3), False
        return min(3, sum(neg)), False
    m = re.search(r"(\d|하나|한|둘|두|셋|세)\s*끼\s*(?:를|은)?\s*(?:다|모두|전부)?\s*(?:안|못|걸렀|거르|굶|건너)", t)
    if m:
        return min(3, num(m.group(1))), False
    if re.search(MEAL_ALL_NEG, t):
        return 3, False
    m = re.search(r"(\d|하나|한|둘|두|셋|세)\s*끼\s*(?:만|밖에)?\s*(?:다|모두|전부)?\s*(?:먹|드|챙)", t)
    if m and num(m.group(1)) < 3:                    # "한 끼만 먹었어" = 2끼 거름, 먹은 수를 말했으니 확인 필요
        return 3 - num(m.group(1)), True
    if re.search(MEAL_POS, t):
        return 0, False
    return (0, True) if dbl else (None, False)    # 이중부정만 있으면 0끼로 보되 확인 필요


def urgent_help(quote):
    """도움 요청 문장이 긴급(살려줘, 119 불러줘 등)인지. 과거 표지가 있으면 아님."""
    q = norm(quote or "")
    return bool(re.search(HELP_URGENT, q)) and not re.search(PAST, q)


def parse_pain(q4, q5):
    """(점수 또는 None, 숫자가 여럿이라 확인이 필요한지). 숫자가 여럿이면 가장 큰 숫자를 쓴다(긴급을 놓치지 않으려고)."""
    t = re.sub(r"(?<![가-힣])(?:네|예)\s*[,.!]", "", re.sub(SCALE, " ", q5 or ""))   # "네, 일곱" 의 네는 대답이지 숫자 4가 아님
    one = re.fullmatch(r"\s*([영공삼오육칠팔구십일한두세])\s*(?:이?요|이에요|예요|입니다)?\s*", t)   # 답 전체가 한 글자 수사
    ns = [num(one.group(1))] if one else []
    for m in ([] if one else NUM_RE.finditer(t)):
        ns += [num(m.group(1)), num(m.group(2))] if m.group(1) else [num(m.group(3) or m.group(4))]
    if ns:
        return (max(ns) if 0 <= max(ns) <= 10 else None), len(ns) > 1
    all_t = (q4 or "") + " " + t
    if re.search(DBL_NEG, all_t):
        return None, False
    if re.search(NO_PAIN, all_t):                    # 없다고 한 뒤에 쑤신다는 말이 또 나오면 확인 필요
        return (None if re.search(PAIN_WORD, re.sub(NO_PAIN, "", all_t)) else 0), False
    if re.search(PAIN_WORD, all_t):                  # 아프다는 말은 있는데 숫자가 없음
        return None, False
    return (0, False) if re.search(NO_PAIN_BARE, q4 or "") else (None, False)


def find_urgent(items):
    """items: [(문장, 질문키 또는 None)] -> [{kind, sure, quote}]. 응급, 자해, 도움 요청.

    2단 구조: 확실 표현이고 부정, 회상, 비유 표지가 없으면 sure=True.
    위험 키워드가 문장 어디에든 있으면 최소 sure=False(확인 필요). 무시는 부정이 키워드에 바로 붙은 응급 표현뿐.
    """
    out = []
    for s, key in items:
        n = norm(s)
        ctx = bool(re.search("|".join((PAST, MEDIA, FIGURE, IDIOM)), n))
        for kind, strong, weak in (("emergency", EMERGENCY, WEAK_EMERG), ("self_harm", SELF_HARM, SELF_WEAK)):
            sure = unsure = False
            blocked = []                                   # 부정이 바로 붙어 무시한 키워드 자리
            for m in re.finditer(strong, n):               # 첫 매치가 부정이어도 다른 매치를 모두 본다
                if negated(n, m):
                    if kind == "emergency":
                        blocked.append(m.span())
                    else:
                        unsure = True                      # 자해는 부정이어도 확인 필요
                elif ctx or re.search(HEDGE, n[max(0, m.start() - 5):m.end()]):
                    unsure = True
                else:
                    sure = True
            for m in re.finditer(weak, n):
                if not negated(n, m) and not any(a < m.end() and m.start() < b for a, b in blocked):
                    unsure = True
            if sure or unsure:
                out.append({"kind": kind, "sure": sure, "quote": s})
        if key != "Q3" and re.search(HELP, n):             # Q3 는 "복지사님이 도와주러 왔어" 같은 답이라 제외
            out.append({"kind": "help", "sure": False, "quote": s})
    return out


def scan(sents, name):
    bad, good = KEYWORDS[name]
    for value, pat in (("bad", bad), ("good", good)):
        for s in sents if pat else []:
            n = norm(s)
            m = re.search(pat, n)
            if m and not negated(n, m):
                return value, s
    return "unknown", None


# ---------- 공개 함수 ----------
def extract_signals(answers: dict | None = None, free_text: str | None = None) -> dict:
    """생활 신호 10가지를 {신호: {value, detail, quote, needsCheck, reason}} 로 돌려준다."""
    ans = {k: str(v).strip() for k, v in answers.items() if v is not None} if isinstance(answers, dict) else {}
    free = free_text if isinstance(free_text, str) else ""
    low = {k: norm(v) for k, v in ans.items()}         # 비교용(사투리 치환). quote 는 ans 원문
    out = {n: sig() for n in SIGNALS}

    q = ans.get("Q1")
    if q:
        n, chk = parse_meals(low["Q1"])
        out["식사"] = unclear(q, "식사") if n is None else sig(
            ["good", "normal", "bad", "bad"][n], n, q, chk,
            f"어르신이 오늘 {n}끼를 거르셨다고 말씀하심" + (", 먹은 끼니 수만 말씀하셔서 확인 필요" if chk else ""))
    q = ans.get("Q2")
    if q:
        m = low["Q2"]
        if re.search(MED_DBL, m):
            out["복약"] = sig("good", False, q, False, "오늘 약을 챙기셨다고 말씀하심")
        elif re.search(MED_MISS, m):
            out["복약"] = sig("bad", True, q, False, "오늘 약을 빠뜨리셨다고 말씀하심")
        elif re.search(MED_NONE, m):
            out["복약"] = sig("normal", False, q, False, "처방약이 없다고 말씀하심")
        elif re.search(MED_OK, m):
            out["복약"] = sig("good", False, q, False, "오늘 약을 챙기셨다고 말씀하심")
        else:
            out["복약"] = unclear(q, "복약")
    q = ans.get("Q3")
    if q:
        m = low["Q3"]
        no, yes = re.search(TALK_NO, m), re.search(TALK_YES, re.sub(TALK_NEGV, "", m))
        if yes:                                        # 이야기했다는 말이 있으면 good, 부정도 섞였으면 확인 필요
            out["사람 만남"] = sig("good", True, q, bool(no), "오늘 누군가와 이야기하셨다고 말씀하심"
                               + (", 안 했다는 말도 섞여 있어 확인 필요" if no else ""))
        elif no:
            out["사람 만남"] = sig("bad", False, q, False, "오늘 아무와도 이야기하지 않으셨다고 말씀하심")
        else:
            out["사람 만남"] = unclear(q, "대화 여부")
    if ans.get("Q4") or ans.get("Q5"):
        q = " ".join(x for x in (ans.get("Q4"), ans.get("Q5")) if x)
        pn, multi = parse_pain(low.get("Q4"), low.get("Q5"))
        out["통증"] = unclear(q, "통증 점수") if pn is None else sig(
            "good" if pn <= PAIN_NORMAL_MAX else "normal" if pn <= PAIN_ATTENTION_MAX else "bad",
            pn, q, multi, f"어르신이 통증을 {pn}점이라고 말씀하심" + (", 숫자가 여러 개라 가장 큰 숫자를 씀, 확인 필요" if multi else ""))

    sents = sentences(*ans.values(), free)
    for name in KEYWORDS:
        v, s = scan(sents, name)
        if s:
            out[name] = sig(v, None, s, False, f"'{s}' 문장에서 {name} {'나쁨' if v == 'bad' else '좋음'} 표현이 확인됨")
    items = [(s, k) for k, v in ans.items() for s in sentences(v)] + [(s, None) for s in sentences(free)]
    found = sorted(find_urgent(items), key=lambda f: (not f["sure"], not (f["kind"] == "help" and urgent_help(f["quote"])), f["kind"] == "help"))   # 확실한 것, 긴급 도움 요청, 응급과 자해를 앞으로
    if found:
        f = found[0]
        out["위험 발언"] = sig("bad", f["kind"], f["quote"], not f["sure"],
                           "위험 표현이 확인됨" if f["sure"] else "위험 표현 후보가 있으나 애매해서 확인 필요")
    return out
