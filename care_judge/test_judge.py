import json
import unittest

from care_judge import extract_signals, judge, sort_urgent

DAY = "2026-12-18"
GOOD = {"Q1": "세 끼 다 먹었어요", "Q2": "네 먹었어요", "Q3": "아들이랑 통화했어요", "Q4": "없어요"}
REASON = "평균 슬픔 비율이 높아 우울도 55점으로 긴급 판정"


def emo(level="정상", score=10.0, reason="정상 범위"):
    """DL.py summarize_10q_call 반환 모양 그대로 손으로 만든 dict."""
    return {"valid_count": 10, "excluded_invalid_count": 0, "excluded_q_ids": [], "dominant_emotion": "calm",
            "mean_percentages": {"happy": 40.0, "calm": 20.0, "sad": 30.0, "angry": 10.0},
            "depression_score": score, "risk_level": level, "reason": reason}


def hist(day, took=None, talked=None, dep=None):
    return {"날짜": day, "약먹음": took, "대화함": talked, "우울도": dep}


def run(answers=None, free=None, emotion=..., history=(), pid="A01", **today):
    """extract_signals 를 실제로 불러 signals 를 만들고 judge 를 부른다. emotion 을 안 주면 정상."""
    signals = extract_signals({**GOOD, **(answers or {})}, free)
    t = {"어르신ID": pid, "날짜": DAY, "SOS버튼": False, "연속무응답": 0, **today}
    return judge(signals, emo() if emotion is ... else emotion, t, list(history))


def item(r, name):
    return next((i for i in r["항목별"] if i["항목"] == name), None)


class TestJudge(unittest.TestCase):
    def test_1_모두_좋음(self):
        r = run()
        self.assertEqual((r["최종단계"], r["문제항목"], r["SOS"], r["후속질문"]), ("정상", [], False, None))
        self.assertEqual(r["확인필요"], [])
        self.assertEqual(r["저장용"], {"날짜": DAY, "약먹음": True, "대화함": True, "우울도": 10.0})
        self.assertEqual(r["4감정"], {"기쁨": 40.0, "평온": 20.0, "슬픔": 30.0, "분노": 10.0})
        self.assertEqual(list(r), ["어르신ID", "날짜", "최종단계", "SOS", "후속질문", "우울도", "4감정",
                                   "항목별", "문제항목", "확인필요", "저장용"])

    def test_2_한끼만_거름(self):
        r = run({"Q1": "점심을 걸렀어요"})
        self.assertEqual(r["최종단계"], "관심")
        self.assertEqual(r["문제항목"], [{"항목": "식사", "단계": "관심", "근거": "1끼 거르심"}])

    def test_3_사흘_연속_약_빠뜨림(self):
        r = run({"Q2": "깜빡했어요"}, history=[hist("2026-12-16", False), hist("2026-12-17", False)])
        self.assertEqual(item(r, "복약")["단계"], "긴급")
        self.assertEqual(r["최종단계"], "긴급")
        self.assertEqual(item(r, "복약")["근거"], "3일 연속 약을 빠뜨리심")

    def test_4_이틀_연속은_주의(self):
        r = run({"Q2": "깜빡했어요"}, history=[hist("2026-12-16", True), hist("2026-12-17", False)])
        self.assertEqual(item(r, "복약")["단계"], "주의")
        self.assertEqual(r["최종단계"], "주의")

    def test_5_기록_없는_날에서_멈춤(self):
        h = [hist("2026-12-17", False), hist("2026-12-15", False)]      # 12-16 기록 없음
        r = run({"Q2": "깜빡했어요"}, history=h)
        self.assertEqual((item(r, "복약")["단계"], item(r, "복약")["근거"]), ("주의", "2일 연속 약을 빠뜨리심"))
        r = run({"Q2": "깜빡했어요"}, history=[hist("2026-12-17", False), hist("2026-12-16", None)])   # None 에서도 멈춤
        self.assertEqual(item(r, "복약")["단계"], "주의")

    def test_6_통증_9는_SOS(self):
        r = run({"Q4": "허리가요", "Q5": "아홉"})
        self.assertEqual((r["최종단계"], r["SOS"], r["후속질문"]), ("긴급", True, None))

    def test_7_통증_5는_후속질문(self):
        r = run({"Q4": "허리가요", "Q5": "다섯"})
        self.assertEqual((r["최종단계"], r["SOS"], r["후속질문"]), ("관심", False, "케어매니저 연결이 필요하신가요?"))
        self.assertIsNone(run({"Q4": "허리가요", "Q5": "셋"})["후속질문"])

    def test_8_우울도_긴급(self):
        r = run(emotion=emo("긴급", 55.0, REASON))
        self.assertEqual((r["최종단계"], r["우울도"]), ("긴급", 55.0))
        self.assertEqual(item(r, "우울도"), {"항목": "우울도", "단계": "긴급", "근거": REASON})
        self.assertFalse(r["SOS"])

    def test_9_음성_분석_불가(self):
        for e in (None, {"valid_count": 0, "judgment": None}):
            r = run(emotion=e)
            self.assertIsNone(item(r, "우울도"))
            self.assertIn("음성 분석 불가", r["확인필요"])
            self.assertEqual((r["최종단계"], r["우울도"], r["4감정"], r["저장용"]["우울도"]), ("정상", None, None, None))

    def test_10_통증7_식사1끼(self):
        r = run({"Q1": "점심을 걸렀어요", "Q4": "허리가요", "Q5": "일곱"})
        self.assertEqual(r["최종단계"], "주의")
        self.assertEqual([i["항목"] for i in r["문제항목"]], ["통증", "식사"])
        self.assertEqual(r["문제항목"][0], {"항목": "통증", "단계": "주의", "근거": "통증 7점"})
        self.assertEqual(r["후속질문"], "케어매니저 연결이 필요하신가요?")

    def test_11_연속무응답(self):
        r = run(연속무응답=2)
        self.assertEqual((r["최종단계"], r["SOS"], item(r, "기타")["단계"]), ("긴급", True, "긴급"))
        self.assertEqual(run(연속무응답=1)["최종단계"], "정상")
        self.assertEqual(run(SOS버튼=True)["SOS"], True)

    def test_12_가슴_통증_긴급(self):
        r = run(free="가슴이 너무 아파요")
        self.assertEqual((item(r, "기타")["단계"], r["최종단계"], r["SOS"]), ("긴급", "긴급", True))
        self.assertIn("'가슴이 너무 아파요'", item(r, "기타")["근거"])
        self.assertEqual(r["확인필요"], [])

    def test_13_숨참_확인필요(self):
        r = run(free="숨이 너무 차요")
        self.assertEqual((item(r, "기타")["단계"], r["최종단계"], r["SOS"]), ("주의", "주의", False))
        self.assertEqual(len(r["확인필요"]), 1)
        self.assertTrue(r["확인필요"][0].startswith("위험 발언: "))

    def test_14_sort_urgent(self):
        pain = run({"Q4": "허리가요", "Q5": "아홉"}, pid="A03")
        two = run({"Q1": "하나도 안 먹었어", "Q2": "깜빡했어요"},
                  history=[hist("2026-12-16", False), hist("2026-12-17", False)], pid="A02")
        sad = run(emotion=emo("긴급", 55.0, REASON), pid="A01")
        other = run({"Q1": "점심을 걸렀어요"}, pid="A00")
        results = [other, sad, two, pain]
        self.assertEqual([r["어르신ID"] for r in sort_urgent(results)], ["A03", "A02", "A01"])
        self.assertEqual(len(results), 4)                                      # 입력 리스트는 그대로
        a, b = run(emotion=emo("긴급", 55.0, REASON), pid="B2"), run(emotion=emo("긴급", 60.0, REASON), pid="B1")
        self.assertEqual([r["어르신ID"] for r in sort_urgent([a, b])], ["B1", "B2"])   # 같으면 어르신ID

    def test_15_저장용을_history_에_더하면_이어서_셈(self):
        s = extract_signals({**GOOD, "Q2": "깜빡했어요", "Q3": "아무도 안 왔어요"})
        r1 = judge(s, emo(), {"어르신ID": "A01", "날짜": "2026-12-17"}, [])
        self.assertEqual((item(r1, "복약")["단계"], item(r1, "대화")["단계"]), ("관심", "관심"))
        self.assertEqual(r1["저장용"], {"날짜": "2026-12-17", "약먹음": False, "대화함": False, "우울도": 10.0})
        r2 = judge(s, emo(), {"어르신ID": "A01", "날짜": DAY}, [r1["저장용"]])
        self.assertEqual((item(r2, "복약")["단계"], item(r2, "대화")["단계"]), ("주의", "주의"))
        r3 = judge(s, emo(), {"어르신ID": "A01", "날짜": "2026-12-19"}, [r1["저장용"], r2["저장용"]])
        self.assertEqual((item(r3, "복약")["단계"], item(r3, "대화")["단계"]), ("긴급", "긴급"))

    # 추가 시험
    def test_처방약_없음과_모르는_칸(self):
        r = run({"Q2": "처방약 없어요"})
        self.assertEqual(item(r, "복약"), {"항목": "복약", "단계": "정상", "근거": "처방약 없음"})
        self.assertIsNone(r["저장용"]["약먹음"])
        r = run({"Q2": "몰라요 뭐"})                                           # unknown: 항목에서 빼고 확인필요
        self.assertIsNone(item(r, "복약"))
        self.assertTrue(r["확인필요"][0].startswith("복약: "))
        r = run({"Q4": "허리가요", "Q5": "3, 아니 9"})                          # 값이 있으면 판정하고 확인필요에도 넣음
        self.assertEqual((item(r, "통증")["단계"], len(r["확인필요"])), ("긴급", 1))

    def test_history_0_1_도_받음(self):                                       # SQLite 등에서 0/1 로 오는 경우
        h = [hist("2026-12-16", 0, 0), hist("2026-12-17", 0, 0)]
        r = run({"Q2": "깜빡했어요", "Q3": "아무도 안 왔어요"}, history=h)
        self.assertEqual((item(r, "복약")["단계"], item(r, "대화")["단계"], r["최종단계"]), ("긴급", "긴급", "긴급"))
        r = run({"Q2": "깜빡했어요"}, history=[hist("2026-12-16", 1), hist("2026-12-17", 0)])   # 1 은 먹음
        self.assertEqual(item(r, "복약")["단계"], "주의")
        r = run({"Q2": "깜빡했어요"}, history=[hist("2026-12-16", 0), hist("2026-12-17", 2)])    # 다른 값은 멈춤
        self.assertEqual(item(r, "복약")["단계"], "관심")
        self.assertIs(r["저장용"]["약먹음"], False)

    def test_emotion_valid_count_없이_risk_level(self):
        e = emo("긴급", 55.0, REASON)
        del e["valid_count"]
        r = run(emotion=e)
        self.assertEqual((item(r, "우울도")["단계"], r["최종단계"], r["확인필요"]), ("긴급", "긴급", []))
        self.assertEqual(run(emotion={})["확인필요"], ["음성 분석 불가"])
        for bad in (True, 3.0, "10"):
            with self.assertRaises(ValueError):
                run(emotion={**emo(), "valid_count": bad})

    def test_SOS버튼과_연속무응답_모양(self):
        with self.assertRaises(ValueError):
            run(SOS버튼="False")
        self.assertEqual((run(SOS버튼=1)["SOS"], run(SOS버튼=0)["SOS"]), (True, False))
        for bad in (2, "1", 1.0, []):
            with self.assertRaises(ValueError):
                run(SOS버튼=bad)
        self.assertEqual(run(SOS버튼=None)["최종단계"], "정상")
        self.assertEqual(run(연속무응답=None)["최종단계"], "정상")

    def test_통증_범위와_여러_숫자는_큰_쪽(self):
        for q5, level, sos in [("팔구 점", "긴급", True), ("칠팔 점", "주의", False), ("9, 아니 3", "긴급", True)]:
            r = run({"Q4": "허리가 아파", "Q5": q5})
            self.assertEqual((item(r, "통증")["단계"], r["SOS"]), (level, sos), q5)
            self.assertEqual(len(r["확인필요"]), 1, q5)

    def test_통증_점수를_못_읽으면_관심(self):
        r = run({"Q4": "허리가 아파", "Q5": "모르겠어"})
        self.assertEqual(item(r, "통증"), {"항목": "통증", "단계": "관심", "근거": "통증 답을 알아듣지 못함"})
        self.assertEqual((r["최종단계"], r["후속질문"], len(r["확인필요"])), ("관심", None, 1))
        self.assertIsNone(item(run({"Q4": None}), "통증"))                 # 답이 아예 없으면 항목을 넣지 않음

    def test_살려줘_119는_긴급_도와주세요는_주의(self):
        for text in ("살려줘", "119 불러줘"):
            r = run(free=text)
            self.assertEqual((item(r, "기타")["단계"], r["최종단계"], r["SOS"]), ("긴급", "긴급", True), text)
        r = run(free="도와주세요")
        self.assertEqual((item(r, "기타")["단계"], r["최종단계"], r["SOS"]), ("주의", "주의", False))

    def test_history_날짜_오류는_건너뛰고_확인필요(self):
        h = [hist("2026/12/17", False), hist("2026-12-17", False), "이상한 줄"]
        r = run({"Q2": "깜빡했어요"}, history=h)
        self.assertEqual(item(r, "복약")["단계"], "주의")                       # 올바른 줄은 그대로 셈
        self.assertEqual(r["확인필요"], ["기록 날짜 오류: 2026/12/17", "기록 날짜 오류: 이상한 줄"])
        r = run({"Q2": "깜빡했어요"}, history=[hist("2026/12/17", False)])
        self.assertEqual((item(r, "복약")["단계"], r["확인필요"]), ("관심", ["기록 날짜 오류: 2026/12/17"]))

    def test_애매한_응급과_함께_온_도움_요청은_긴급(self):
        for text in ("가슴이 좀 답답해. 살려줘", "숨이 좀 차고 살려줘", "어지러워 119 불러줘", "119"):
            r = run(free=text)
            self.assertEqual((item(r, "기타")["단계"], r["최종단계"], r["SOS"]), ("긴급", "긴급", True), text)

    def test_119_오탐은_긴급이_아님(self):
        for text in ("119번 버스 타고 왔어", "2119년", "1190원"):
            r = run(free=text)
            self.assertIsNone(item(r, "기타"), text)
        for ans, free in [({"Q2": "119 아저씨가 약 줬어"}, None), (None, "어제 119 왔었어"), (None, "어제 119 불러줬어")]:
            r = run(ans, free)
            self.assertEqual((item(r, "기타")["단계"], r["SOS"]), ("주의", False), (ans, free))

    def test_통증_척도_말은_지우고_읽음(self):
        for q5, n, level in [("10점 만점에 3점", 3, "정상"), ("10점 만점에 9점", 9, "긴급"), ("0에서 10 중에 3", 3, "정상"),
                             ("10점 중에 4", 4, "관심"), ("영에서 십 중에 삼", 3, "정상"), ("1에서 10 사이에 7", 7, "주의")]:
            r = run({"Q4": "허리가 아파", "Q5": q5})
            self.assertEqual((item(r, "통증")["근거"], item(r, "통증")["단계"]), (f"통증 {n}점", level), q5)
            self.assertEqual(r["SOS"], level == "긴급", q5)

    def test_통증_십_붙은_수는_범위가_아님(self):
        for q5 in ("구십 점", "이십 점", "오십 정도"):
            r = run({"Q4": "허리가 아파", "Q5": q5})
            self.assertEqual((item(r, "통증")["단계"], item(r, "통증")["근거"], r["SOS"]), ("관심", "통증 답을 알아듣지 못함", False), q5)
            self.assertEqual(len(r["확인필요"]), 1, q5)

    def test_입력_검사(self):
        s = extract_signals(GOOD)
        t = {"어르신ID": "A01", "날짜": DAY}
        bad = [(s, emo(), {"날짜": DAY}, []), (s, emo(), {"어르신ID": "A01"}, []),
               ({k: v for k, v in s.items() if k != "통증"}, emo(), t, []),
               (s, emo(), {**t, "날짜": "어제"}, []), (s, emo(), {**t, "연속무응답": True}, []),
               (s, emo(), {**t, "연속무응답": -1}, []), (s, emo("위험", 5.0), t, []),
               (s, "감정", t, [])]
        for args in bad:
            with self.assertRaises(ValueError):
                judge(*args)

    def test_history_순서가_섞여도_같은_결과(self):
        h = [hist("2026-12-14", False), hist("2026-12-17", False), hist("2026-12-16", False), hist("2026-12-15", True)]
        a = run({"Q2": "깜빡했어요"}, history=h)
        b = run({"Q2": "깜빡했어요"}, history=sorted(h, key=lambda x: x["날짜"]))
        self.assertEqual(a, b)
        self.assertEqual(item(a, "복약")["단계"], "긴급")
        self.assertEqual(run({"Q2": "깜빡했어요"}, history=h + [hist("2026-12-18", True)]), a)   # 오늘 줄은 무시

    def test_같은_입력_같은_결과와_json(self):
        args = ({"Q1": "점심을 걸렀어요", "Q4": "허리가요", "Q5": "일곱"}, "숨이 너무 차요")
        a, b = run(*args), run(*args)
        self.assertEqual(a, b)
        self.assertEqual(json.loads(json.dumps(a, ensure_ascii=False)), a)


if __name__ == "__main__":
    unittest.main()
