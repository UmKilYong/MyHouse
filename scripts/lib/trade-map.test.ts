/**
 * 단지↔실거래 매칭 규칙 테스트.
 * 프로필(매물 면적·최고층, 거래 면적·최고층)은 2026-12-23 원본 DB 에서 옮겨 적은 값이고,
 * 기대값은 사람이 면적·층을 대조해 확인한 매핑이다.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTradeMap,
  nameTier,
  type ComplexProfile,
  type TradeMapOverride,
  type TradeMapRow,
  type TradeNameProfile,
} from "./trade-map";
import { TRADE_MAP_OVERRIDES } from "./trade-map-overrides";

const cx = (
  complexNo: string,
  name: string,
  umd: string,
  areas: Record<number, number>,
  topFloor: number | null,
  sgg = "41192"
): ComplexProfile => ({ complexNo, name, sgg, umd, areas, topFloor });

const tn = (
  aptName: string,
  umd: string,
  areas: Record<number, number>,
  maxFloor: number | null,
  sgg = "41192"
): TradeNameProfile => ({ sgg, umd, aptName, areas, maxFloor });

/** 단지 번호 → 거래명 목록(정렬) */
function namesByComplex(rows: TradeMapRow[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.complexNo] ??= []).push(r.aptName);
  for (const k of Object.keys(out)) out[k].sort();
  return out;
}

// ── 제보 사례 1: 부천 중동 그린타운 ──────────────────────────────────────

const GREEN_COMPLEXES = [
  cx("1407", "그린타운금호한양", "중동", { 101: 26, 134: 26, 164: 6, 165: 4 }, 25),
  cx("1408", "그린타운삼성,우성", "중동", { 101: 7, 128: 10, 133: 26, 167: 14, 173: 8 }, 25),
  cx("1409", "그린타운우성2차", "중동", { 59: 1, 84: 20 }, 22),
  cx("1410", "그린타운한신", "중동", { 113: 3, 133: 44, 149: 20, 153: 2 }, 25),
];
const GREEN_TRADES = [
  tn("그린타운(금호)", "중동", { 101: 63, 134: 83, 164: 44 }, 25),
  tn("그린타운(삼성)", "중동", { 101: 34, 133: 93, 173: 55 }, 18),
  tn("그린타운(우성1)", "중동", { 101: 33, 128: 41, 167: 47 }, 24),
  tn("그린타운(우성2)", "중동", { 59: 91, 84: 167 }, 22),
  tn("그린타운(한신)", "중동", { 113: 33, 133: 151, 149: 37, 184: 13 }, 25),
  tn("그린타운(한양)", "중동", { 101: 80, 121: 1, 134: 79, 165: 45 }, 25),
];

test("buildTradeMap: 그린타운 4개 단지는 괄호 안 건설사 이름으로 갈린다", () => {
  assert.deepEqual(namesByComplex(buildTradeMap(GREEN_COMPLEXES, GREEN_TRADES)), {
    "1407": ["그린타운(금호)", "그린타운(한양)"],
    "1408": ["그린타운(삼성)", "그린타운(우성1)"],
    "1409": ["그린타운(우성2)"],
    "1410": ["그린타운(한신)"],
  });
});

test("buildTradeMap: 매물 이력이 없는 단지도 괄호 안 이름으로 갈린다", () => {
  const noProfile = GREEN_COMPLEXES.map((c) => ({ ...c, areas: {}, topFloor: null }));
  const got = namesByComplex(buildTradeMap(noProfile, GREEN_TRADES));
  assert.deepEqual(got["1407"], ["그린타운(금호)", "그린타운(한양)"]);
  assert.deepEqual(got["1410"], ["그린타운(한신)"]);
  assert.deepEqual(got["1409"], ["그린타운(우성2)"]);
});

// ── 제보 사례 2: 부평 부개동 대동 ────────────────────────────────────────

test("buildTradeMap: 지번 괄호가 다른 대동 두 단지는 각자 거래명만 갖는다", () => {
  const rows = buildTradeMap(
    [
      cx("2328", "대동(477-1)", "부개동", { 40: 10, 43: 12, 46: 12, 48: 6, 49: 4, 51: 4, 53: 1, 57: 3 }, 6, "28237"),
      cx("22322", "대동(494-1)", "부개동", { 84: 47 }, 15, "28237"),
    ],
    [
      tn("대동", "부개동", { 40: 107, 43: 133, 46: 89, 48: 81, 49: 3, 51: 37, 53: 28, 57: 33 }, 6, "28237"),
      tn("대동(494-1)", "부개동", { 84: 424 }, 15, "28237"),
    ]
  );
  assert.deepEqual(namesByComplex(rows), { "2328": ["대동"], "22322": ["대동(494-1)"] });
});

// ── 제보 사례 3: 부평 산곡동 뉴서울 ──────────────────────────────────────

test("buildTradeMap: 이름으로 못 가르는 뉴서울 1·2차는 면적이 더 맞는 쪽으로 갈린다", () => {
  const rows = buildTradeMap(
    [
      cx("2339", "뉴서울1차", "산곡동", { 57: 5, 66: 4, 74: 5, 84: 14, 105: 8 }, 18, "28237"),
      cx("2340", "뉴서울2차", "산곡동", { 74: 13, 84: 34, 129: 14 }, 17, "28237"),
    ],
    [
      tn("뉴서울(264-1)", "산곡동", { 74: 79, 84: 153, 129: 37 }, 17, "28237"),
      tn("뉴서울아파트", "산곡동", { 57: 10, 66: 36, 74: 57, 84: 274, 105: 27 }, 18, "28237"),
    ]
  );
  assert.deepEqual(namesByComplex(rows), { "2339": ["뉴서울아파트"], "2340": ["뉴서울(264-1)"] });
});

// ── 제보 사례 4: 부천 중동 복사골 ────────────────────────────────────────

test("buildTradeMap: 복사골(5층·41㎡)과 복사골건영은 면적으로 갈린다", () => {
  const rows = buildTradeMap(
    [
      cx("10962", "복사골", "중동", { 41: 6 }, 5),
      cx("25776", "복사골건영", "중동", { 39: 22, 56: 43, 78: 18, 84: 43 }, 19),
    ],
    [
      tn("복사골", "중동", { 41: 51, 50: 5 }, 5),
      tn("복사골(건영)", "중동", { 78: 78, 84: 143 }, 19),
      tn("복사골아파트", "중동", { 39: 165, 56: 312 }, 15),
    ]
  );
  assert.deepEqual(namesByComplex(rows), {
    "10962": ["복사골"],
    "25776": ["복사골(건영)", "복사골아파트"],
  });
});

// ── 제보 사례 5·6·7: 이름으로 못 푸는 곳은 수동 지정 ─────────────────────

const BUPYEONG_TRADES = [
  tn("부평LH2단지", "부평동", { 59: 298, 84: 202, 108: 52 }, 15, "28237"),
  tn("센트럴아파트", "부평동", { 56: 10, 59: 3, 60: 1, 61: 2 }, 12, "28237"),
];
const BUPYEONG_FOREST = cx("103413", "부평센트럴포레스트", "부평동", { 59: 33, 84: 71, 108: 13 }, 15, "28237");

test("buildTradeMap: 개명한 부평센트럴포레스트는 수동 지정으로 부평LH2단지에 붙는다", () => {
  const rows = buildTradeMap([BUPYEONG_FOREST], BUPYEONG_TRADES, TRADE_MAP_OVERRIDES);
  assert.deepEqual(namesByComplex(rows), { "103413": ["부평LH2단지"] });
});

test("buildTradeMap: 수동 지정으로만 풀리는 매핑 없는 단지", () => {
  const rows = buildTradeMap(
    [
      cx("3864", "세종주공6단지", "산본동", { 58: 154, 84: 12 }, 25, "41410"),
      cx("3564", "동양2차", "소하동", { 59: 5, 84: 8, 119: 13 }, 25, "41210"),
      cx("9347", "성원이화1차", "오전동", { 59: 3, 84: 5, 118: 11 }, 22, "41430"),
    ],
    [
      tn("세종", "산본동", { 58: 1507, 84: 115 }, 25, "41410"),
      tn("동양메이저1차", "소하동", { 59: 32, 84: 45, 117: 14, 121: 28 }, 24, "41210"),
      tn("동양메이저2차", "소하동", { 59: 56, 84: 284, 119: 107 }, 25, "41210"),
      tn("성원1차이화", "오전동", { 59: 69, 84: 101, 118: 72 }, 22, "41430"),
      tn("성원2차이화", "오전동", { 59: 31, 84: 42, 114: 15, 141: 13 }, 17, "41430"),
    ],
    TRADE_MAP_OVERRIDES
  );
  assert.deepEqual(namesByComplex(rows), {
    "3864": ["세종"],
    "3564": ["동양메이저2차"],
    "9347": ["성원1차이화"],
  });
});

test("buildTradeMap: 규칙만으로 풀리는 매핑 없던 단지 (괄호 안 이름·마을 이름)", () => {
  const rows = buildTradeMap(
    [
      cx("55", "건영3차", "신림동", { 58: 17, 69: 30, 84: 12 }, 15, "11620"),
      cx("1414", "꿈삼환한진", "중동", { 59: 7, 81: 19, 101: 3, 134: 46 }, 22),
      cx("1421", "미리내롯데", "중동", { 64: 14, 71: 5, 84: 10 }, 26),
      cx("8283", "미리내은하수타운", "중동", { 33: 100, 42: 15, 54: 12 }, 20),
      cx("1419", "미리내금호,한양,한신", "중동", { 41: 37, 84: 28 }, 25),
      cx("1420", "미리내동성", "중동", { 52: 37, 84: 25 }, 25),
      cx("3611", "백송풍림아이원", "상동", { 59: 29 }, 23),
    ],
    [
      tn("LIG대학마을(건영아파트3차)", "신림동", { 58: 166, 69: 158, 84: 185 }, 15, "11620"),
      tn("건영1", "신림동", { 41: 153, 60: 92, 74: 66 }, 12, "11620"),
      tn("건영2", "신림동", { 43: 83, 59: 78, 73: 32 }, 13, "11620"),
      tn("건영4", "신림동", { 84: 129 }, 19, "11620"),
      tn("꿈마을(건영)", "중동", { 59: 28, 85: 55, 101: 12, 133: 38 }, 20),
      tn("꿈마을(동아)", "중동", { 59: 46, 84: 92, 101: 19, 134: 48 }, 22),
      tn("꿈마을(삼환)", "중동", { 59: 33, 81: 94, 101: 16, 134: 47 }, 22),
      tn("꿈마을(서안)", "중동", { 59: 43, 84: 53, 101: 12, 133: 28 }, 20),
      tn("꿈마을(한진)", "중동", { 59: 46, 81: 86, 101: 26, 134: 42 }, 22),
      tn("미리내마을(금호)", "중동", { 41: 135, 84: 82 }, 25),
      tn("미리내마을(동성)", "중동", { 52: 220, 78: 83, 84: 334 }, 25),
      tn("미리내마을(롯데1)", "중동", { 33: 368, 42: 152 }, 15),
      tn("미리내마을(롯데2)", "중동", { 64: 208, 71: 156, 84: 165 }, 26),
      tn("미리내마을(삼성)", "중동", { 33: 102, 42: 27, 54: 180 }, 20),
      tn("미리내마을(우성)", "중동", { 33: 337, 42: 98 }, 17),
      tn("미리내마을(한신)", "중동", { 41: 124, 84: 73 }, 23),
      tn("미리내마을(한양)", "중동", { 41: 147, 84: 109 }, 25),
      tn("백송마을(동남디아망)", "상동", { 83: 215, 84: 112 }, 23),
      tn("백송마을(상록LG)", "상동", { 84: 297 }, 24),
      tn("백송마을(풍림아이원)", "상동", { 59: 634 }, 23),
    ]
  );
  assert.deepEqual(namesByComplex(rows), {
    "55": ["LIG대학마을(건영아파트3차)"],
    "1414": ["꿈마을(삼환)", "꿈마을(한진)"],
    "1421": ["미리내마을(롯데2)"],
    "8283": ["미리내마을(롯데1)", "미리내마을(삼성)", "미리내마을(우성)"],
    "1419": ["미리내마을(금호)", "미리내마을(한신)", "미리내마을(한양)"],
    "1420": ["미리내마을(동성)"],
    "3611": ["백송마을(풍림아이원)"],
  });
});

test("buildTradeMap: 소사본동 '주공'은 면적 조건으로 주공1단지와 주공3단지에 나뉜다", () => {
  const rows = buildTradeMap(
    [
      cx("3960", "주공1단지", "소사본동", { 37: 14, 58: 85 }, 15, "41194"),
      cx("18957", "주공3단지", "소사본동", { 59: 24 }, 20, "41194"),
      cx("14462", "소새울역중흥S클래스", "소사본동", { 75: 21, 84: 82 }, 20, "41194"),
    ],
    [
      tn("주공", "소사본동", { 37: 143, 58: 892, 59: 253 }, 20, "41194"),
      tn("주공뜨란채", "소사본동", { 75: 148, 84: 585 }, 20, "41194"),
      tn("소새울역중흥에스클래스", "소사본동", { 75: 13, 84: 71 }, 20, "41194"),
    ],
    TRADE_MAP_OVERRIDES
  );
  const sorted = [...rows].sort((a, b) => (a.complexNo + a.aptName).localeCompare(b.complexNo + b.aptName));
  assert.deepEqual(sorted, [
    { complexNo: "14462", sgg: "41194", umd: "소사본동", aptName: "소새울역중흥에스클래스", areaMin: null, areaMax: null },
    { complexNo: "14462", sgg: "41194", umd: "소사본동", aptName: "주공뜨란채", areaMin: null, areaMax: null },
    { complexNo: "18957", sgg: "41194", umd: "소사본동", aptName: "주공", areaMin: 59, areaMax: null },
    { complexNo: "3960", sgg: "41194", umd: "소사본동", aptName: "주공", areaMin: null, areaMax: 59 },
  ]);
});

// ── 수동 지정의 경계 ─────────────────────────────────────────────────────

const OVERRIDE_SAMPLE: TradeMapOverride[] = [
  { complexNo: "103413", name: "부평센트럴포레스트", umd: "부평동", trades: [{ aptName: "부평LH2단지" }], note: "시험" },
];

test("buildTradeMap: 수동 지정이 없으면 이름 포함 규칙대로 센트럴아파트에 붙는다", () => {
  assert.deepEqual(namesByComplex(buildTradeMap([BUPYEONG_FOREST], BUPYEONG_TRADES)), {
    "103413": ["센트럴아파트"],
  });
});

test("buildTradeMap: 수동 지정한 거래명이 그 동에 없으면 그 줄은 만들지 않는다", () => {
  const rows = buildTradeMap([BUPYEONG_FOREST], [BUPYEONG_TRADES[1]], OVERRIDE_SAMPLE);
  assert.deepEqual(rows, []);
});

test("buildTradeMap: 수동 지정한 단지가 없으면 아무 줄도 더하지 않는다", () => {
  const other = cx("999", "센트럴아파트", "부평동", { 56: 5 }, 12, "28237");
  assert.deepEqual(namesByComplex(buildTradeMap([other], BUPYEONG_TRADES, OVERRIDE_SAMPLE)), {
    "999": ["센트럴아파트"],
  });
});

// ── 면적 대조의 경계 ─────────────────────────────────────────────────────

test("buildTradeMap: 이름이 같고 후보가 하나뿐이면 면적이 안 겹쳐도 남긴다", () => {
  const rows = buildTradeMap(
    [cx("157025", "글로리아", "심곡동", { 84: 3 }, 20, "41194")],
    [tn("글로리아", "심곡동", { 25: 1, 59: 4, 73: 2 }, 20, "41194")]
  );
  assert.deepEqual(namesByComplex(rows), { "157025": ["글로리아"] });
});

const WEAK_TRADE = (n: number) => [tn("마곡서광(치현마을)", "방화동", { 59: n }, 16, "11500")];

test("buildTradeMap: 이름이 일부만 맞고 면적이 전혀 안 겹치면 버린다 (매물 3건·거래 5건 이상)", () => {
  const c = cx("10010", "마곡서광2차", "방화동", { 100: 3 }, 11, "11500");
  assert.deepEqual(buildTradeMap([c], WEAK_TRADE(5)), []);
});

test("buildTradeMap: 매물이 2건뿐이면 면적이 안 겹쳐도 버리지 않는다", () => {
  const c = cx("10010", "마곡서광2차", "방화동", { 100: 2 }, 11, "11500");
  assert.deepEqual(namesByComplex(buildTradeMap([c], WEAK_TRADE(5))), { "10010": ["마곡서광(치현마을)"] });
});

test("buildTradeMap: 거래가 4건뿐이면 면적이 안 겹쳐도 버리지 않는다", () => {
  const c = cx("10010", "마곡서광2차", "방화동", { 100: 3 }, 11, "11500");
  assert.deepEqual(namesByComplex(buildTradeMap([c], WEAK_TRADE(4))), { "10010": ["마곡서광(치현마을)"] });
});

test("buildTradeMap: 면적 차이 1㎡ 는 겹치는 것으로 본다", () => {
  const c = cx("10010", "마곡서광2차", "방화동", { 60: 3 }, 11, "11500");
  assert.deepEqual(namesByComplex(buildTradeMap([c], WEAK_TRADE(5))), { "10010": ["마곡서광(치현마을)"] });
});

test("buildTradeMap: 프로필이 같은 A·B단지는 한 거래명을 함께 쓴다", () => {
  const rows = buildTradeMap(
    [
      cx("A", "부천중동역푸르지오2차A단지", "송내동", { 59: 20, 84: 30 }, 20, "41194"),
      cx("B", "부천중동역푸르지오2차B단지", "송내동", { 59: 25, 84: 28 }, 20, "41194"),
    ],
    [tn("중동역푸르지오2차", "송내동", { 59: 150, 84: 200 }, 20, "41194")]
  );
  assert.deepEqual(namesByComplex(rows), { A: ["중동역푸르지오2차"], B: ["중동역푸르지오2차"] });
});

test("buildTradeMap: 결과 순서는 입력 순서와 무관하다", () => {
  const a = buildTradeMap(GREEN_COMPLEXES, GREEN_TRADES);
  const b = buildTradeMap([...GREEN_COMPLEXES].reverse(), [...GREEN_TRADES].reverse());
  assert.deepEqual(a, b);
});

test("buildTradeMap: 단지도 거래도 없으면 빈 배열", () => {
  assert.deepEqual(buildTradeMap([], []), []);
});

// ── 이름 등급 ────────────────────────────────────────────────────────────

test("nameTier: 같은 이름 (표기 차이만 있음) = 4", () => {
  assert.equal(nameTier("미리내동성", "미리내마을(동성)"), 4);
  assert.equal(nameTier("그린타운우성2차", "그린타운(우성2)"), 4);
  assert.equal(nameTier("복사골건영", "복사골(건영)"), 4);
  assert.equal(nameTier("현대(813)", "현대(813-0)"), 4);
  assert.equal(nameTier("미도아파트2차", "미도2차"), 4);
  assert.equal(nameTier("e편한세상광명", "이편한세상광명"), 4);
  assert.equal(nameTier("주공제1단지", "주공1단지"), 4);
  assert.equal(nameTier("한울(272-10,주상복합)", "한울(272-10)"), 4);
  assert.equal(nameTier("종암SK", "종암에스케이"), 4);
});

test("nameTier: 괄호 안 이름이 단지명에 들어 있음 = 3", () => {
  assert.equal(nameTier("그린타운금호한양", "그린타운(금호)"), 3);
  assert.equal(nameTier("그린타운삼성,우성", "그린타운(우성1)"), 3);
  assert.equal(nameTier("꿈삼환한진", "꿈마을(한진)"), 3);
  assert.equal(nameTier("건영3차", "LIG대학마을(건영아파트3차)"), 3);
});

test("nameTier: 괄호 밖 이름만 같음 = 2, 한쪽이 다른 쪽을 포함 = 1", () => {
  assert.equal(nameTier("대동(477-1)", "대동"), 2);
  assert.equal(nameTier("그린타운금호한양", "그린타운(삼성)"), 1);
  assert.equal(nameTier("뉴서울1차", "뉴서울아파트"), 1);
  assert.equal(nameTier("미리내은하수타운", "미리내마을(롯데1)"), 1);
});

test("nameTier: 후보가 아님 = 0", () => {
  assert.equal(nameTier("대동(477-1)", "대동(494-1)"), 0); // 지번이 다름
  assert.equal(nameTier("계명(56-29)", "계명(350-34)"), 0);
  assert.equal(nameTier("만수주공11단지", "만수주공1단지"), 0); // 숫자가 이어지는 자리에서 잘린 포함
  assert.equal(nameTier("주공1단지", "주공"), 0); // 두 글자 이름은 포함으로 보지 않음
  assert.equal(nameTier("세종주공6단지", "세종"), 0);
  assert.equal(nameTier("아파트", "마을"), 0); // 정규화하면 빈 이름
});

test("nameTier: 숫자 경계가 맞는 포함은 후보다", () => {
  assert.equal(nameTier("만수주공11단지", "주공11단지"), 1);
});

// ── 분석 폴더 ALIAS(사람이 맞춘 값)와 어긋나던 두 유형 ────────────────────

test("nameTier: 괄호 안 이름의 숫자가 단지명의 숫자와 다르면 괄호 안 이름으로 치지 않는다", () => {
  assert.equal(nameTier("신원당9단지태영", "신원당(태영9)"), 3);
  assert.equal(nameTier("신원당9단지태영", "신원당(태영2)"), 1);
  assert.equal(nameTier("신원당2단지태영", "신원당(태영2)"), 3);
  // 단지명에 숫자가 없으면 숫자로는 못 가른다 — 면적 대조에 맡긴다
  assert.equal(nameTier("미리내롯데", "미리내마을(롯데1)"), 3);
  assert.equal(nameTier("미리내롯데", "미리내마을(롯데2)"), 3);
  // "19" 안의 "9" 는 같은 숫자가 아니다
  assert.equal(nameTier("신원당19단지태영", "신원당(태영9)"), 1);
});

test("buildTradeMap: 신원당 태영 2·9단지는 단지 번호로 갈린다", () => {
  const areas = { 59: 20, 84: 30 };
  const rows = buildTradeMap(
    [cx("1493", "신원당9단지태영", "성사동", areas, 20, "41281"), cx("1490", "신원당2단지태영", "성사동", areas, 20, "41281")],
    [tn("신원당(태영2)", "성사동", { 59: 90, 84: 120 }, 20, "41281"), tn("신원당(태영9)", "성사동", { 59: 80, 84: 110 }, 20, "41281")]
  );
  assert.deepEqual(namesByComplex(rows), { "1490": ["신원당(태영2)"], "1493": ["신원당(태영9)"] });
});

test("buildTradeMap: 단지명에 든 두 거래명 중 한쪽이 다른 쪽에 포함되면 더 긴 이름만 잇는다", () => {
  // 2차의 59㎡ 는 매물 이력에 없어 면적만으로는 '푸르지오'(1차)를 떼어 내지 못한다
  const rows = buildTradeMap(
    [
      cx("12683", "부천중동역푸르지오", "송내동", { 59: 40, 84: 137 }, 25, "41194"),
      cx("26076", "부천중동역푸르지오2차A단지", "송내동", { 84: 39, 109: 50, 120: 18, 121: 10 }, 20, "41194"),
      cx("26077", "부천중동역푸르지오2차B단지", "송내동", { 84: 60, 109: 28 }, 18, "41194"),
    ],
    [
      tn("푸르지오", "송내동", { 59: 213, 84: 456 }, 25, "41194"),
      tn("중동역푸르지오2차", "송내동", { 59: 129, 84: 379, 109: 55, 120: 23, 121: 14 }, 20, "41194"),
    ]
  );
  assert.deepEqual(namesByComplex(rows), {
    "12683": ["푸르지오"],
    "26076": ["중동역푸르지오2차"],
    "26077": ["중동역푸르지오2차"],
  });
});

test("buildTradeMap: 서로 포함 관계가 아닌 거래명은 둘 다 잇는다", () => {
  const rows = buildTradeMap(
    [cx("8283", "미리내은하수타운", "중동", { 33: 100, 42: 15, 54: 12 }, 20)],
    [tn("미리내마을(롯데1)", "중동", { 33: 368, 42: 152 }, 15), tn("미리내마을(삼성)", "중동", { 33: 102, 42: 27, 54: 180 }, 20)]
  );
  assert.deepEqual(namesByComplex(rows), { "8283": ["미리내마을(롯데1)", "미리내마을(삼성)"] });
});

// ── 숫자가 이어 붙거나 '마을'을 떼어 이름이 짧아지는 경우 ──────────────────

test("nameTier: 쉼표로 나열한 차수는 각각의 차수 이름과 같다", () => {
  assert.equal(nameTier("한양2,3,4차", "한양2"), 4);
  assert.equal(nameTier("한양2,3,4차", "한양4"), 4);
  assert.equal(nameTier("한양2,3,4차", "한양5"), 0);
  assert.equal(nameTier("한양2,3,4차", "한양234"), 0);
  assert.equal(nameTier("신도림대림1,2차(e편한세상)", "대림1"), 1);
  assert.equal(nameTier("신도림대림1,2차(e편한세상)", "대림2"), 1);
  assert.equal(nameTier("신도림대림1,2차(e편한세상)", "대림12"), 0);
});

test("nameTier: 단지 번호와 차수는 한 숫자로 붙지 않는다", () => {
  assert.equal(nameTier("한라주공4단지1차", "한라주공4"), 1);
  assert.equal(nameTier("한라주공4단지2차", "한라주공4-2"), 4);
  assert.equal(nameTier("한라주공4단지1차", "한라주공4-2"), 0);
  assert.equal(nameTier("한라주공4단지1차", "한라주공41"), 0);
});

test("nameTier: '마을'을 떼면 두 글자가 되는 이름도 '마을'까지 넣어 포함을 본다", () => {
  assert.equal(nameTier("승기마을", "승기마을,연수1차시영"), 1);
  assert.equal(nameTier("푸른마을", "푸른마을아파트101동~111동"), 1);
  // '마을'을 뗀 두 글자만 겹치는 것은 포함이 아니다
  assert.equal(nameTier("한솔솔파크5단지", "한솔마을(주공4)"), 0);
  assert.equal(nameTier("꿈삼환한진", "꿈마을(건영)"), 0);
});

// ── 동 이름 접두·어순 (2026-12-23 매핑 없는 단지 후보 검토에서 나온 유형) ──

test("nameTier: 양쪽에 동 이름이 있고 '동' 글자만 다르면 같은 이름으로 본다 = 3", () => {
  assert.equal(nameTier("신림쌍용", "신림동쌍용아파트", "신림동"), 3);
  assert.equal(nameTier("쌍문삼성래미안", "쌍문동삼성래미안", "쌍문동"), 3);
});

test("nameTier: 한쪽에만 동 이름이 붙었으면 포함과 같은 등급이다 = 1 (두 글자 이름도)", () => {
  assert.equal(nameTier("정릉대우", "대우", "정릉동"), 1);
  // "신림동부" = 신림 + 동부
  assert.equal(nameTier("신림동부", "동부", "신림동"), 1);
  // 동 이름 뒤에 "N가"가 붙은 법정동
  assert.equal(nameTier("대우", "당산대우", "당산동2가"), 1);
});

test("nameTier: 동 이름이 한 글자 어간이면 '동'까지 붙은 꼴만 뗀다", () => {
  assert.equal(nameTier("창동대우", "대우", "창동"), 1);
  assert.equal(nameTier("중흥", "흥", "중동"), 0);
  assert.equal(nameTier("중대우", "대우", "중동"), 0);
});

test("nameTier: 동 이름을 떼고 한 글자만 남으면 떼지 않는다", () => {
  assert.equal(nameTier("신림동부", "부", "신림동"), 0);
});

test("nameTier: 동 이름을 주지 않거나 다른 동이면 동 이름을 떼지 않는다", () => {
  assert.equal(nameTier("신림쌍용", "신림동쌍용아파트"), 0);
  assert.equal(nameTier("정릉대우", "대우", "길음동"), 0);
});

test("nameTier: 차수·단지 번호의 자리만 다르면 같은 이름으로 본다 = 3", () => {
  assert.equal(nameTier("마전풍림아이원3차", "마전3차풍림아이원", "마전동"), 3);
  assert.equal(nameTier("위시티일산1단지자이", "위시티일산자이1단지", "식사동"), 3);
  assert.equal(nameTier("행신SKVIEW3차", "행신3차SKVIEW", "행신동"), 3);
});

test("nameTier: 번호가 다르면 자리만 다른 이름이 아니다", () => {
  assert.equal(nameTier("마전풍림아이원3차", "마전1차풍림아이원아파트", "마전동"), 0);
  assert.equal(nameTier("행신SKVIEW2차", "행신3차SKVIEW", "행신동"), 0);
});

test("nameTier: 두 낱말의 앞뒤만 바뀐 이름도 같은 이름으로 본다 = 3", () => {
  assert.equal(nameTier("송도아이파크", "아이파크송도", "송도동"), 3);
  assert.equal(nameTier("별빛마을대성유니드", "대성유니드별빛마을", "만수동"), 3);
});

test("nameTier: 세 글자 이하이거나 한 글자만 옮긴 이름은 앞뒤가 바뀐 것으로 보지 않는다", () => {
  assert.equal(nameTier("동신", "신동", "송내동"), 0);
  assert.equal(nameTier("신동아", "동아신", "송내동"), 0);
  assert.equal(nameTier("가나다라", "나다라가", "송내동"), 0);
});

test("nameTier: 양쪽에 동 이름이 있으면 번호 자리가 함께 달라도 = 3", () => {
  assert.equal(nameTier("방화태승훼미리2차", "방화동2차태승훼미리", "방화동"), 3);
});

test("nameTier: 한쪽에만 동 이름이 붙고 번호 자리도 다르면 = 1", () => {
  assert.equal(nameTier("목동3차월드메르디앙", "월드메르디앙3", "목동"), 1);
});

test("buildTradeMap: 마전풍림아이원 1·2·3차는 차수가 같은 거래명만 갖는다", () => {
  const rows = buildTradeMap(
    [
      cx("11043", "마전풍림아이원1차", "마전동", { 84: 14 }, 14, "28290"),
      cx("13390", "마전풍림아이원2차", "마전동", { 84: 8 }, 15, "28290"),
      cx("18908", "마전풍림아이원3차", "마전동", { 84: 24 }, 12, "28290"),
    ],
    [
      tn("마전1차풍림아이원아파트", "마전동", { 65: 1, 84: 191 }, 14, "28290"),
      tn("마전2차풍림아이원", "마전동", { 84: 81 }, 15, "28290"),
      tn("마전3차풍림아이원", "마전동", { 84: 210 }, 12, "28290"),
    ]
  );
  assert.deepEqual(namesByComplex(rows), {
    "11043": ["마전1차풍림아이원아파트"],
    "13390": ["마전2차풍림아이원"],
    "18908": ["마전3차풍림아이원"],
  });
});

test("buildTradeMap: 동 이름을 뗀 이름이 같은 단지보다 이름이 그대로 같은 단지가 거래명을 갖는다", () => {
  const rows = buildTradeMap(
    [
      cx("A", "대우", "정릉동", { 59: 10, 84: 10 }, 18, "11290"),
      cx("B", "정릉대우", "정릉동", { 59: 10, 84: 10 }, 18, "11290"),
    ],
    [tn("대우", "정릉동", { 59: 136, 84: 91 }, 18, "11290")]
  );
  assert.deepEqual(namesByComplex(rows), { A: ["대우"] });
});

test("buildTradeMap: 동 이름만 붙은 단지는 그 동의 두 글자 거래명에 붙는다", () => {
  const rows = buildTradeMap(
    [cx("1186", "정릉대우", "정릉동", { 43: 46, 59: 23, 84: 22, 114: 18 }, 18, "11290")],
    [tn("대우", "정릉동", { 43: 221, 59: 136, 84: 91, 114: 44 }, 18, "11290")]
  );
  assert.deepEqual(namesByComplex(rows), { "1186": ["대우"] });
});

test("buildTradeMap: 한쪽에만 동 이름이 붙은 단지는 포함으로 맞은 단지를 밀어내지 않는다", () => {
  // 2026-12-23 원본: 목동 '대원칸타빌'(94건)은 두 단지가 함께 쓴다. 이름만으로는 어느 쪽인지 가를 수 없다
  const rows = buildTradeMap(
    [cx("3434", "대원칸타빌1차", "목동", {}, null, "11470"), cx("9797", "목동대원칸타빌", "목동", {}, null, "11470")],
    [tn("대원칸타빌", "목동", { 81: 29, 84: 51, 107: 14 }, 16, "11470")]
  );
  assert.deepEqual(namesByComplex(rows), { "3434": ["대원칸타빌"], "9797": ["대원칸타빌"] });
});

test("buildTradeMap: 동 이름까지 같은 단지가 있으면 동 이름 없는 단지는 그 거래명을 갖지 않는다", () => {
  const rows = buildTradeMap(
    [
      cx("14188", "개성하이뷰", "산본동", { 66: 3, 71: 2, 76: 3, 77: 6 }, 10, "41410"),
      cx("X", "산본개성하이뷰", "산본동", {}, null, "41410"),
    ],
    [
      tn("개성하이뷰(101동)", "산본동", { 76: 7 }, 10, "41410"),
      tn("산본동개성하이뷰", "산본동", { 63: 12, 65: 11, 67: 19, 77: 9, 78: 13, 80: 12 }, 10, "41410"),
    ]
  );
  assert.deepEqual(namesByComplex(rows), { "14188": ["개성하이뷰(101동)"], X: ["산본동개성하이뷰"] });
});

// 한쪽에만 동 이름이 붙어서 맞은 이름은 근거가 약하다 — 면적·층이 맞을 때만 잇는다

test("buildTradeMap: 매물 이력이 없는 단지는 한쪽에만 동 이름이 붙은 거래명에 잇지 않는다", () => {
  // 2026-12-23 원본: 명일동 '우성(356)'은 77세대인데 '명일우성'은 314건 — 다른 단지다
  const rows = buildTradeMap(
    [cx("18555", "우성(356)", "명일동", {}, null, "11740")],
    [tn("명일우성", "명일동", { 84: 173, 133: 141 }, 15, "11740")]
  );
  assert.deepEqual(rows, []);
});

test("buildTradeMap: 한쪽에만 동 이름이 붙은 거래명은 거래의 80% 이상이 매물 면적일 때만 잇는다", () => {
  const complex = [cx("C", "정릉대우", "정릉동", { 84: 10 }, 18, "11290")];
  const at80 = buildTradeMap(complex, [tn("대우", "정릉동", { 59: 20, 84: 80 }, 18, "11290")]);
  assert.deepEqual(namesByComplex(at80), { C: ["대우"] });
  const at79 = buildTradeMap(complex, [tn("대우", "정릉동", { 59: 21, 84: 79 }, 18, "11290")]);
  assert.deepEqual(at79, []);
});

test("buildTradeMap: 한쪽에만 동 이름이 붙은 거래명은 거래 최고층이 단지 최고층 이하일 때만 잇는다", () => {
  const complex = [cx("C", "정릉대우", "정릉동", { 84: 10 }, 18, "11290")];
  const same = buildTradeMap(complex, [tn("대우", "정릉동", { 84: 80 }, 18, "11290")]);
  assert.deepEqual(namesByComplex(same), { C: ["대우"] });
  const over = buildTradeMap(complex, [tn("대우", "정릉동", { 84: 80 }, 19, "11290")]);
  assert.deepEqual(over, []);
});

test("buildTradeMap: 세 글자 이상 포함으로 맞은 이름은 매물 이력이 없어도 잇는다", () => {
  const rows = buildTradeMap(
    [cx("9797", "목동대원칸타빌", "목동", {}, null, "11470")],
    [tn("대원칸타빌", "목동", { 81: 29, 84: 51, 107: 14 }, 16, "11470")]
  );
  assert.deepEqual(namesByComplex(rows), { "9797": ["대원칸타빌"] });
});

// ── 2026-12-23 매핑 없는 단지 후보 검토에서 넣은 수동 지정 ───────────────

test("buildTradeMap: 설악주공8단지는 수동 지정으로 '설악'과 '설악2'를, 주몽주공10단지는 '주몽2-10'을 갖는다", () => {
  const rows = buildTradeMap(
    [
      cx("2630", "설악주공8단지", "산본동", { 36: 3, 43: 29, 49: 57 }, 25, "41410"),
      cx("2906", "주몽주공10단지", "산본동", { 37: 13, 42: 14, 49: 49 }, 25, "41410"),
    ],
    [
      tn("설악", "산본동", { 43: 439 }, 15, "41410"),
      tn("설악2", "산본동", { 36: 129, 49: 698 }, 25, "41410"),
      tn("주몽2-10", "산본동", { 37: 153, 42: 328, 49: 418 }, 25, "41410"),
    ],
    TRADE_MAP_OVERRIDES
  );
  assert.deepEqual(namesByComplex(rows), { "2630": ["설악", "설악2"], "2906": ["주몽2-10"] });
});

test("buildTradeMap: 로마자 표기가 다른 인천SK스카이뷰는 수동 지정으로 붙는다", () => {
  const rows = buildTradeMap(
    [cx("107437", "인천SK스카이뷰", "용현동", { 59: 169, 84: 392, 95: 110 }, 40, "28177")],
    [tn("인천 SK Sky VIEW", "용현동", { 59: 530, 84: 939, 95: 87 }, 40, "28177")],
    TRADE_MAP_OVERRIDES
  );
  assert.deepEqual(namesByComplex(rows), { "107437": ["인천 SK Sky VIEW"] });
});

test("buildTradeMap: 거래명이 바뀐 부천중동역푸르지오2차B단지는 옛 이름과 새 이름을 함께 갖는다", () => {
  const rows = buildTradeMap(
    [
      cx("26076", "부천중동역푸르지오2차A단지", "송내동", { 59: 40, 84: 60, 120: 17 }, 20, "41194"),
      cx("26077", "부천중동역푸르지오2차B단지", "송내동", { 84: 60, 109: 28 }, 18, "41194"),
    ],
    [
      tn("중동역푸르지오2차", "송내동", { 59: 129, 84: 379, 109: 55, 120: 23, 121: 14 }, 20, "41194"),
      tn("부천중동역2차푸르지오(B단지)", "송내동", { 84: 23, 109: 2 }, 18, "41194"),
    ],
    TRADE_MAP_OVERRIDES
  );
  assert.deepEqual(namesByComplex(rows), {
    "26076": ["중동역푸르지오2차"],
    "26077": ["부천중동역2차푸르지오(B단지)", "중동역푸르지오2차"],
  });
});

test("TRADE_MAP_OVERRIDES: 단지마다 한 번만 나오고, 거래명과 근거가 비어 있지 않다", () => {
  const seen = new Set<string>();
  for (const o of TRADE_MAP_OVERRIDES) {
    assert.ok(!seen.has(o.complexNo), `단지 ${o.complexNo}(${o.name}) 중복`);
    seen.add(o.complexNo);
    assert.ok(o.trades.length > 0 && o.trades.every((t) => t.aptName.length > 0), `단지 ${o.complexNo} 거래명 없음`);
    assert.ok(o.note.length > 0, `단지 ${o.complexNo} 근거 없음`);
  }
});
