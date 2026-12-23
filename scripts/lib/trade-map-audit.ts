/**
 * 단지↔실거래 매칭 점검 (순수 함수) — 틀렸을 가능성이 있는 매핑을 뽑는다.
 * 기준 설명은 docs/trade-map.md "점검".
 */
import { AREA_TOLERANCE, type ComplexProfile, type TradeMapRow, type TradeNameProfile } from "./trade-map";

/** 거래 묶음: 같은 거래명·전용면적·층의 거래 수 (해제 제외, 점검 기간 안) */
export interface AuditTrade {
  sgg: string;
  umd: string;
  aptName: string;
  /** 전용면적 (실수 그대로) */
  area: number;
  floor: number | null;
  n: number;
}

export type AuditReason = "층 초과" | "없는 면적" | "거래명 공유";

export interface AuditFinding {
  complexNo: string;
  name: string;
  sgg: string;
  umd: string;
  reasons: AuditReason[];
  /** 이 단지에 이어진 거래 수 */
  trades: number;
  /** 단지 최고층보다 높은 층의 거래 수 */
  floorOver: number;
  /** 매물 이력에 없는 면적(±1㎡ 밖)의 거래 수 */
  offArea: number;
  /** 그 면적(정수 절사) → 거래 수 */
  offAreas: Record<number, number>;
  /** 같은 거래명을 함께 쓰는 다른 단지 번호 */
  sharedWith: string[];
  aptNames: string[];
  listingAreas: number[];
  topFloor: number | null;
}

export interface AuditOptions {
  /** 층 초과 거래가 이 건수 이상이면 뽑는다 (기본 2) */
  minFloorOver?: number;
  /** 없는 면적 거래가 이 건수 이상이고 (기본 3) */
  minOffArea?: number;
  /** 전체 거래 중 이 비율 이상이면 뽑는다 (기본 0.3) */
  offAreaRatio?: number;
}

export function auditTradeMap(
  complexes: ComplexProfile[],
  rows: TradeMapRow[],
  trades: AuditTrade[],
  opts: AuditOptions = {}
): AuditFinding[] {
  const minFloorOver = opts.minFloorOver ?? 2;
  const minOffArea = opts.minOffArea ?? 3;
  const offAreaRatio = opts.offAreaRatio ?? 0.3;

  const nameKey = (x: { sgg: string; umd: string; aptName: string }) => `${x.sgg}|${x.umd}|${x.aptName}`;
  const tradesByName = new Map<string, AuditTrade[]>();
  for (const t of trades) {
    if (!tradesByName.has(nameKey(t))) tradesByName.set(nameKey(t), []);
    tradesByName.get(nameKey(t))!.push(t);
  }
  const rowsByName = new Map<string, TradeMapRow[]>();
  const rowsByComplex = new Map<string, TradeMapRow[]>();
  for (const r of rows) {
    if (!rowsByName.has(nameKey(r))) rowsByName.set(nameKey(r), []);
    rowsByName.get(nameKey(r))!.push(r);
    if (!rowsByComplex.has(r.complexNo)) rowsByComplex.set(r.complexNo, []);
    rowsByComplex.get(r.complexNo)!.push(r);
  }
  const inRange = (r: TradeMapRow, area: number) =>
    (r.areaMin === null || area >= r.areaMin) && (r.areaMax === null || area < r.areaMax);
  // 면적 조건으로 서로 겹치지 않게 나눈 줄은 공유가 아니다
  const overlaps = (a: TradeMapRow, b: TradeMapRow) =>
    (a.areaMin ?? -Infinity) < (b.areaMax ?? Infinity) && (b.areaMin ?? -Infinity) < (a.areaMax ?? Infinity);

  const findings: AuditFinding[] = [];
  for (const c of complexes) {
    const mine = rowsByComplex.get(c.complexNo);
    if (!mine) continue;
    const listed = Object.keys(c.areas).map(Number);
    let count = 0;
    let floorOver = 0;
    let offArea = 0;
    const offAreas: Record<number, number> = {};
    const sharedWith = new Set<string>();
    for (const r of mine) {
      for (const other of rowsByName.get(nameKey(r)) ?? []) {
        if (other.complexNo !== c.complexNo && overlaps(r, other)) sharedWith.add(other.complexNo);
      }
      for (const t of tradesByName.get(nameKey(r)) ?? []) {
        if (!inRange(r, t.area)) continue;
        count += t.n;
        if (c.topFloor !== null && t.floor !== null && t.floor > c.topFloor) floorOver += t.n;
        const area = Math.floor(t.area);
        if (listed.length > 0 && !listed.some((a) => Math.abs(a - area) <= AREA_TOLERANCE)) {
          offArea += t.n;
          offAreas[area] = (offAreas[area] ?? 0) + t.n;
        }
      }
    }
    const reasons: AuditReason[] = [];
    if (floorOver >= minFloorOver) reasons.push("층 초과");
    if (offArea >= minOffArea && offArea / count >= offAreaRatio) reasons.push("없는 면적");
    if (sharedWith.size > 0) reasons.push("거래명 공유");
    if (reasons.length === 0) continue;
    findings.push({
      complexNo: c.complexNo,
      name: c.name,
      sgg: c.sgg,
      umd: c.umd,
      reasons,
      trades: count,
      floorOver,
      offArea,
      offAreas,
      sharedWith: [...sharedWith].sort(),
      aptNames: mine.map((r) => r.aptName).sort(),
      listingAreas: listed.sort((a, b) => a - b),
      topFloor: c.topFloor,
    });
  }
  return findings.sort(
    (a, b) =>
      b.reasons.length - a.reasons.length ||
      b.floorOver - a.floorOver ||
      b.offArea - a.offArea ||
      (a.complexNo < b.complexNo ? -1 : a.complexNo > b.complexNo ? 1 : 0)
  );
}

/** 매핑이 없는 단지와, 같은 동에서 면적·층이 맞는 아직 안 이어진 거래명 */
export interface UnmappedSuggestion {
  complexNo: string;
  name: string;
  sgg: string;
  umd: string;
  /** 매물 이력 건수 */
  articles: number;
  listingAreas: number[];
  topFloor: number | null;
  candidates: { aptName: string; trades: number; areas: number[]; maxFloor: number | null }[];
}

export function suggestUnmapped(
  _complexes: ComplexProfile[],
  _rows: TradeMapRow[],
  _tradeNames: TradeNameProfile[]
): UnmappedSuggestion[] {
  return [];
}
