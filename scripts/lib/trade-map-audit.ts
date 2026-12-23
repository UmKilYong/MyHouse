/**
 * 단지↔실거래 매칭 점검 (순수 함수) — 틀렸을 가능성이 있는 매핑을 뽑는다.
 * 기준 설명은 docs/trade-map.md "점검".
 */
import type { ComplexProfile, TradeMapRow } from "./trade-map";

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
  _complexes: ComplexProfile[],
  _rows: TradeMapRow[],
  _trades: AuditTrade[],
  _opts: AuditOptions = {}
): AuditFinding[] {
  return [];
}
