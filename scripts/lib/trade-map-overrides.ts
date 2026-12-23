import type { TradeMapOverride } from "./trade-map";
import { REVIEWED_TRADE_MAP_OVERRIDES } from "./trade-map-overrides-reviewed";

/**
 * 이름·면적 규칙으로 풀 수 없는 단지의 수동 지정.
 * 넣는 기준과 절차는 docs/trade-map.md "수동 지정".
 * areaMin 은 이상, areaMax 는 미만 (전용면적 ㎡).
 */
export const TRADE_MAP_OVERRIDES: TradeMapOverride[] = [
  {
    complexNo: "103413",
    name: "부평센트럴포레스트",
    umd: "부평동",
    trades: [{ aptName: "부평LH2단지" }],
    note: "개명. 2012 준공 59·84·108㎡ 15층 — 규칙만으로는 '센트럴아파트'(56~61㎡ 12층)에 붙는다",
  },
  {
    complexNo: "3864",
    name: "세종주공6단지",
    umd: "산본동",
    trades: [{ aptName: "세종" }],
    note: "거래명이 두 글자라 포함 규칙에 안 걸린다. 58·84㎡ 25층 일치",
  },
  {
    complexNo: "3564",
    name: "동양2차",
    umd: "소하동",
    trades: [{ aptName: "동양메이저2차" }],
    note: "거래명에 '메이저'가 끼어 있다. 59·84·119㎡ 25층 일치 (1차는 117·121㎡ 24층)",
  },
  {
    complexNo: "9347",
    name: "성원이화1차",
    umd: "오전동",
    trades: [{ aptName: "성원1차이화" }],
    note: "낱말 순서가 다르다. 59·84·118㎡ 22층 일치 (2차는 114·141㎡ 17층)",
  },
  {
    complexNo: "3960",
    name: "주공1단지",
    umd: "소사본동",
    trades: [{ aptName: "주공", areaMax: 59 }],
    note: "거래명 '주공'에 두 단지가 섞여 있다. 37.67·58.14㎡(15층 이하)가 주공1단지",
  },
  {
    complexNo: "18957",
    name: "주공3단지",
    umd: "소사본동",
    trades: [{ aptName: "주공", areaMin: 59 }],
    note: "거래명 '주공'의 59.45㎡(20층까지)가 주공3단지",
  },
  {
    complexNo: "14462",
    name: "소새울역중흥S클래스",
    umd: "소사본동",
    trades: [{ aptName: "소새울역중흥에스클래스" }, { aptName: "주공뜨란채" }],
    note: "개명 — '주공뜨란채'가 옛 이름. 75·84㎡ 20층 일치",
  },
  // 2026-12-23 후보 검토분 (trade-map-overrides-reviewed.ts)
  ...REVIEWED_TRADE_MAP_OVERRIDES,
];
