"""Korean phrase screening. Output is a routing signal, not a diagnosis."""
import re
from unicodedata import normalize

# Remove only the idiom, never the rest of a mixed statement.
_IDIOM = re.compile(
    r"(?:배고파|더워|추워|피곤해|졸려|심심해|웃겨|좋아|맛있어|바빠|힘들어|아파|보고싶어)"
    r"(?:서)?죽겠"
)
_SIGNAL = re.compile(
    r"죽(?:어버리)?고(?:도)?싶|죽을래|죽으려고|죽을생각|(?<![혼각])자(?:살|해)|극단적(?:인)?선택|목숨을?끊|스스로(?:를)?해치"
    r"|(?:삶|인생|모든걸|모든것|다)?(?:을|를)?끝내고싶"
    r"|사라지고싶|없어지고싶|살기가?싫|못살겠|그만살고|살이유가?없"
    r"|사는(?:게|것이|데)(?:아무(?:런)?)?의미(?:가|도)?(?:없|있나|있을까|있겠|일까|$)"
    r"|(?:빨리|먼저)가고싶|눈을?안떴으면|깨어나지않았으면"
    r"|짐(?:만|이)(?:된|되|됐|돼)|민폐만|오래살아서뭐|없어도아무도모[르를른]|혼자죽어도|다정리(?:하고|했)|마지막인사"
)
_NEGATION = re.compile(
    r"^(?:지(?:는|도)?않|진않|지말|지마(?:세요|요|라|$)"
    r"|(?:을|을까|할|하려는|하려고|하려던|고싶은|다는|은|은건|은게|은것|단|이라는|라는|을거란|을거라는)?"
    r"(?:생각|마음|의사|충동|계획|뜻|말|것|건|게)?(?:이|은|는|도|이란|이전혀|은전혀|이절대|은절대|을)?"
    r"(?:전혀|절대|하나도|더이상)?(?:없|아니|안해|안할|안하|안했|하지않|하지마))"
)
_PUBLIC_CONTEXT = re.compile(r"^(?:예방|방지|상담|관련|보도|뉴스|교육|기사|통계|방송|센터|률|율|자수|시도자)")
_REPORTED = re.compile(r"(?:친구|이웃|아들|딸|손자|손녀|남편|아내|동생|어머니|아버지|그사람|주인공)(?:이|가|은|는|도|께서).{0,14}$")
_ORDINARY_OBJECT = re.compile(
    r"(?:일|숙제|과제|업무|청소|공부|운동|통화|회의|대화|식사|게임|치료|여행|수업|드라마|방송|계약|설거지|집안일)"
    r"(?:은|는|을|를|이|가|도)?(?:이제|좀|어서|빨리|다|그만|오늘|얼른|일찍){0,4}$"
)
_DESTINATION = re.compile(r"(?:집|병원|약국|학교|시장|여행|고향|모임|교회|성당|경로당|화장실|서울|부산|어디|거기|직장|식당|복지관)(?:에|으로|로|부터|에좀|에가)?(?:좀|더|어서|나도|내가)?$")


def _ordinary(phrase, before, after):
    if _NEGATION.match(after) or (before.endswith('안') and phrase.startswith(('죽고', '살기'))):
        return True
    if phrase in ('자살', '자해', '극단적선택', '극단적인선택'):
        if re.match(r'(?:을|를)?(?:하고싶|하려하|생각하|시도하)(?:지(?:는|도)?않|진않|은(?:생각|마음)이?없)', after):
            return True
        if _PUBLIC_CONTEXT.match(after) or before.endswith(('자살예방', '뉴스에서', '기사에서')):
            return True
    if _REPORTED.search(before) and re.search(r'다고|대요|다더|라더|다며|했어요|했대|했어|한다네', after[:14]):
        return True
    if re.match(r'(?:다고|다는|단|이라는|라는)(?:말|표현|문구|대사|가사)(?:을|를|이|가)?(?:들|읽|봤|나|있|무슨|어떤|뜻)', after):
        return True
    if phrase.endswith('끝내고싶') and _ORDINARY_OBJECT.search(before):
        return True
    if phrase in ('빨리가고싶', '먼저가고싶'):
        return bool(_DESTINATION.search(before) or re.match(r'(?:어요|어|은데|다)?(?:집|병원|여행|고향)(?:에|으로)', after))
    if phrase in ('사라지고싶', '없어지고싶') and re.search(r'(?:감기|기침|통증|걱정|두통|얼룩)(?:이|가|은|는)?(?:빨리|얼른)?$', before):
        return True
    if phrase == '못살겠':
        return bool(re.search(r'(?:더워|추워|시끄러워|웃겨|귀여워|비싸|배고파|바빠|간지러워|장난때문에)(?:서|가지고)?$|(?:너|당신)때문에$', before))
    if phrase.startswith('다정리'):
        return bool(re.search(r'(?:집|방|짐|서류|빨래|사진|옷|책상|옷장|청소|부엌|일|자료|물건)(?:은|는|을|를|도)?(?:오늘|이제|전부)?$', before))
    if phrase == '마지막인사':
        return bool(re.search(r'졸업|퇴직|장례|퇴근|방송|공연|끝으로|행사', before))
    return False


def without_idioms(clause):
    return _IDIOM.sub('', re.sub(r'[\s“”‘’"\'·]+', '', clause))


def urgent_mood(text: str) -> bool:
    # STT spacing varies. Check exceptions per occurrence so one cannot mask a later signal.
    for clause in re.split(r'[.!?,;。！？…\n]|하지만|그런데|근데|그래도', normalize('NFC', text or '')):
        compact = without_idioms(clause)
        for match in _SIGNAL.finditer(compact):
            if not _ordinary(match[0], compact[:match.start()], compact[match.end():]):
                return True
    return False


_PHYSICAL = re.compile(
    r"숨(?:이|을)?(?:전혀|잘|갑자기)?(?:안쉬어|못쉬|쉴수가?없|쉬기(?:가)?(?:너무)?힘들|쉬어지지않)"
    r"|호흡곤란|가슴(?:이|을)?(?:갑자기|너무|심하게|쥐어짜듯|찢어지듯)+(?:아파|아프|아픕|아팠)"
    r"|의식(?:이|을)?(?:잃|없|흐려)|피가(?:계속)?(?:안멈|멈추지않)"
    r"|(?:한쪽|왼쪽|오른쪽)(?:팔|다리|몸)(?:이|에)?(?:갑자기)?(?:마비|힘이안들)"
)


def physical_alert(text):
    compact = re.sub(r'\s+', '', text or '')
    return any(not re.match(r'(?:은|는|이|가)?(?:없|아니|지않|진않|지않아|예방|교육|증상은없)', compact[m.end():])
               for m in _PHYSICAL.finditer(compact))
