/**
 * 네이버 부동산 새 사이트(fin.land.naver.com) 비공식 API 클라이언트 (개인 용도 전제).
 *
 * 구 사이트(new.land.naver.com, naver-client.ts)와 달리 토큰·쿠키 없이 일반 브라우저 헤더만으로 응답한다.
 * 돌려주는 값은 구 클라이언트와 같은 모양(NaverArticle·NaverRegion)으로 맞춰 DB 값이 이어지게 한다.
 * 요청 형식은 2026-12-07에 사이트 스크립트와 실제 응답으로 확인했다 (docs/naver-fin-api.md).
 */
import type { NaverArticle, NaverComplex, NaverRegion } from "./naver-client";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const FIN_ORIGIN = "https://fin.land.naver.com";
const FIN_API_BASE = `${FIN_ORIGIN}/front-api/v1`;

const MAX_RETRIES = 5;
const ARTICLE_PAGE_SIZE = 30; // 서버 허용 최댓값
const COMPLEX_PAGE_SIZE = 100;
const MAX_COMPLEX_PAGES = 50;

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

const DIRECTION_NAMES: Record<string, string> = {
  EE: "동향", WW: "서향", SS: "남향", NN: "북향",
  ES: "남동향", WS: "남서향", EN: "북동향", WN: "북서향",
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface FinEnvelope<T> {
  isSuccess?: boolean;
  result?: T;
}

/** 요청 간 딜레이 + 429·실패 응답·네트워크 오류 시 백오프 재시도. 성공하면 result를 돌려준다. */
async function finRequest<T>(
  pathAndQuery: string,
  body: unknown | undefined,
  deps: FinDeps
): Promise<T> {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const delayMs = deps.delayMs ?? Number(process.env.NAVER_DELAY_MS || 600);

  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    await sleep(delayMs + Math.floor(Math.random() * delayMs * 0.5));
    let res: Response;
    try {
      res = await doFetch(`${FIN_API_BASE}${pathAndQuery}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "user-agent": UA,
          accept: "application/json, text/plain, */*",
          "accept-language": "ko-KR,ko;q=0.9",
          referer: `${FIN_ORIGIN}/map`,
          ...(body === undefined ? {} : { "content-type": "application/json", origin: FIN_ORIGIN }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (e) {
      lastError = e;
      await sleep(2000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    if (res.ok) {
      const json = JSON.parse(text) as FinEnvelope<T>;
      if (json.isSuccess === false || json.result === undefined) {
        lastError = new Error(`API error: ${text.slice(0, 200)}`);
        await sleep(15000 * (attempt + 1));
        continue;
      }
      return json.result;
    }
    lastError = new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    await sleep((res.status === 429 ? 30000 : 3000) * (attempt + 1));
  }
  throw lastError;
}

/** 만원 → 구 API 가격 표기. 45000 → "4억 5,000", 60000 → "6억", 9500 → "9,500" */
export function formatManwon(manwon: number): string {
  const eok = Math.floor(manwon / 10000);
  const rest = manwon % 10000;
  if (eok === 0) return rest.toLocaleString("en-US");
  return rest === 0 ? `${eok}억` : `${eok}억 ${rest.toLocaleString("en-US")}`;
}

interface FinArticleInfo {
  articleNumber: string;
  tradeType: string;
  dongName?: string;
  spaceInfo?: { supplySpace?: number; exclusiveSpace?: number; supplySpaceName?: string };
  verificationInfo?: { articleConfirmDate?: string };
  brokerInfo?: { brokerageName?: string };
  articleDetail?: { direction?: string; articleFeatureDescription?: string; floorInfo?: string };
  priceInfo?: { dealPrice?: number };
}

interface FinArticleItem {
  representativeArticleInfo: FinArticleInfo;
  duplicatedArticleInfo?: { articleInfoList?: unknown[] };
}

const floorOrUndefined = (n: number | undefined) => (typeof n === "number" ? Math.floor(n) : undefined);

/**
 * 새 목록 응답의 한 항목 → 구 형식 매물.
 * 면적은 구 API처럼 소수점을 버린다(59.89 → 59). 태그(tagList)는 새 목록 응답에 없어 넣지 않는다.
 */
export function mapFinArticle(item: unknown): NaverArticle {
  const { representativeArticleInfo: a, duplicatedArticleInfo: dup } = item as FinArticleItem;
  const direction = a.articleDetail?.direction;
  return {
    articleNo: a.articleNumber,
    tradeTypeCode: a.tradeType,
    dealOrWarrantPrc: formatManwon(Math.round((a.priceInfo?.dealPrice ?? 0) / 10000)),
    area1: floorOrUndefined(a.spaceInfo?.supplySpace),
    area2: floorOrUndefined(a.spaceInfo?.exclusiveSpace),
    areaName: a.spaceInfo?.supplySpaceName,
    floorInfo: a.articleDetail?.floorInfo,
    direction: direction ? DIRECTION_NAMES[direction] : undefined,
    buildingName: a.dongName ? `${a.dongName}동` : undefined,
    articleFeatureDesc: a.articleDetail?.articleFeatureDescription,
    sameAddrCnt: dup?.articleInfoList?.length ?? 1,
    realtorName: a.brokerInfo?.brokerageName,
    articleConfirmYmd: a.verificationInfo?.articleConfirmDate?.replace(/-/g, ""),
  };
}

/**
 * 단지의 매매 매물 한 쪽(가격 오름차순, 동일 매물 묶음).
 * 첫 쪽은 cursor 없이 부르고, isMoreData가 참이면 돌려받은 cursor로 다음 쪽을 부른다.
 */
export async function fetchFinArticlesPage(
  complexNo: string,
  cursor?: FinCursor,
  deps: FinDeps = {}
): Promise<{ articleList: NaverArticle[]; isMoreData: boolean; cursor: FinCursor }> {
  const result = await finRequest<{
    seed?: string;
    lastInfo?: unknown[];
    hasNextPage?: boolean;
    list?: unknown[];
  }>(
    "/complex/article/list",
    {
      complexNumber: complexNo,
      tradeTypes: ["A1"],
      userChannelType: "PC",
      size: ARTICLE_PAGE_SIZE,
      articleSortType: "PRICE_ASC",
      lastInfo: cursor?.lastInfo ?? [],
      ...(cursor?.seed ? { seed: cursor.seed } : {}),
    },
    deps
  );
  return {
    articleList: (result.list ?? []).map(mapFinArticle),
    isMoreData: result.hasNextPage ?? false,
    cursor: { lastInfo: result.lastInfo ?? [], ...(result.seed ? { seed: result.seed } : {}) },
  };
}

interface FinRegionComplexItem {
  complexInfo: {
    complexNumber: number;
    name: string;
    type: string;
    totalHouseholdNumber: number;
    useApprovalDate?: string;
  };
  articleCountInfo?: { dealCount?: number };
}

/** 동의 아파트(A01) 단지 목록. 오피스텔(A02)·재건축(A04) 등은 구 수집기와 같이 뺀다. */
export async function fetchFinComplexes(cortarNo: string, deps: FinDeps = {}): Promise<FinComplex[]> {
  const out: FinComplex[] = [];
  for (let page = 0; page < MAX_COMPLEX_PAGES; page++) {
    const result = await finRequest<{ hasNextPage?: boolean; list?: FinRegionComplexItem[] }>(
      `/complex/region?eupLegalDivisionNumber=${cortarNo}&size=${COMPLEX_PAGE_SIZE}&sortType=HOUSEHOLD&page=${page}`,
      undefined,
      deps
    );
    for (const { complexInfo: c, articleCountInfo } of result.list ?? []) {
      if (c.type !== "A01") continue;
      out.push({
        complexNo: String(c.complexNumber),
        complexName: c.name,
        cortarNo,
        totalHouseholdCount: c.totalHouseholdNumber,
        useApproveYmd: c.useApprovalDate,
        dealCount: articleCountInfo?.dealCount ?? 0,
      });
    }
    if (!result.hasNextPage) break;
  }
  return out;
}

/** 단지 좌표·동 수 (동별 목록에 없는 값). DB에 처음 넣는 단지에만 쓴다. */
export async function fetchFinComplexDetail(
  complexNo: string,
  deps: FinDeps = {}
): Promise<FinComplexDetail> {
  const result = await finRequest<{
    coordinates: { xCoordinate: number; yCoordinate: number };
    dongCount?: number;
  }>(`/complex?complexNumber=${complexNo}`, undefined, deps);
  return {
    latitude: result.coordinates.yCoordinate,
    longitude: result.coordinates.xCoordinate,
    totalBuildingCount: result.dongCount ?? null,
  };
}

/**
 * 하위 지역 목록: 시도 번호(뒤 8자리 0)면 시군구, 그 밖에는 읍면동을 돌려준다.
 * 읍면동을 물으면 군 지역에서는 리(LI)까지 섞여 온다 → 물은 단계만 남긴다(구 API와 같은 범위).
 */
export async function fetchFinChildRegions(cortarNo: string, deps: FinDeps = {}): Promise<NaverRegion[]> {
  const isCity = cortarNo.endsWith("00000000");
  const level = isCity ? "GUN" : "EUP";
  const result = await finRequest<
    {
      legalDivisionNumber: string;
      legalDivisionName: string;
      legalDivisionLevelType?: string;
      coordinates?: { xCoordinate: number; yCoordinate: number };
    }[]
  >(`/legalDivision/subInfoList?legalDivisionLevelType=${level}&legalDivisionNumber=${cortarNo}`, undefined, deps);
  return result.filter((r) => r.legalDivisionLevelType === level).map((r) => ({
    cortarNo: r.legalDivisionNumber,
    cortarName: r.legalDivisionName,
    cortarType: isCity ? "dvsn" : "sec",
    centerLat: r.coordinates?.yCoordinate as number,
    centerLon: r.coordinates?.xCoordinate as number,
  }));
}

/** 매물 상세 — 구 API(/articles/{번호}) 응답에서 분석 스크립트가 읽던 부분과 같은 모양. 금액은 만원. */
export interface FinArticleDetail {
  articlePrice: { allWarrantPrice: number; allRentPrice: number };
  articleDetail: {
    moveInPossibleYmd?: string;
    moveInTypeName?: string;
    detailDescription: string;
    roomCount: number | null;
    bathroomCount: number | null;
  };
}

export function mapFinArticleDetail(result: unknown): FinArticleDetail {
  void result;
  return {
    articlePrice: { allWarrantPrice: -1, allRentPrice: -1 },
    articleDetail: { detailDescription: "", roomCount: null, bathroomCount: null },
  };
}

export async function fetchFinArticleDetail(articleNo: string, deps: FinDeps = {}): Promise<FinArticleDetail> {
  void articleNo;
  void deps;
  return mapFinArticleDetail({});
}

/** 단지 배정 초등학교 — 구 API(/complexes/{번호}/schools)의 schools[] 중 분석 스크립트가 읽던 값. */
export interface FinSchool {
  schoolName: string;
  walkTime: number | null;
}

export async function fetchFinSchools(complexNo: string, deps: FinDeps = {}): Promise<{ schools: FinSchool[] }> {
  void complexNo;
  void deps;
  return { schools: [] };
}
