import csv
import unittest

from care_judge import recommend
from care_judge.recommend import CSV_PATH
from care_judge.test_judge import run


def P(item, level, why="근거"):
    return {"항목": item, "단계": level, "근거": why}


def ids(r):
    return [x["서비스ID"] for x in r]


class TestRecommend(unittest.TestCase):
    def test_site_filter_before_ranking(self):
        knee, dental = "WLF00001179", "WLF00001169"
        for region in ("전국", "서울시", "중구"):
            for site, expected in (("무릎", [knee]), ("치아", [dental]), ("어깨", []), ("다리", []), (None, [])):
                with self.subTest(region=region, site=site):
                    pain = P("통증", "주의", "통증 7점")
                    if site:
                        pain["통증부위"] = [site]
                    result = ids(recommend([pain], region))
                    self.assertEqual([sid for sid in result if sid in (knee, dental)], expected)
                    self.assertEqual(result[:len(expected)], expected)
        pain = dict(P("통증", "긴급"), 통증부위=["무릎"])
        self.assertEqual(recommend([pain], "전국")[0]["연결방식"], "바로연결")

    def test_mixed_needs_keep_other_categories(self):
        pain = dict(P("통증", "주의"), 통증부위=["치아"])
        picks = recommend([pain, P("식사", "관심"), P("복약", "주의")], "중구")
        self.assertEqual(picks[0]["서비스ID"], "WLF00001169")
        self.assertEqual([p["항목"] for p in picks], ["통증", "복약", "식사"])
        self.assertIn("SEOUL-MEAL", ids(picks))

    def test_1_통증주의_식사관심_중구(self):
        r = recommend([P("통증", "주의", "통증 7점"), P("식사", "관심", "1끼 거르심")], "중구")
        self.assertEqual(r[0]["서비스ID"], "WLF00002518")
        self.assertEqual(r[0]["연결방식"], "예약중개")
        meal = [x for x in r if x["서비스ID"] == "SEOUL-MEAL"]
        self.assertEqual(len(meal), 1)
        self.assertEqual((meal[0]["항목"], meal[0]["연결방식"]), ("식사", "예약중개"))

    def test_2_통증긴급_첫번째는_응급안전안심(self):
        r = recommend([P("통증", "긴급")], "중구")
        self.assertEqual((r[0]["서비스ID"], r[0]["연결방식"]), ("WLF00001093", "바로연결"))

    def test_3_우울도긴급_자살예방센터(self):
        r = recommend([P("우울도", "긴급")], "중구")
        self.assertEqual((r[0]["서비스ID"], r[0]["연결방식"]), ("WLF00006331", "바로연결"))

    def test_4_문제없음_빈목록(self):
        self.assertEqual(recommend([], "중구"), [])
        self.assertEqual(recommend(None, "중구"), [])

    def test_5_구로구는_중구_서비스_없음(self):
        r = recommend([P("통증", "긴급"), P("식사", "주의"), P("대화", "관심")], "구로구")
        self.assertTrue(r)
        self.assertNotIn("WLF00002518", ids(r))
        self.assertNotIn("WLF00002252", ids(r))
        with open(CSV_PATH, encoding="utf-8-sig") as f:
            jung = {x["서비스ID"] for x in csv.DictReader(f) if x["지역"] == "중구"}
        every = [P(n, "주의") for n in ("통증", "식사", "복약", "대화", "우울도")]
        self.assertFalse(jung & set(ids(recommend(every, "구로구"))))

    def test_6_우울도긴급만_3개_모두_우울도(self):
        r = recommend([P("우울도", "긴급")], "중구")
        self.assertEqual(len(r), 3)
        self.assertEqual({x["항목"] for x in r}, {"우울도"})

    def test_7_기타만_빈목록(self):
        self.assertEqual(recommend([P("기타", "긴급", "SOS 버튼을 누르심")], "중구"), [])

    def test_8_세개_이하_겹침없음(self):
        every = [P(n, "긴급") for n in ("통증", "식사", "복약", "대화", "우울도")]
        for region in ("중구", "구로구"):
            r = recommend(every, region)
            self.assertLessEqual(len(r), 3)
            self.assertEqual(len(ids(r)), len(set(ids(r))))

    def test_9_같은_입력_같은_결과(self):
        pr = [P("통증", "주의", "통증 7점"), P("식사", "관심"), P("우울도", "관심")]
        self.assertEqual(recommend(pr, "중구"), recommend(pr, "중구"))

    def test_연결방식과_자격확인과_필드(self):
        with open(CSV_PATH, encoding="utf-8-sig") as f:
            rows = {x["서비스ID"]: x for x in csv.DictReader(f)}
        r = recommend([P("식사", "주의", "2끼 거르심"), P("통증", "주의")], "중구")
        for x in r:
            self.assertEqual(x["연결방식"], rows[x["서비스ID"]]["연결방식"])
            self.assertEqual(x["신청방법"], rows[x["서비스ID"]]["신청방법"])
            self.assertEqual(x["자격확인"], "저소득" in rows[x["서비스ID"]]["요약"])
        meal = recommend([P("식사", "관심")], "중구")[0]
        self.assertEqual(meal["서비스ID"], "SEOUL-MEAL")
        self.assertIs(meal["자격확인"], True)
        self.assertEqual(list(r[0]), ["서비스ID", "서비스명", "항목", "신청방법", "문의처", "링크", "연결방식", "자격확인", "이유"])
        self.assertEqual(r[0]["이유"], f"근거. 추천 서비스: {r[0]['서비스명']}")

    def test_정렬_육체_정서_목소리(self):
        r = recommend([P("우울도", "긴급"), P("식사", "관심"), P("통증", "관심")], "중구")
        self.assertEqual([x["항목"] for x in r], ["통증", "식사", "우울도"])

    def test_같은_항목_여러번이면_가장_센_단계(self):
        a = recommend([P("통증", "긴급"), P("통증", "관심")], "중구")
        self.assertEqual(a, recommend([P("통증", "긴급")], "중구"))
        b = recommend([P("통증", "관심", "약함"), P("통증", "긴급", "강함")], "중구")
        self.assertEqual(b[0]["서비스ID"], "WLF00001093")
        self.assertTrue(b[0]["이유"].startswith("강함."))
        c = recommend([P("통증", "주의", "먼저"), P("통증", "주의", "나중")], "중구")
        self.assertTrue(c[0]["이유"].startswith("먼저."))

    def test_region_앞뒤_공백(self):
        pr = [P("통증", "주의")]
        self.assertEqual(recommend(pr, " 중구 "), recommend(pr, "중구"))

    def test_입력_검사(self):
        for bad in ("통증", {"항목": "통증"}, [1], [P("통증", "심각")], [{"항목": "통증"}]):
            with self.assertRaises(ValueError):
                recommend(bad, "중구")
        for bad in ("", "  ", None, 3):
            with self.assertRaises(ValueError):
                recommend([P("통증", "주의")], bad)

    def test_judge_출력을_그대로_연결(self):
        r = run({"Q1": "한 끼 먹었어요", "Q4": "허리가 많이 아파요 7점"})
        recs = recommend(r["문제항목"], "중구")
        self.assertTrue(r["문제항목"])
        self.assertTrue(recs)
        self.assertLessEqual(len(recs), 3)
        self.assertEqual(recs[0]["항목"], r["문제항목"][0]["항목"])
        self.assertIn(r["문제항목"][0]["근거"], recs[0]["이유"])


if __name__ == "__main__":
    unittest.main()
