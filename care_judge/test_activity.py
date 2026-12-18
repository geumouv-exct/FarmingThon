import json
import unittest

from care_judge.activity import activity_score

GOOD = {"거른끼니": 0, "약빠뜨린날": 0, "대화없는날": 0, "통증": 0, "우울도": 0}


def make(**kw):
    return {**GOOD, **kw}


class ActivityScoreTest(unittest.TestCase):
    def test_example_full_output(self):
        r = activity_score({"거른끼니": 1, "약빠뜨린날": 0, "대화없는날": 2, "통증": 6, "우울도": 32})
        assert r == {
            "점수": 62, "구간": "40~69",
            "항목별": {"식사": 13.3, "복약": 20.0, "대화": 6.7, "통증": 8.0, "우울도": 13.6},
            "근거": ["식사: 1끼 거름 → 13.3점", "대화: 2일 이야기 안 함 → 6.7점",
                    "통증: 6점 → 8.0점", "우울도: 32 → 13.6점"],
        }
        assert list(r) == ["점수", "구간", "항목별", "근거"]

    def test_all_good_and_all_bad(self):
        r = activity_score(GOOD)
        assert (r["점수"], r["구간"], r["근거"]) == (100, "70 이상", [])
        r = activity_score({"거른끼니": 3, "약빠뜨린날": 3, "대화없는날": 3, "통증": 10, "우울도": 100})
        assert (r["점수"], r["구간"]) == (0, "39 이하")

    def test_one_skipped_meal(self):
        assert activity_score(make(거른끼니=1))["점수"] == 93

    def test_cap_at_three_days(self):
        a, b = activity_score(make(약빠뜨린날=5)), activity_score(make(약빠뜨린날=3))
        assert a["점수"] == b["점수"] and a["항목별"] == b["항목별"]
        assert a["근거"] == ["복약: 3일 이상 약 빠뜨림 → 0.0점"]
        assert b["근거"] == ["복약: 3일 약 빠뜨림 → 0.0점"]
        assert activity_score(make(대화없는날=9))["근거"] == ["대화: 3일 이상 이야기 안 함 → 0.0점"]

    def test_missing_item_rescaled(self):
        for answers in ({**GOOD, "우울도": None}, {k: v for k, v in GOOD.items() if k != "우울도"}):
            r = activity_score(answers)
            assert r["점수"] == 100 and "우울도" not in r["항목별"]
            assert r["근거"] == ["우울도: 값 없음, 나머지 4개 항목으로 100점 만점 환산"]
        r = activity_score({"통증": 5})  # 4개 빠짐: 한 항목만 10/20 -> 50점
        assert r["점수"] == 50 and list(r["항목별"]) == ["통증"]
        assert r["근거"][-1] == "식사, 복약, 대화, 우울도: 값 없음, 나머지 1개 항목으로 100점 만점 환산"

    def test_depression_float_allowed(self):
        assert activity_score(make(우울도=32.5))["항목별"]["우울도"] == 13.5
        assert activity_score(make(우울도=32.5))["근거"] == ["우울도: 32.5 → 13.5점"]

    def test_errors(self):
        bad = [
            make(거른끼니=4), make(통증=11), make(우울도=100.5), make(우울도=-1),
            make(거른끼니=-1), make(약빠뜨린날=-1), make(대화없는날=-2), make(통증=-1),
            make(거른끼니=True), make(통증=False), make(우울도=True),
            make(거른끼니=1.5), make(거른끼니=1.0), make(약빠뜨린날=2.0), make(통증=3.5),
            make(거른끼니="1"), make(우울도="30"), make(통증=[1]),
            make(우울도=float("nan")), make(우울도=float("inf")), make(통증=float("nan")),
            make(오타=1), {**GOOD, "우울": 3}, {1: 2},
            {k: None for k in GOOD}, {},
        ]
        for answers in bad:
            with self.assertRaises(ValueError, msg=repr(answers)) as cm:
                activity_score(answers)
            assert cm.exception.args[0]
        for not_dict in (None, [], "abc", 3, [("통증", 1)]):
            with self.assertRaises(ValueError):
                activity_score(not_dict)

    def test_band_boundaries(self):
        # 통증 점수는 20*(10-k)/10 = 2*(10-k), 우울도는 (100-d)/5. 나머지는 만점.
        cases = [
            (make(통증=6, 우울도=95.0), 69, "40~69"),
            (make(통증=5, 우울도=100), 70, "70 이상"),
            (make(거른끼니=3, 약빠뜨린날=3, 통증=8, 우울도=25), 39, "39 이하"),
            (make(거른끼니=3, 약빠뜨린날=3, 통증=8, 우울도=20), 40, "40~69"),
        ]
        for answers, point, band in cases:
            r = activity_score(answers)
            assert (r["점수"], r["구간"]) == (point, band), (answers, r)

    def test_round_half_up(self):
        # 합계가 정확히 x.5 인 입력. 68.5 는 파이썬 round() 라면 68 이 된다.
        for answers, point, band in [
            (make(통증=6, 우울도=97.5), 69, "40~69"),   # 68.5 -> 69
            (make(통증=6, 우울도=92.5), 70, "70 이상"),  # 69.5 -> 70 (구간이 바뀜)
            (make(거른끼니=3, 약빠뜨린날=3, 통증=8, 우울도=22.5), 40, "40~69"),  # 39.5 -> 40
        ]:
            r = activity_score(answers)
            assert (r["점수"], r["구간"]) == (point, band), (answers, r)
        # 항목 표시도 사사오입: 20*(100-32.25)/100 = 13.55 -> 13.6
        assert activity_score(make(우울도=32.25))["항목별"]["우울도"] == 13.6

    def test_no_double_rounding(self):
        # 정확한 값은 x.5 바로 아래(또는 위)라서 두 번 반올림하면 틀린다.
        r = activity_score(make(통증=6, 우울도=92.5000000005))  # 합계 69.4999999999
        assert (r["점수"], r["구간"]) == (69, "40~69"), r
        r = activity_score(make(거른끼니=3, 약빠뜨린날=3, 통증=8, 우울도=22.5000000002))  # 합계 39.49999999996
        assert (r["점수"], r["구간"]) == (39, "39 이하"), r
        assert activity_score(make(우울도=32.2500000004))["항목별"]["우울도"] == 13.5  # 13.54999999992

    def test_reason_number_format(self):
        assert activity_score(make(우울도=1e-9))["근거"] == ["우울도: 0.000000001 → 20.0점"]
        assert activity_score(make(우울도=32.0))["근거"] == ["우울도: 32 → 13.6점"]

    def test_deterministic_and_json(self):
        answers = {"거른끼니": 1, "약빠뜨린날": 2, "대화없는날": 2, "통증": 6, "우울도": 32}
        a, b = activity_score(answers), activity_score(dict(answers))
        assert a == b
        assert json.dumps(a, ensure_ascii=False) == json.dumps(b, ensure_ascii=False)
        assert answers == {"거른끼니": 1, "약빠뜨린날": 2, "대화없는날": 2, "통증": 6, "우울도": 32}


if __name__ == "__main__":
    unittest.main()
