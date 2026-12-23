/**
 * 네이버 단지 ↔ 국토부 실거래 단지명 매칭 (순수 함수 — DB·네트워크 없음).
 * 규칙 설명은 docs/trade-map.md.
 */

/** 단지 프로필 — 매물 이력에서 얻는다 */
export interface ComplexProfile {
  complexNo: string;
  name: string;
  /** 시군구 코드 5자리 */
  sgg: string;
  /** 법정동 이름 */
  umd: string;
  /** 전용면적(정수 절사) → 매물 수. 매물 이력이 없으면 빈 객체 */
  areas: Record<number, number>;
  /** 매물 floor_info("5/15")의 최고층 중 가장 큰 값. 모르면 null */
  topFloor: number | null;
}

/** 실거래 단지명 프로필 — 해제되지 않은 거래에서 얻는다 */
export interface TradeNameProfile {
  sgg: string;
  umd: string;
  aptName: string;
  /** 전용면적(정수 절사) → 거래 수 */
  areas: Record<number, number>;
  /** 거래된 가장 높은 층. 모르면 null */
  maxFloor: number | null;
}

export interface TradeMapRow {
  complexNo: string;
  sgg: string;
  umd: string;
  aptName: string;
  /** 전용면적 하한(이상). 조건이 없으면 null */
  areaMin: number | null;
  /** 전용면적 상한(미만). 조건이 없으면 null */
  areaMax: number | null;
}

/** 이름·면적으로 풀 수 없는 단지의 수동 지정 (개명, 한 거래명에 두 단지가 섞인 곳) */
export interface TradeMapOverride {
  complexNo: string;
  /** 네이버 단지명 — 읽는 사람을 위한 표기 */
  name: string;
  umd: string;
  trades: { aptName: string; areaMin?: number; areaMax?: number }[];
  /** 근거 */
  note: string;
}

/** 이름이 얼마나 강하게 맞는지: 0 = 후보 아님 … 4 = 같은 이름 */
export type NameTier = 0 | 1 | 2 | 3 | 4;

export function nameTier(_complexName: string, _tradeName: string): NameTier {
  return 0;
}

export function buildTradeMap(
  _complexes: ComplexProfile[],
  _tradeNames: TradeNameProfile[],
  _overrides: TradeMapOverride[] = []
): TradeMapRow[] {
  return [];
}
