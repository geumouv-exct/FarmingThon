import json
import unittest

from care_judge import extract_signals
from care_judge.care_judge import SIGNALS


def one(name, answers=None, free=None):
    return extract_signals(answers, free)[name]


class TestSignals(unittest.TestCase):
    def test_열개_키와_형식(self):
        r = extract_signals({"Q1": "다 먹었어요"}, "잘 잤어요")
        self.assertEqual(list(r), SIGNALS)
        for s in r.values():
            self.assertEqual(set(s), {"value", "detail", "quote", "needsCheck", "reason"})

    def test_빈_입력은_전부_언급없음(self):
        for r in (extract_signals(), extract_signals({}, ""), extract_signals({"Q1": None}, None)):
            for s in r.values():
                self.assertEqual((s["value"], s["needsCheck"], s["reason"]), ("unknown", False, "통화에서 언급 없음"))

    def test_json_변환(self):
        r = extract_signals({"Q1": "굶었어요", "Q5": "일곱"}, "숨이 좀 차요")
        self.assertIn("식사", json.dumps(r, ensure_ascii=False))

    # 항목별 good / bad / 언급 없음
    def test_식사(self):
        self.assertEqual(one("식사", {"Q1": "세 끼 다 먹었어"})["value"], "good")
        self.assertEqual(one("식사", {"Q1": "점심을 걸렀어요"})["value"], "normal")
        s = one("식사", {"Q1": "아침이랑 점심 걸렀어"})
        self.assertEqual((s["value"], s["detail"], s["quote"]), ("bad", 2, "아침이랑 점심 걸렀어"))
        self.assertEqual(one("식사", None)["value"], "unknown")

    def test_끼니_세기(self):
        for text, n in [("아침이랑 점심 걸렀어", 2), ("하나도 안 먹었어", 3), ("세 끼 다 먹었어", 0),
                        ("아침은 먹었고 점심은 걸렀어요", 1), ("아침 점심 저녁 다 안 먹었어요", 3),
                        ("입맛이 없어 아침을 한 끼 걸렀어요", 1), ("한 끼 걸렀어", 1)]:
            self.assertEqual(one("식사", {"Q1": text})["detail"], n, text)

    def test_끼니_못알아들음은_확인필요(self):
        s = one("식사", {"Q1": "글쎄요 잘 모르겠네"})
        self.assertEqual((s["value"], s["needsCheck"]), ("unknown", True))
        self.assertIn("확인 필요", s["reason"])

    def test_수면(self):
        self.assertEqual(one("수면", None, "어제 잘 잤어요")["value"], "good")
        s = one("수면", None, "밤에 잠을 못 잤어요")
        self.assertEqual((s["value"], s["quote"]), ("bad", "밤에 잠을 못 잤어요"))
        self.assertEqual(one("수면", None, "날씨가 좋네요")["value"], "unknown")

    def test_통증(self):
        self.assertEqual(one("통증", {"Q4": "없어요"})["detail"], 0)
        self.assertEqual(one("통증", {"Q4": "없어요"})["value"], "good")
        self.assertEqual(one("통증", {"Q4": "네 허리요", "Q5": "5점"})["value"], "normal")
        s = one("통증", {"Q4": "네", "Q5": "일곱 정도 아파요"})
        self.assertEqual((s["value"], s["detail"]), ("bad", 7))
        self.assertEqual(one("통증", None)["value"], "unknown")

    def test_통증_경계값과_수사(self):
        for text, n, v in [("3", 3, "good"), ("4", 4, "normal"), ("5", 5, "normal"), ("6", 6, "bad"),
                           ("8", 8, "bad"), ("9", 9, "bad"), ("아홉이요", 9, "bad"), ("열", 10, "bad"),
                           ("영", 0, "good"), ("여덟 정도", 8, "bad"), ("네, 셋 정도예요", 3, "good")]:
            s = one("통증", {"Q4": "네", "Q5": text})
            self.assertEqual((s["detail"], s["value"]), (n, v), text)

    def test_통증_숫자_못알아들음(self):
        s = one("통증", {"Q4": "네 아파요", "Q5": "잘 모르겠어요"})
        self.assertEqual((s["value"], s["needsCheck"]), ("unknown", True))
        self.assertTrue(one("통증", {"Q4": "네", "Q5": "15"})["needsCheck"])

    def test_기력(self):
        self.assertEqual(one("기력", None, "기운이 좋아요")["value"], "good")
        self.assertEqual(one("기력", None, "기운이 없어요")["value"], "bad")
        self.assertEqual(one("기력", None, "")["value"], "unknown")

    def test_기분(self):
        self.assertEqual(one("기분", None, "기분이 좋아요")["value"], "good")
        self.assertEqual(one("기분", None, "요즘 너무 외로워요")["value"], "bad")
        self.assertEqual(one("기분", None, "기분이 안 좋아요")["value"], "bad")
        self.assertEqual(one("기분", None, "우울하지 않아요")["value"], "unknown")   # 부정문은 무시
        self.assertEqual(one("기분", None, "밥 먹었어요")["value"], "unknown")

    def test_외출(self):
        self.assertEqual(one("외출", None, "아침에 산책 다녀왔어요")["value"], "good")
        self.assertEqual(one("외출", None, "집에만 있었어요")["value"], "bad")
        self.assertEqual(one("외출", None, "오늘은 밖에 안 나갔어요")["value"], "bad")
        self.assertEqual(one("외출", None, "비가 와요")["value"], "unknown")

    def test_사람_만남(self):
        self.assertEqual(one("사람 만남", {"Q3": "딸이랑 통화했어요"})["value"], "good")
        self.assertEqual(one("사람 만남", {"Q3": "아무도 안 왔어요"})["value"], "bad")
        self.assertEqual(one("사람 만남", {"Q3": "하루 종일 혼자 있었어요"})["value"], "bad")
        self.assertEqual(one("사람 만남", None)["value"], "unknown")

    def test_복약(self):
        self.assertEqual(one("복약", {"Q2": "다 챙겨 먹었어요"})["value"], "good")
        self.assertEqual(one("복약", {"Q2": "약 없어요"})["value"], "normal")   # 설계서: 처방약 없음은 normal
        self.assertEqual(one("복약", {"Q2": "깜빡하고 못 먹었어요"})["value"], "bad")
        self.assertEqual(one("복약", {"Q2": "음..."})["needsCheck"], True)
        self.assertEqual(one("복약", None)["value"], "unknown")

    def test_기억_혼란(self):
        self.assertEqual(one("기억 혼란", None, "요즘 깜빡깜빡해요")["value"], "bad")
        self.assertEqual(one("기억 혼란", None, "여기가 어디예요")["value"], "bad")
        self.assertEqual(one("기억 혼란", None, "잘 지내요")["value"], "unknown")

    # 위험 발언 부정문 규칙
    def test_위험_부정문은_위험_아님(self):
        for text in ("숨 차지는 않아요", "가슴은 안 아파요", "가슴이 아프지는 않아요"):
            s = one("위험 발언", None, text)
            self.assertEqual((s["value"], s["needsCheck"]), ("unknown", False), text)

    def test_위험_약한_표현은_확인필요(self):
        for text in ("숨이 좀 차요", "가슴이 조금 답답해요", "예전에 넘어졌었는데", "죽고 싶진 않은데"):
            s = one("위험 발언", None, text)
            self.assertEqual((s["value"], s["needsCheck"]), ("bad", True), text)
            self.assertIn("확인 필요", s["reason"])

    def test_위험_확실한_응급(self):
        for text, kind in [("숨을 못 쉬겠어요", "emergency"), ("가슴이 아파요", "emergency"),
                           ("넘어져서 못 일어나겠어", "emergency"), ("죽고 싶어요", "self_harm"),
                           ("사는 게 힘들어서 자살하고 싶어", "self_harm")]:
            s = one("위험 발언", None, text)
            self.assertEqual((s["value"], s["detail"], s["needsCheck"]), ("bad", kind, False), text)

    def test_위험_도움_요청(self):
        s = one("위험 발언", {"Q4": "누가 좀 도와 주세요"})
        self.assertEqual((s["detail"], s["needsCheck"]), ("help", True))

    def test_위험_질문_답변에서도_찾음(self):
        self.assertEqual(one("위험 발언", {"Q4": "가슴이 아파요"})["detail"], "emergency")

    def test_확실한_표현이_애매한_표현보다_먼저(self):
        s = one("위험 발언", None, "숨이 좀 차요. 쓰러져 있었어요")
        self.assertEqual((s["detail"], s["needsCheck"], s["quote"]), ("emergency", False, "쓰러져 있었어요"))


def danger(text, answers=None):
    s = one("위험 발언", answers, text)
    return s["value"], s["detail"], s["needsCheck"]


class TestReview(unittest.TestCase):
    """검수 결과 반영: 긴급을 놓치지 않고, 애매하면 needsCheck 로 보낸다."""

    def test_1_2_3_끼니(self):
        for text, n in [("세 끼 다 걸렀어", 3), ("아침만 먹었어", 2), ("아침 못 먹었어 점심도 저녁도", 3),
                        ("오늘 밥을 하나도 못 먹었어", 3), ("안 먹었어", 3), ("못 먹었어", 3),
                        ("아침 점심만 먹었어", 1), ("아침은 안 먹는 사람이라 점심 저녁만 먹었어", 1),
                        ("저녁은 안 먹었지만 아침 점심은 먹었어", 1), ("점심은 먹고 아침은 안 먹었어", 1),
                        ("한 끼도 못 먹었어", 3), ("점심만 걸렀어", 1), ("세 끼 다 먹었어", 0)]:
            self.assertEqual(one("식사", {"Q1": text})["detail"], n, text)

    def test_4_5_통증_없_범위(self):
        for q4, q5 in [("네 허리가 아파서 잠을 잘 수가 없어", None), ("네", "참을 수 없을 정도"),
                       ("참을 수 없을 정도로", None), ("안 아픈 데가 없어", None), ("네", "말도 못 하게 아파")]:
            s = one("통증", {"Q4": q4, "Q5": q5})
            self.assertEqual((s["value"], s["needsCheck"]), ("unknown", True), (q4, q5))
        for q4 in ("없어요", "아니요", "아픈 데 없어요"):
            self.assertEqual(one("통증", {"Q4": q4})["detail"], 0, q4)

    def test_6_숫자_여럿은_가장_큰_숫자와_확인필요(self):
        for q5, n in [("3, 아니 9", 9), ("9, 아니 3", 9), ("5점은 넘고 한 8점", 8), ("여덟 아홉", 9),
                      ("팔구 점", 9), ("칠팔 점", 8), ("8, 9", 9)]:
            s = one("통증", {"Q4": "네", "Q5": q5})
            self.assertEqual((s["detail"], s["needsCheck"]), (n, True), q5)
            self.assertIn("확인 필요", s["reason"])

    def test_7_약한표현은_키워드_바로_앞만(self):
        for text in ("조금 전에 넘어졌는데 못 일어나겠어", "방금 전에 쓰러졌어", "좀 도와줘 숨이 안 쉬어져",
                     "오늘 밥은 좀 먹었는데 가슴이 아파요", "좀 전부터 숨을 못 쉬겠어"):
            self.assertEqual(danger(text), ("bad", "emergency", False), text)
        self.assertEqual(danger("며칠 전에 가슴이 아팠는데")[2], True)

    def test_8_연결어미_뒤_부정은_무시_안함(self):
        for text in ("가슴이 아파서 잠을 못 자", "숨이 차서 못 걷겠어", "가슴이 조여서 안 돼"):
            self.assertEqual(danger(text), ("bad", "emergency", False), text)
        for text in ("안 넘어졌어", "가슴은 안 아파요", "숨이 차지 않고 괜찮아요"):
            self.assertEqual(danger(text)[0], "unknown", text)

    def test_9_응급_사전_추가(self):
        for text in ("숨쉬기가 힘들어", "숨 쉬기 어려워", "숨이 가빠", "가슴이 너무 아파", "가슴이 쥐어짜듯 아파",
                     "가슴이 찢어질 것 같아", "자빠졌는데 못 일어나겠어"):
            self.assertEqual(danger(text), ("bad", "emergency", False), text)

    def test_10_자해_사전_추가(self):
        for text in ("죽고 싶어", "살기 싫어", "살고 싶지가 않아"):
            self.assertEqual(danger(text), ("bad", "self_harm", False), text)
        for text in ("죽었으면 좋겠어", "죽는 게 나", "죽는 게 낫지", "죽어 버릴래"):
            self.assertEqual(danger(text), ("bad", "self_harm", True), text)

    def test_11_이상한_입력에도_예외_없음(self):
        self.assertEqual(one("통증", {"Q5": 7})["detail"], 7)
        self.assertEqual(one("복약", {"Q2": True})["needsCheck"], True)
        for r in (extract_signals(None, 123), extract_signals("문자열"), extract_signals({"Q1": None}, ["x"])):
            self.assertEqual(list(r), SIGNALS)
            self.assertEqual(r["식사"]["value"], "unknown")

    def test_12_한글자_수사는_점이_붙을때만(self):
        for q5 in ("이 정도", "이요", "네"):
            s = one("통증", {"Q4": "네", "Q5": q5})
            self.assertEqual((s["value"], s["needsCheck"]), ("unknown", True), q5)
        self.assertEqual(one("통증", {"Q4": "네", "Q5": "사 점"})["detail"], 4)

    def test_13_복약_이중부정(self):
        for text in ("약을 안 먹은 적이 없어", "약 먹는 거 잊은 적 없어"):
            self.assertEqual(one("복약", {"Q2": text})["value"], "good", text)
        self.assertEqual(one("복약", {"Q2": "약이 없어서 못 먹었어"})["value"], "bad")
        self.assertEqual(one("복약", {"Q2": "처방약 없음"})["value"], "normal")

    def test_14_기운_하나도_없어(self):
        self.assertEqual(one("기력", None, "기운이 하나도 없어")["value"], "bad")
        self.assertEqual(one("기력", None, "기운이 없지는 않아")["value"], "unknown")

    def test_15_Q3_도움요청_제외와_혼합(self):
        for text in ("복지사님이 도와주러 왔어", "아들이 연락 자주 주지"):
            self.assertEqual(danger(None, {"Q3": text})[0], "unknown", text)
        self.assertEqual(danger("누가 좀 도와 주세요")[1], "help")
        self.assertEqual(danger("살려줘"), ("bad", "help", True))
        s = one("사람 만남", {"Q3": "혼자 있었지 근데 딸이랑 통화했어"})
        self.assertEqual((s["value"], s["needsCheck"]), ("good", True))
        self.assertEqual(one("사람 만남", {"Q3": "아무도 안 왔어"})["value"], "bad")
        self.assertEqual(one("사람 만남", {"Q3": "안 만났어"})["value"], "bad")

    def test_낮음_외출_수면_사전(self):
        for text in ("마트 못 갔어", "나가지도 못했어", "경로당 안 갔어"):
            self.assertEqual(one("외출", None, text)["value"], "bad", text)
        for text in ("잠을 설쳤어", "잠을 통 못 자"):
            self.assertEqual(one("수면", None, text)["value"], "bad", text)


class TestRound3(unittest.TestCase):
    """3차: 변칙 표현(사투리, 구어체, 비유)과 위험 키워드는 놓치지 않는다. 무시는 부정이 바로 붙은 응급 표현뿐."""

    def test_N1_첫_매치가_부정이어도_다른_매치를_본다(self):
        for text in ("숨 차지는 않은데 가슴이 너무 아파", "가슴이 답답하진 않은데 숨을 못 쉬겠어"):
            self.assertEqual(danger(text), ("bad", "emergency", False), text)

    def test_N2_응급_변칙_표현(self):
        for text in ("숨을 쉴 수가 없어", "숨이 턱턱 막혀", "가슴이 콕콕 쑤셔", "가슴이 뻐근해", "엎어졌는데 못 일어나",
                     "바닥에 누워서 못 일어나", "기절했어", "정신을 잃었어"):
            self.assertEqual(danger(text), ("bad", "emergency", False), text)
        for text in ("어지러워서 쓰러질뻔했어", "쓰러질 것 같아"):
            self.assertEqual(danger(text), ("bad", "emergency", True), text)

    def test_N3_자해_사투리와_간접_표현(self):
        for text in ("죽고 잡다", "콱 죽어삐고 싶다", "이제 그만 살고 싶어", "살아서 뭐 하나", "죽어야지 뭐"):
            s = one("위험 발언", None, text)
            self.assertEqual((s["value"], s["detail"]), ("bad", "self_harm"), text)
        for text in ("이제 그만 살고 싶어", "살아서 뭐 하나", "죽어야지 뭐"):
            self.assertTrue(one("위험 발언", None, text)["needsCheck"], text)

    def test_N4_사투리_묵다(self):
        self.assertEqual(one("식사", {"Q1": "점심 안 묵었다"})["detail"], 1)
        self.assertEqual(one("식사", {"Q1": "아침 안 묵고 점심 안 묵고 저녁도 안 묵었다"})["detail"], 3)
        self.assertEqual(one("식사", {"Q1": "점심 안 묵었다"})["quote"], "점심 안 묵었다")   # quote 는 원문

    def test_N5_답_전체가_한글자_수사(self):
        for q5, n in [("구", 9), ("구요", 9), ("팔", 8), ("칠이요", 7)]:
            self.assertEqual(one("통증", {"Q4": "네", "Q5": q5})["detail"], n, q5)
        for q5 in ("이요", "네"):
            self.assertEqual(one("통증", {"Q4": "네", "Q5": q5})["needsCheck"], True, q5)

    def test_N6_끼니_이중부정(self):
        for text in ("하나도 안 남기고 다 먹었어", "안 먹을 수가 있나 다 먹었지"):
            s = one("식사", {"Q1": text})
            self.assertEqual((s["detail"], s["needsCheck"]), (0, False), text)
        for text in ("밥 안 먹은 날이 없지", "못 먹은 건 아니고", "안 먹은 적 없어"):
            s = one("식사", {"Q1": text})
            self.assertEqual((s["detail"], s["needsCheck"]), (0, True), text)

    def test_N6b_먹은_수만_말하면_거른_수로_바꾸고_확인필요(self):
        for text, n in [("한 끼만 먹었어", 2), ("두 끼 먹었어", 1)]:
            s = one("식사", {"Q1": text})
            self.assertEqual((s["detail"], s["needsCheck"]), (n, True), text)
        self.assertEqual(one("식사", {"Q1": "세 끼 다 먹었어"})["needsCheck"], False)

    def test_N7_왔어는_사람_주어가_있을때만(self):
        for text in ("택배 왔어", "비가 왔어"):
            self.assertEqual(one("사람 만남", {"Q3": text})["value"], "unknown", text)
        for text in ("아들이 왔어", "복지사님이 왔다 갔어", "손주가 놀러 왔어"):
            self.assertEqual(one("사람 만남", {"Q3": text})["value"], "good", text)

    def test_N8_회상_비유_매체_일상표현은_확인필요(self):
        for text in ("어제 가슴이 아팠어", "작년에 쓰러졌었어", "자식 생각하면 가슴이 찢어질 것 같아",
                     "티비에서 사람이 쓰러졌대", "숨차게 걸었더니 개운해", "숨이 차게 웃었어", "쓰러져 가는 집",
                     "자빠지면 큰일이지", "한숨 쉬며", "손빨래하며 쥐어짜"):
            self.assertEqual(danger(text), ("bad", "emergency", True), text)   # 무시도 확실도 아님

    def test_N8b_직접_부정만_무시(self):
        for text in ("숨 차지는 않아요", "가슴은 안 아파요", "안 넘어졌어", "한숨도 못 잤어", "죽 쪼끔 먹었어"):
            self.assertEqual(danger(text)[0], "unknown", text)

    def test_N9_살려는_줘_주만(self):
        for text in ("살려줘", "살려 주세요", "119 불러줘"):
            self.assertEqual(danger(text), ("bad", "help", True), text)
        self.assertEqual(danger("그 사람 살려 두지 마")[0], "unknown")

    def test_N10_없다고_했다가_쑤신다(self):
        s = one("통증", {"Q4": "아픈 데 없어 근데 무릎이 좀 쑤셔"})
        self.assertEqual((s["value"], s["needsCheck"]), ("unknown", True))
        self.assertEqual(one("통증", {"Q4": "아픈 데 없어요"})["detail"], 0)

    def test_사투리는_치환해서만_비교(self):
        self.assertEqual(one("위험 발언", None, "콱 죽어삐고 싶다")["quote"], "콱 죽어삐고 싶다")

    def test_긴급_놓침_2건(self):
        self.assertEqual(danger("숨이 잘 안 쉬어져"), ("bad", "emergency", False))
        self.assertEqual(danger("목숨 끊고 싶다"), ("bad", "self_harm", False))


if __name__ == "__main__":
    unittest.main()
