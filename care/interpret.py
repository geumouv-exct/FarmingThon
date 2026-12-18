"""Translate care_judge results without persisting quotes or reasons."""
import re
from datetime import datetime, timedelta, timezone

from care_judge import care_judge as suwon
from .mood import physical_alert, urgent_mood, without_idioms

LEVELS = ('normal', 'attention', 'warning', 'urgent')
KST = timezone(timedelta(hours=9))


def pain_reading(text):
    # Remove the scale before collecting answers, and never read 이요 as a trailing 2.
    t = re.sub(r'^.*?(?:만점에|중에(?:서)?|(?:0|영|공)\s*(?:점\s*)?(?:에서|부터)\s*(?:10|십|열)(?:\s*점)?(?:\s*사이)?(?:에|까지)?)', '', text)
    t = re.sub(r'^(?:통증은|한|약|지금은|한참|대략)(?=\s*[0-9일이삼사오육칠팔구십한두세네다여아열])', '', t.strip()).strip('.!? ')
    t = re.sub(r'(?<=[가-힣])(?=\d)', ' ', t)
    t = re.sub(r'(?<=점)(?:에서|부터|이나|하고|또는|~|∼)\s*', ' ', t)
    t = re.sub(r'^(?:지금은?|통증은?|약|정도는|점수는)\s*(?=.{1,3}점)', '', t)
    t = re.sub(r'아니(?:고|라|야|요)?\s*(?=\d|[일이삼사오육칠팔구십한두세네다여아열])', ' 아니 ', t)
    score, multi = suwon.parse_pain('', t)
    if multi:
        # A clearly stated correction supersedes the first number. Other ranges need confirmation.
        parts = re.split(r'아니(?:라|고|야|요)?|정정', t)
        if len(parts) > 1:
            corrected, more = suwon.parse_pain('', parts[-1].strip())
            if corrected is not None and not more:
                return corrected, True
        if score in (9, 10):
            return score, True
        return None, True
    return score, score is None


def pain_score(text):
    return pain_reading(text)[0]


def missed_days(s):
    if re.search(r'사흘|삼일|[3-9]일|\d{2,}일|일주일|나흘|닷새|엿새|이레', s):
        return 3
    return 2 if re.search(r'이틀|2일|이일', s) else 1


def answer(step, text, extracted):
    """Map typed details, never interpret the branch's 'normal' as our normal grade."""
    s = re.sub(r'\s+', '', suwon.norm(text)).strip('.!?')
    if not s or step not in (1, 2, 3):
        return None, False
    if s in ('네', '예', '응', '그럼요'):
        return 'normal', False
    if re.search(r'모르겠|기억이?안|기억나지않', s):
        return None, True
    if step == 1:
        item = extracted['식사']
        count = item['detail']
        if re.search(r'한끼도(?:못|안)|아무것도(?:못|안)|하루종일굶|(?:다|모두|전부)(?:걸렀|못먹|안먹|굶)', s):
            return 'urgent', False
        if count == 0 and not re.search(r'먹|식사했|챙|드셨|들었|했어요|묵', s):
            return None, True
        if count == 3 and not re.search(r'세끼|3끼|아침|점심|저녁|오늘|종일|전혀|다|모두|전부|아무|하나도', s):
            return None, True
        if count is not None:
            return LEVELS[count], item['needsCheck']
        return None, True
    if step == 2:
        med = extracted['복약']
        if re.search(r'빠뜨리지않|빠트리지않|빼먹지않|잊지않|거르지않|안빼먹|안거르', s) or re.search(suwon.MED_DBL, text):
            return 'normal', False
        if med['value'] == 'normal':
            return None, False  # No prescription. Not a missed dose.
        missed = med['detail'] is True or re.search(r'빼먹|먹지않|안챙|못챙|걸렀|복용하지않|복용[을은]?[안못]했|[안못]했|^아니', s)
        if re.search(r'어제.*오늘(?:은|도)?(?:약을?)?(?:먹었|챙겼|복용했)', s):
            return 'normal', True
        if not missed and (med['detail'] is False or re.search(r'먹었|챙겼|드셨', s)):
            return 'normal', False
    else:
        talk = extracted['사람 만남']
        if talk['detail'] is True or re.search(r'나눴|통화했|이야기했|얘기했|연락했', s):
            return 'normal', bool(talk['detail'] is True and talk['needsCheck'])
        # No visit does not establish that there was no phone conversation.
        missed = re.search(r'못했|안했|하지않|안나눴|못나눴|나누지않|연락이?없|대화가?없|통화가?없|^아니', s)
    return (LEVELS[missed_days(s)], False) if missed else (None, True)


def extract(step, text):
    return suwon.extract_signals({f'Q{step}': text} if 1 <= step <= 5 else {}, text if step in (0, 6) else '')


def emotional_grade(step, text):
    return answer(step, text, extract(step, text))[0]


_PAST = re.compile(r'어제|그저께|지난|옛날|작년|예전')
_REPORTED = re.compile(r'(?:친구|이웃|아들|딸|손자|손녀|남편|아내|어머니|아버지)(?:이|가|은|는).*(?:다고|대요|다더|했어)')
_HELP_CONTEXT = re.compile(
    r'지(?:는)?마|지말|말아|필요(?:가|는)?없|불렀|전화했|연락했|말고|지않|아니에요|'
    r'달라고했|달라했|주라고했|달라고하더|119(?:번)?버스|119에?전화번호'
)
_SPLIT = re.compile(r'[.!?,;。！？…\n]|하지만|그런데|근데|그래도|지만|(?=지금은|지금도|지금다시)')


def danger(text):
    # Evaluate clauses independently. A denial, quote or past event cannot cancel a later alert.
    normalized = re.sub(r'일\s*일\s*구(?=\s*(?:$|[.!?]|를|에|좀|불러|전화|연락))', '119', suwon.norm(text))
    distress = physical = review = False
    for clause in _SPLIT.split(normalized):
        phrase = without_idioms(clause)
        if not phrase:
            continue
        risks = suwon.find_urgent([(clause, None)])
        if '죽' not in phrase and '죽' in clause:
            risks = [risk for risk in risks if risk['kind'] != 'self_harm']
        if (re.search(suwon.MEDIA, clause) or _REPORTED.search(phrase)
                or (_PAST.search(phrase) and not re.search(r'지금|오늘|부터|계속', phrase))):
            review |= bool(risks or urgent_mood(phrase) or physical_alert(phrase))
            continue
        distress |= urgent_mood(phrase)
        physical |= physical_alert(phrase)
        for risk in risks:
            if risk['kind'] == 'help' and suwon.urgent_help(clause) and not _HELP_CONTEXT.search(phrase):
                physical = True
            elif risk['sure'] and risk['kind'] == 'emergency':
                physical = True
            elif risk['sure'] and risk['kind'] == 'self_harm' and re.search(
                    r'살고싶지가?않|죽어버리겠', phrase):
                distress = True
            elif risk['kind'] != 'help' or re.search(r'도와주세요|도와줘|살려|119|도움이?필요', phrase):
                review = True
    return distress, physical, review and not (distress or physical)


def wants_contact(text):
    s = re.sub(r'\s+', '', text).strip('.!?')
    if re.search(r'필요(?:가|는)?없|괜찮|하지마|싫|안해|안돼|원하지않|필요하지않|안할|안부탁|안원해|필요없', s):
        return False
    if re.search(r'부탁|연락해|전화해|연결해|필요해|해주세요|해줘|^네|^예$|^응', s):
        return True
    if re.match(r'아니|아뇨', s):
        return False
    return None


def accumulate_days(signals, events, senior_id, today):
    """Yesterday's final real call already includes its streak. Never count today's retries."""
    yesterday = today - timedelta(days=1)
    previous = next((e for e in events if e['seniorId'] == senior_id and e.get('voiceOnly')
                     and e['kind'] == 'call' and datetime.fromisoformat(e['time']).astimezone(KST).date() == yesterday), None)
    if not previous:
        return
    prior = previous.get('_signals', {}).get('emotional', (None,)*3)
    grades = list(signals.emotional)
    for i in (1, 2):
        if grades[i] in LEVELS[1:] and prior[i] in LEVELS[1:]:
            grades[i] = LEVELS[min(3, max(LEVELS.index(grades[i]), LEVELS.index(prior[i])+1))]
    signals.emotional = tuple(grades)
