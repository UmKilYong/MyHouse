/** 단지↔실거래 매칭 점검 테스트 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditTradeMap, suggestUnmapped, type AuditTrade } from "./trade-map-audit";
import type { ComplexProfile, TradeMapRow, TradeNameProfile } from "./trade-map";

const SGG = "41192";
const cx = (complexNo: string, name: string, areas: Record<number, number>, topFloor: number | null): ComplexProfile => ({
  complexNo, name, sgg: SGG, umd: "중동", areas, topFloor,
});
const row = (complexNo: string, aptName: string, areaMin: number | null = null, areaMax: number | null = null): TradeMapRow => ({
  complexNo, sgg: SGG, umd: "중동", aptName, areaMin, areaMax,
});
const tr = (aptName: string, area: number, floor: number | null, n: number): AuditTrade => ({
  sgg: SGG, umd: "중동", aptName, area, floor, n,
});

test("auditTradeMap: 단지 최고층보다 높은 층의 거래가 2건 이상이면 '층 초과'", () => {
  const got = auditTradeMap(
    [cx("10962", "복사골", { 41: 6 }, 5)],
    [row("10962", "복사골아파트")],
    [tr("복사골아파트", 41.3, 12, 2), tr("복사골아파트", 41.3, 5, 4)]
  );
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].reasons, ["층 초과"]);
  assert.equal(got[0].floorOver, 2);
  assert.equal(got[0].trades, 6);
  assert.equal(got[0].topFloor, 5);
});

test("auditTradeMap: 층 초과 거래가 1건이거나 최고층과 같은 층이면 뽑지 않는다", () => {
  const got = auditTradeMap(
    [cx("10962", "복사골", { 41: 6 }, 5)],
    [row("10962", "복사골")],
    [tr("복사골", 41.3, 6, 1), tr("복사골", 41.3, 5, 9)]
  );
  assert.deepEqual(got, []);
});

test("auditTradeMap: 매물에 없는 면적 거래가 3건 이상이고 30% 이상이면 '없는 면적'", () => {
  const got = auditTradeMap(
    [cx("1", "가나다", { 84: 5 }, 20)],
    [row("1", "가나다")],
    [tr("가나다", 84.9, 3, 7), tr("가나다", 59.8, 3, 3)]
  );
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].reasons, ["없는 면적"]);
  assert.equal(got[0].offArea, 3);
  assert.deepEqual(got[0].offAreas, { 59: 3 });
  assert.deepEqual(got[0].listingAreas, [84]);
});

test("auditTradeMap: 없는 면적 거래가 2건이거나 30% 미만이면 뽑지 않는다", () => {
  const c = [cx("1", "가나다", { 84: 5 }, 20)];
  const m = [row("1", "가나다")];
  assert.deepEqual(auditTradeMap(c, m, [tr("가나다", 84.9, 3, 2), tr("가나다", 59.8, 3, 2)]), []);
  // 3건 / 11건 = 27%
  assert.deepEqual(auditTradeMap(c, m, [tr("가나다", 84.9, 3, 8), tr("가나다", 59.8, 3, 3)]), []);
});

test("auditTradeMap: 면적 차이 1㎡ 는 매물에 있는 면적으로 본다", () => {
  const got = auditTradeMap([cx("1", "가나다", { 84: 5 }, 20)], [row("1", "가나다")], [tr("가나다", 85.2, 3, 9)]);
  assert.deepEqual(got, []);
});

test("auditTradeMap: 비율 기준을 옵션으로 바꿀 수 있다", () => {
  const got = auditTradeMap(
    [cx("1", "가나다", { 84: 5 }, 20)],
    [row("1", "가나다")],
    [tr("가나다", 84.9, 3, 8), tr("가나다", 59.8, 3, 3)],
    { offAreaRatio: 0.1 }
  );
  assert.deepEqual(got.map((f) => f.reasons), [["없는 면적"]]);
});

test("auditTradeMap: 여러 단지가 같은 거래명을 쓰면 '거래명 공유'", () => {
  const got = auditTradeMap(
    [cx("1407", "그린타운금호한양", { 101: 3 }, 25), cx("1408", "그린타운삼성,우성", { 101: 3 }, 25)],
    [row("1407", "그린타운(금호)"), row("1408", "그린타운(금호)")],
    [tr("그린타운(금호)", 101.9, 3, 5)]
  );
  assert.deepEqual(
    got.map((f) => [f.complexNo, f.reasons, f.sharedWith]),
    [
      ["1407", ["거래명 공유"], ["1408"]],
      ["1408", ["거래명 공유"], ["1407"]],
    ]
  );
});

test("auditTradeMap: 면적 조건으로 나눈 거래명은 공유가 아니고, 거래도 조건 안의 것만 센다", () => {
  const got = auditTradeMap(
    [cx("3960", "주공1단지", { 37: 2, 58: 4 }, 15), cx("18957", "주공3단지", { 59: 3 }, 20)],
    [row("3960", "주공", null, 59), row("18957", "주공", 59, null)],
    // 59.45㎡ 는 20층까지 — 주공1단지(15층)에 섞이면 층 초과로 잡힌다
    [tr("주공", 37.67, 15, 4), tr("주공", 58.14, 14, 9), tr("주공", 59.45, 20, 6)]
  );
  assert.deepEqual(got, []);
});

test("auditTradeMap: 매물 이력이 없는 단지는 면적·층을 판단하지 않는다", () => {
  const got = auditTradeMap([cx("1", "가나다", {}, null)], [row("1", "가나다")], [tr("가나다", 59.8, 30, 9)]);
  assert.deepEqual(got, []);
});

test("auditTradeMap: 매핑이 없으면 빈 배열", () => {
  assert.deepEqual(auditTradeMap([cx("1", "가나다", { 84: 5 }, 20)], [], []), []);
});

// ── 매핑 없는 단지의 후보 ────────────────────────────────────────────────

const tname = (aptName: string, areas: Record<number, number>, maxFloor: number | null): TradeNameProfile => ({
  sgg: SGG, umd: "중동", aptName, areas, maxFloor,
});
const FOREST = cx("103413", "부평센트럴포레스트", { 59: 33, 84: 71, 108: 13 }, 15);
const LH2 = tname("부평LH2단지", { 59: 298, 84: 202, 108: 52 }, 15);

test("suggestUnmapped: 매핑 없는 단지에 면적·층이 맞는 미매핑 거래명을 후보로 낸다", () => {
  const got = suggestUnmapped([FOREST], [], [LH2, tname("센트럴아파트", { 56: 10, 59: 3, 60: 1, 61: 2 }, 12)]);
  assert.deepEqual(got, [
    {
      complexNo: "103413",
      name: "부평센트럴포레스트",
      sgg: SGG,
      umd: "중동",
      articles: 117,
      listingAreas: [59, 84, 108],
      topFloor: 15,
      candidates: [{ aptName: "부평LH2단지", trades: 552, areas: [59, 84, 108], maxFloor: 15 }],
    },
  ]);
});

test("suggestUnmapped: 이미 매핑이 있는 단지와 이미 다른 단지에 이어진 거래명은 빼고 본다", () => {
  assert.deepEqual(suggestUnmapped([FOREST], [row("103413", "센트럴아파트")], [LH2]), []);
  assert.deepEqual(suggestUnmapped([FOREST], [row("999", "부평LH2단지")], [LH2]), []);
});

test("suggestUnmapped: 매물 5건·거래 10건 미만이면 후보를 내지 않는다", () => {
  assert.deepEqual(suggestUnmapped([cx("1", "가", { 59: 4 }, 15)], [], [tname("나", { 59: 50 }, 15)]), []);
  assert.deepEqual(suggestUnmapped([cx("1", "가", { 59: 5 }, 15)], [], [tname("나", { 59: 9 }, 15)]), []);
  assert.equal(suggestUnmapped([cx("1", "가", { 59: 5 }, 15)], [], [tname("나", { 59: 10 }, 15)]).length, 1);
});

test("suggestUnmapped: 거래 면적의 90% 이상이 매물 면적이고, 매물의 90% 이상이 거래 면적이어야 한다", () => {
  const c = cx("1", "가", { 59: 9, 84: 1 }, 15);
  // 거래의 20% 가 매물에 없는 면적
  assert.deepEqual(suggestUnmapped([c], [], [tname("나", { 59: 80, 114: 20 }, 15)]), []);
  // 매물의 90% 가 거래 면적 — 통과
  assert.equal(suggestUnmapped([c], [], [tname("나", { 59: 100 }, 15)]).length, 1);
  // 매물의 80% 만 거래 면적
  assert.deepEqual(suggestUnmapped([cx("1", "가", { 59: 8, 84: 2 }, 15)], [], [tname("나", { 59: 100 }, 15)]), []);
});

test("suggestUnmapped: 거래 최고층이 단지 최고층보다 높거나 3층 넘게 낮으면 후보가 아니다", () => {
  const c = cx("1", "가", { 59: 10 }, 15);
  assert.deepEqual(suggestUnmapped([c], [], [tname("나", { 59: 50 }, 16)]), []);
  assert.deepEqual(suggestUnmapped([c], [], [tname("나", { 59: 50 }, 12)]), []);
  assert.equal(suggestUnmapped([c], [], [tname("나", { 59: 50 }, 13)]).length, 1);
  assert.deepEqual(suggestUnmapped([cx("1", "가", { 59: 10 }, null)], [], [tname("나", { 59: 50 }, 15)]), []);
});
