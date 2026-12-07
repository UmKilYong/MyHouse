/**
 * 네이버 부동산 새 사이트(fin.land.naver.com) 비공식 API 클라이언트 — 빈 구현.
 * 테스트가 단언 불일치로 실패하도록 틀린 값만 돌려준다. 구현은 다음 커밋.
 */
import type { NaverArticle, NaverComplex, NaverRegion } from "./naver-client";

/** 테스트에서 fetch·sleep·요청 간격을 바꿔 끼우기 위한 주입점 */
export interface FinDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  delayMs?: number;
}

/** 매물 목록 다음 쪽 위치. 응답의 lastInfo·seed를 그대로 다음 요청에 넘긴다. */
export interface FinCursor {
  lastInfo: unknown[];
  seed?: string;
}

/** 동별 단지 목록 항목. 좌표·동 수는 목록 응답에 없어 fetchFinComplexDetail로 따로 받는다. */
export type FinComplex = Omit<
  NaverComplex,
  "latitude" | "longitude" | "totalBuildingCount" | "cortarAddress"
>;

export interface FinComplexDetail {
  latitude: number;
  longitude: number;
  totalBuildingCount: number | null;
}

export function formatManwon(manwon: number): string {
  void manwon;
  return "";
}

export function mapFinArticle(item: unknown): NaverArticle {
  void item;
  return { articleNo: "", tradeTypeCode: "", dealOrWarrantPrc: "" } as NaverArticle;
}

export async function fetchFinArticlesPage(
  complexNo: string,
  cursor?: FinCursor,
  deps: FinDeps = {}
): Promise<{ articleList: NaverArticle[]; isMoreData: boolean; cursor: FinCursor }> {
  void complexNo; void cursor; void deps;
  return { articleList: [], isMoreData: false, cursor: { lastInfo: [] } };
}

export async function fetchFinComplexes(cortarNo: string, deps: FinDeps = {}): Promise<FinComplex[]> {
  void cortarNo; void deps;
  return [];
}

export async function fetchFinComplexDetail(
  complexNo: string,
  deps: FinDeps = {}
): Promise<FinComplexDetail> {
  void complexNo; void deps;
  return { latitude: 0, longitude: 0, totalBuildingCount: null };
}

export async function fetchFinChildRegions(cortarNo: string, deps: FinDeps = {}): Promise<NaverRegion[]> {
  void cortarNo; void deps;
  return [];
}
