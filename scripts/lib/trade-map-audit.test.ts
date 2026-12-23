/** 단지↔실거래 매칭 점검 테스트 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditTradeMap, type AuditTrade } from "./trade-map-audit";
import type { ComplexProfile, TradeMapRow } from "./trade-map";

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
