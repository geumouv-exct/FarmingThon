"""Manager queue. Compare one tier at a time, with no weighted sum."""
from datetime import datetime, timedelta
from statistics import mean
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .interpret import KST, LEVELS, emotional_grade, pain_score
from .assessment import assess_call

from .voice_grade import Ratios, assess_voice

Grade = Literal['normal', 'attention', 'warning', 'urgent']



class Signals(BaseModel):
    model_config = ConfigDict(extra='forbid')
    contact: Literal['yes','no','unknown'] | None = None
    checks: list[Literal['안전 표현','식사','복약','대인교류','통증','연락 여부']] = Field(default_factory=list, max_length=6)
    # The initial safety question is deliberately outside the Q1–Q3 tuple.
    emotional: tuple[Grade | None, Grade | None, Grade | None] = (None, None, None)
    locations: list[str] = Field(default_factory=list, max_length=30)
    pain: int | None = Field(None, ge=0, le=10, strict=True)
    painAnswered: bool = Field(False, strict=True)
    voiceLevel: Grade | None = None
    voiceRisk: float | None = Field(None, ge=0, le=100, allow_inf_nan=False)
    activityScore: float | None = Field(None, ge=0, le=100, allow_inf_nan=False)

    def grade(self):
        pain = self.pain
        grades = [g for g in (*self.emotional, self.voiceLevel) if g]
        if pain is not None:
            grades.append(LEVELS[int(pain >= 4) + int(pain >= 6) + int(pain >= 9)])
        return max(grades, key=LEVELS.index, default=None)


def order_key(grade, signals, received, previous, safety=False):
    pain = signals.pain if signals.pain is not None else -1
    voice = signals.voiceLevel or 'normal'
    risk = signals.voiceRisk or 0
    count = signals.emotional.count
    if safety or grade == 'urgent':
        return (0, -int(safety), -pain if pain >= 9 else 0, -count('urgent'),
                -int(voice == 'urgent'), -risk if voice == 'urgent' else 0, received)
    if not grade:
        return (4, received)
    low, high = {'warning': (6, 8), 'attention': (4, 5), 'normal': (0, 3)}[grade]
    physical = pain if low <= pain <= high else -1
    drop = 0
    if previous:
        # Older sessions may lack an activity score.
        activity = signals.activityScore if signals.activityScore is not None else previous[-1]
        drop = max(0, mean(previous[-14:]) - activity)
    return (3 - LEVELS.index(grade), -physical,
            -count('warning') if grade == 'warning' else 0,
            -count('attention') if grade != 'normal' else 0,
            -LEVELS.index(voice), -risk, -drop, received)


def seed_record(seed):
    """A manager-only placeholder. It never becomes a call or an active SOS."""
    if seed.get('safety'):
        return {'safety': True, 'time': seed['time'], 'grade': 'urgent'}, Signals()
    sad = seed['sad']
    other = (1 - sad) / 3
    voice = assess_voice(Ratios(happy=other, sad=sad, angry=other, calm=other), seed['yesterday'])
    voice.pop('reason')  # Only a phone completing its own call receives a reason.
    data = Signals(emotional=tuple(LEVELS[n] for n in seed['missed']), pain=seed['pain'],
                   voiceRisk=voice['score'], voiceLevel=voice['level'], activityScore=seed['activity'])
    return {'time': seed['time'], 'grade': data.grade(), 'pain': data.pain,
            'emotional': data.emotional, 'voice': voice, 'yesterday': seed['yesterday'],
            'average': seed['average'], 'activity': seed['activity'],
            'drop': max(0, seed['average'] - seed['activity'])}, data


def activity_history(history, baseline, scenarios, today):
    """One score per Korean date. Do not fill a missing reply with an earlier call."""
    scores = {today - timedelta(days=i): score for i, score in enumerate(reversed(baseline[-14:]), 1)}
    for event in reversed(history):
        if event['kind'] != 'call':
            continue
        day = datetime.fromisoformat(event['time']).astimezone(KST).date()
        if not 0 <= (today - day).days <= 14:
            continue
        if event.get('scenario'):
            answers = scenarios[event['scenario']]['answers'][:event['answerCount']]
            score = min(a['score'] for a in answers)
        else:
            values = event.get('_signals', {})
            score = values.get('activityScore')
            if score is None and values:
                _, score, _ = assess_call(Signals(**values), event['seniorId'], day)
            if values.get('pain') is None and not any(values.get('emotional', [])):
                score = None  # Do not disclose a score derived solely from a voice probability.
        scores[day] = score
    previous = [scores[d] for d in sorted(scores) if d < today and scores[d] is not None]
    has_today = scores.get(today) is not None
    end = today if has_today else today - timedelta(days=1)
    trend = [scores.get(end - timedelta(days=i)) for i in reversed(range(14))]
    return previous, trend if any(s is not None for s in trend) else [], has_today


def roster(events, seniors, scenarios, event_level, previews=None, day=None):
    rows = []
    day = day or datetime.now(KST).date()
    today = day.isoformat()
    for senior_id, profile in seniors.items():
        history = [e for e in events if e['seniorId'] == senior_id]
        row = {'seniorId': senior_id, 'eventId': None}
        previous, trend, has_today = activity_history(history, profile.get('previousScores', []), scenarios, day)
        row.update(activityHistory=trend, hasToday=has_today)
        # Unresolved SOS requests keep precedence. Otherwise only the latest call
        # determines today's ranking, while earlier calls remain in the history.
        focus = next((e for e in history if e['kind'] == 'sos' and not e['action']), None)
        if not focus:
            focus = next((e for e in history if e['kind'] == 'call'), None)
        if not focus and history:
            focus = history[0]
        if focus:
            row['eventId'] = focus['id']
        elif previews and senior_id in previews:
            focus = previews[senior_id]
            row['preview'] = {'time': focus['time'], 'answerCount': focus['answerCount']}
        if not focus and 'seed' not in profile:
            key = (4, '9999')
        elif not focus:
            seed = profile['seed']
            example, data = seed_record(seed)
            row.update(sample=example, grade=example['grade'])
            # Compare Korean local times on the same clock as the voice calls.
            key = order_key(example['grade'], data, today + 'T' + seed['time'] + ':00',
                            [seed['average']] * 14 if 'average' in seed else [], seed.get('safety', False))
        elif focus['action']:
            key = (5,)
        else:
            grade = event_level(focus)
            data = Signals(**focus.get('_signals', {}))
            if focus.get('scenario'):
                answers = scenarios[focus['scenario']]['answers'][:focus['answerCount']]
                data = Signals(emotional=(answers[0]['level'], None, None),
                               activityScore=min(a['score'] for a in answers))
            if focus.get('voiceOnly') and not focus.get('grade'):
                grade = None
            row['grade'] = grade
            received = focus.get('priorityAt') or focus.get('time')
            clock = '9999'
            if received:
                clock = datetime.fromisoformat(received).astimezone(KST).isoformat()
            key = order_key(grade, data, clock, previous, focus.get('priority', False))
        # Button requests stay ahead of automatic alerts until an action is recorded.
        active = focus and focus['kind'] == 'sos' and not focus['action']
        if active and focus.get('manualSource'):
            sort_key = (0, focus['manualAt'], focus.get('_manualOrder', 0))
        else:
            sort_key = (1 if active and focus.get('priority') else 2, key)
        rows.append((sort_key, row))
    return [row for _, row in sorted(rows, key=lambda pair: pair[0])]
