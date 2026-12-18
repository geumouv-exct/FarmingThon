"""Manager-only registration and the 14 Korean calendar days of question history."""
from datetime import datetime, timedelta, timezone
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints

from .triage import LEVELS

KST = timezone(timedelta(hours=9))
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Detail = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class Member(BaseModel):
    model_config = ConfigDict(extra='forbid')
    name: ShortText
    gender: Literal['여성', '남성', '기타', '미기재']
    residence: Detail
    conditions: Detail
    medication: StrictBool
    scheduledTime: Annotated[str, Field(pattern=r'^(?:1[89]|2[0-3]):[0-5][0-9]$')]


# Store only recognized location names, never the full transcript.
LOCATIONS = ('머리', '눈', '귀', '목', '어깨', '팔꿈치', '팔', '손목', '손가락', '손', '가슴',
             '등', '허리', '복부', '골반', '엉덩이', '허벅지', '무릎', '종아리', '다리', '발목',
             '발가락', '발', '치아', '전신', '없음')
_LOCATION = re.compile(r'팔꿈치|손목|손가락|발목|발가락|허벅지|종아리|어깨|가슴|허리|골반|엉덩이|무릎|'
                       r'머리|두통|복부|복통|배(?=가|는|도|를|쪽|아프|아파|$)|등(?=이|도|쪽|아프|아파|$)|'
                       r'눈(?=이|도|쪽|$)|귀(?=가|도|쪽|$)|다리|치아|온몸|전신|목(?!소리|욕|표|걸이)|팔(?!십|자)|손(?!자|녀|님)|발(?!견|열|생|음|표)')
_ALIASES = {'두통':'머리', '배':'복부', '복통':'복부', '온몸':'전신'}


def pain_locations(text):
    compact = re.sub(r'\s+', '', text).strip('.!?')
    found = []
    for match in _LOCATION.finditer(compact):
        after = compact[match.end():]
        if re.match(r'(?:은|는|이|가|도)?(?:괜찮|안아|아프지않|아프진않|통증이?없)', after):
            continue
        site = _ALIASES.get(match[0], match[0])
        if site not in found:
            found.append(site)
    if found:
        return found
    if re.search(r'안아프|안아파|아프지않|아프진않|아픈곳이?없|아픈데가?없|없어요|없습니다|괜찮|^아니요', compact):
        return ['없음']
    return []


def seeded_day(profile, day, today):
    seed = profile.get('seed')
    if not seed:
        return None
    if day == today:
        if seed.get('safety'):
            return None
        pain, missed = seed['pain'], seed['missed']
    else:
        # Deterministic examples, anchored to calendar dates rather than row order.
        n = day.toordinal() + sum(map(ord, profile['name']))
        pain = max(0, min(10, seed.get('pain', 4) + (n * 3 % 7) - 3))
        missed = [n % 4 if n % 5 < 2 else 0, (n // 3) % 4 if n % 7 < 3 else 0,
                  (n // 2) % 3 if n % 5 else 3]
    site = ('무릎','허리','어깨','다리')[(day.toordinal() // 4 + profile['age']) % 4]
    return {'source':'가상', 'locations':[site if pain else '없음'], 'pain':pain,
            'emotional':[LEVELS[m] for m in missed]}


def question_days(snapshot, senior_id, profile, scenarios, today):
    # Most recent completed call per day. A partial call never fills missing values with samples.
    end = today - timedelta(days=13)
    records = {}
    events = [e for e in snapshot['events'] if e['seniorId'] == senior_id and e['kind'] == 'call']
    preview = snapshot.get('_previews', {}).get(senior_id)
    if preview and not events:
        events = [preview]
    for event in events:
        day = datetime.fromisoformat(event['time']).astimezone(KST).date()
        if day in records or not end <= day <= today:
            continue
        values = event.get('_signals', {})
        source = '예시' if event is preview or event.get('scenario') else '통화'
        emotional = values.get('emotional', [None]*3)
        if event.get('scenario'):
            emotional = [scenarios[event['scenario']]['answers'][0]['level'], None, None]
        records[day] = {'source': source, 'locations': values.get('locations', []),
                        'pain': values.get('pain'), 'emotional': emotional}
    rows = []
    for offset in range(14):
        day = end + timedelta(days=offset)
        data = records.get(day) or seeded_day(profile, day, today)
        rows.append({'date':day.isoformat(), **(data or {'source':None, 'locations':[], 'pain':None, 'emotional':[None]*3})})
    return rows
