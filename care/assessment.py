"""Bridge the call's structured answers to the 수원-담당 rules. No STT quotes."""
import csv
import logging
import re

from care_judge import activity_score, judge, recommend
from care_judge.judge import LEVELS as KO
from .interpret import LEVELS

log = logging.getLogger(__name__)


def assess_call(data, senior_id, day):
    # These two counts already include prior calls and durations stated explicitly.
    meals, meds, talk = (LEVELS.index(g) if g else None for g in data.emotional)
    inputs = {'거른끼니': meals, '약빠뜨린날': meds, '대화없는날': talk,
              '통증': data.pain, '우울도': data.voiceRisk}
    score = activity_score(inputs)['점수'] if any(v is not None for v in inputs.values()) else None
    def signal(value):
        return {'value': 'unknown'} if value is None else {'detail': value}

    answers = {
        '식사': signal(meals),
        '복약': signal(None if meds is None else meds > 0),
        '사람 만남': signal(None if talk is None else talk == 0),
        '통증': {**signal(data.pain), 'answered': data.painAnswered},
        '위험 발언': {'value': 'bad', 'needsCheck': True} if '안전 표현' in data.checks else signal(None),
    }
    emotion = {'risk_level': KO[LEVELS.index(data.voiceLevel)],
               'depression_score': data.voiceRisk} if data.voiceLevel else None
    today = {'어르신ID': senior_id, '날짜': day.isoformat(),
             '약빠뜨린날': meds or 0, '대화없는날': talk or 0}
    result = judge(answers, emotion, today, [])
    # Only forward the current call's validated Q4 labels, never the transcript.
    if data.locations and '없음' not in data.locations:
        for problem in result['문제항목']:
            if problem['항목'] == '통증':
                problem['통증부위'] = list(dict.fromkeys(data.locations))
    # Missing answers alone cannot establish a normal grade.
    grade = LEVELS[KO.index(result['최종단계'])] if result['항목별'] else None
    return grade, score, result['문제항목']


def service_region(residence):
    # "중구" is also a district in several cities. Only use it with confirmed Seoul.
    address = re.sub(r'\s+', '', residence or '')
    match = re.match(r'^(?:대한민국)?서울(?:특별시|시)?(.*)', address)
    if not match:
        return '전국'
    return '중구' if match[1].startswith('중구') else '서울시'


def services(problems, region):
    if not problems:
        return []
    try:
        picks = recommend(problems, region)
    except (OSError, UnicodeError, csv.Error, KeyError, AttributeError):
        log.exception('추천서비스 CSV를 읽지 못했습니다.')
        return None
    # Do not send voice scores, voice grade or STT quotes to the desktop.
    for pick in picks:
        if pick['항목'] == '우울도':
            pick['항목'] = '정서 지원'
            pick['이유'] = '정서 지원 서비스 확인'
        else:
            pick['이유'] = pick['이유'].split('. 추천 서비스:', 1)[0]
    return picks
