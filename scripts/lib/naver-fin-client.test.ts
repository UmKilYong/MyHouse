/**
 * fin.land.naver.com 클라이언트 테스트.
 * fixture는 2026-12-07·08에 받은 실제 응답을 줄인 것이다 (scripts/lib/__fixtures__/fin/).
 * 기대값은 같은 날 구 API(new.land)가 같은 매물·단지에 돌려준 값과 대조해 손으로 적었다.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parsePriceToManwon } from "./naver-client";
import {
  fetchFinArticleDetail,
  fetchFinArticlesPage,
  fetchFinChildRegions,
  fetchFinComplexDetail,
  fetchFinComplexes,
  fetchFinSchools,
  formatManwon,
  mapFinArticle,
  mapFinArticleDetail,
} from "./naver-fin-client";

const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "__fixtures__", "fin", name), "utf8"));

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

/** 준비한 응답을 차례로 돌려주는 가짜 fetch. 마지막 응답은 계속 되풀이한다. */
function fakeFetch(responses: Array<{ status?: number; json?: unknown; throws?: string }>) {
  const calls: Call[] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (r.throws) throw new TypeError(r.throws);
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  };
  return { fetch: impl as typeof fetch, calls };
}

function fakeDeps(responses: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(responses);
  const slept: number[] = [];
  return {
    calls: f.calls,
    slept,
    deps: { fetch: f.fetch, sleep: async (ms: number) => void slept.push(ms), delayMs: 0 },
  };
}

// ── 가격 표기 ────────────────────────────────────────────────────────────

test("formatManwon: 구 API와 같은 표기로 바꾼다", () => {
  assert.equal(formatManwon(45000), "4억 5,000");
  assert.equal(formatManwon(60000), "6억");
  assert.equal(formatManwon(119000), "11억 9,000");
  assert.equal(formatManwon(100000), "10억");
});

test("formatManwon: 1억 경계 양쪽과 0", () => {
  assert.equal(formatManwon(9999), "9,999");
  assert.equal(formatManwon(10000), "1억");
  assert.equal(formatManwon(9500), "9,500");
  assert.equal(formatManwon(0), "0");
});

// ── 매물 변환 ────────────────────────────────────────────────────────────

test("mapFinArticle: 실제 응답 첫 매물을 구 형식으로 바꾼다", () => {
  const item = fixture("article-list-8584.json").result.list[0];
  assert.deepEqual(mapFinArticle(item), {
    articleNo: "2665340969",
    tradeTypeCode: "A1",
    dealOrWarrantPrc: "4억 5,000",
    area1: 79,
    area2: 59,
    areaName: "79",
    floorInfo: "19/20",
    direction: "남향",
    buildingName: "103동",
    articleFeatureDesc: "수리산  전망이 너무아름다운집.  입주일짜 조정가능해요.",
    sameAddrCnt: 2,
    realtorName: "학사공인중개사",
    articleConfirmYmd: "20261202",
  });
});

test("mapFinArticle: 가격은 만원으로 되읽을 수 있다", () => {
  const item = fixture("article-list-8584.json").result.list[0];
  assert.equal(parsePriceToManwon(mapFinArticle(item).dealOrWarrantPrc), 45000);
});

test("mapFinArticle: 중복 묶음이 없으면 중복 수 1", () => {
  const item = fixture("article-list-8584.json").result.list[1];
  const a = mapFinArticle(item);
  assert.equal(a.articleNo, "2665675950");
  assert.equal(a.sameAddrCnt, 1);
  assert.equal(a.dealOrWarrantPrc, "3억 3,000");
  assert.equal(a.area1, 66);
  assert.equal(a.area2, 49);
});

test("mapFinArticle: 가격 0·방향 코드 미상·동 이름 없음", () => {
  const item = structuredClone(fixture("article-list-8584.json").result.list[1]);
  item.representativeArticleInfo.priceInfo.dealPrice = 0;
  item.representativeArticleInfo.articleDetail.direction = "ZZ";
  delete item.representativeArticleInfo.dongName;
  const a = mapFinArticle(item);
  assert.equal(a.dealOrWarrantPrc, "0");
  assert.equal(parsePriceToManwon(a.dealOrWarrantPrc), 0);
  assert.equal(a.direction, undefined);
  assert.equal(a.buildingName, undefined);
});

test("mapFinArticle: 방향 코드 8종", () => {
  const base = fixture("article-list-8584.json").result.list[1];
  const expected: Record<string, string> = {
    EE: "동향", WW: "서향", SS: "남향", NN: "북향",
    ES: "남동향", WS: "남서향", EN: "북동향", WN: "북서향",
  };
  for (const [code, name] of Object.entries(expected)) {
    const item = structuredClone(base);
    item.representativeArticleInfo.articleDetail.direction = code;
    assert.equal(mapFinArticle(item).direction, name, code);
  }
});

// ── 매물 목록 쪽 넘김 ─────────────────────────────────────────────────────

test("fetchFinArticlesPage: 첫 쪽 요청 본문과 변환 결과", async () => {
  const { deps, calls } = fakeDeps([{ json: fixture("article-list-8584.json") }]);
  const page = await fetchFinArticlesPage("8584", undefined, deps);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://fin.land.naver.com/front-api/v1/complex/article/list");
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(calls[0].body, {
    complexNumber: "8584",
    tradeTypes: ["A1"],
    userChannelType: "PC",
    size: 30,
    articleSortType: "PRICE_ASC",
    lastInfo: [],
  });
  assert.deepEqual(page.articleList.map((a) => a.articleNo), ["2665340969", "2665675950"]);
  assert.equal(page.isMoreData, false);
});

test("fetchFinArticlesPage: 다음 쪽이 있으면 lastInfo·seed를 넘기고, 없으면 멈춘다", async () => {
  const one = fixture("article-list-8584.json");
  const first = structuredClone(one);
  first.result.hasNextPage = true;
  first.result.lastInfo = [1, 330000000, 12.5, "2665675950"];
  first.result.seed = "seed-1";
  const second = structuredClone(one);
  second.result.hasNextPage = false;
  const { deps, calls } = fakeDeps([{ json: first }, { json: second }]);

  const p1 = await fetchFinArticlesPage("8584", undefined, deps);
  assert.equal(p1.isMoreData, true);
  assert.deepEqual(p1.cursor, { lastInfo: [1, 330000000, 12.5, "2665675950"], seed: "seed-1" });

  const p2 = await fetchFinArticlesPage("8584", p1.cursor, deps);
  assert.equal(p2.isMoreData, false);
  assert.deepEqual(calls[1].body?.lastInfo, [1, 330000000, 12.5, "2665675950"]);
  assert.equal(calls[1].body?.seed, "seed-1");
  assert.equal("seed" in (calls[0].body ?? {}), false);
});

// ── 오류·재시도 ──────────────────────────────────────────────────────────

test("HTTP 429가 계속되면 6번 시도한 뒤 실패한다", async () => {
  const { deps, calls, slept } = fakeDeps([{ status: 429, json: { detailCode: "too_many" } }]);
  await assert.rejects(fetchFinArticlesPage("8584", undefined, deps), /HTTP 429/);
  assert.equal(calls.length, 6);
  // 요청 전 대기 0 + 429 뒤 대기 30초×시도 번호
  assert.deepEqual(slept.filter((ms) => ms > 0), [30000, 60000, 90000, 120000, 150000, 180000]);
});

test("isSuccess:false가 계속되면 6번 시도한 뒤 실패한다", async () => {
  const { deps, calls } = fakeDeps([{ json: { isSuccess: false, detailCode: "fail", message: "" } }]);
  await assert.rejects(fetchFinArticlesPage("8584", undefined, deps), /API error/);
  assert.equal(calls.length, 6);
});

test("429 한 번 뒤 성공하면 결과를 돌려준다", async () => {
  const { deps, calls } = fakeDeps([{ status: 429, json: {} }, { json: fixture("article-list-8584.json") }]);
  const page = await fetchFinArticlesPage("8584", undefined, deps);
  assert.equal(calls.length, 2);
  assert.equal(page.articleList.length, 2);
});

test("네트워크 오류(fetch failed)는 재시도한다", async () => {
  const { deps, calls } = fakeDeps([{ throws: "fetch failed" }, { json: fixture("article-list-8584.json") }]);
  const page = await fetchFinArticlesPage("8584", undefined, deps);
  assert.equal(calls.length, 2);
  assert.equal(page.articleList.length, 2);
});

// ── 동별 단지 목록 ────────────────────────────────────────────────────────

test("fetchFinComplexes: 아파트(A01)만 구 형식으로 돌려준다", async () => {
  const { deps, calls } = fakeDeps([{ json: fixture("complex-region-4141010400.json") }]);
  const list = await fetchFinComplexes("4141010400", deps);

  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://fin.land.naver.com/front-api/v1/complex/region?eupLegalDivisionNumber=4141010400&size=100&sortType=HOUSEHOLD&page=0"
  );
  assert.deepEqual(list, [
    {
      complexNo: "101283", complexName: "래미안하이어스", cortarNo: "4141010400",
      totalHouseholdCount: 2644, useApproveYmd: "20100920", dealCount: 101,
    },
    {
      complexNo: "2906", complexName: "주몽주공10단지", cortarNo: "4141010400",
      totalHouseholdCount: 2118, useApproveYmd: "19950503", dealCount: 31,
    },
  ]);
});

test("fetchFinComplexes: hasNextPage가 참이면 다음 page를 이어 받는다", async () => {
  const one = fixture("complex-region-4141010400.json");
  const first = structuredClone(one);
  first.result.hasNextPage = true;
  first.result.list = first.result.list.slice(0, 1);
  const second = structuredClone(one);
  second.result.list = second.result.list.slice(1);
  const { deps, calls } = fakeDeps([{ json: first }, { json: second }]);

  const list = await fetchFinComplexes("4141010400", deps);
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /&page=1$/);
  assert.deepEqual(list.map((c) => c.complexNo), ["101283", "2906"]);
});

test("fetchFinComplexes: 단지가 없는 동은 빈 배열", async () => {
  const { deps, calls } = fakeDeps([
    { json: { isSuccess: true, result: { hasNextPage: false, totalCount: 0, list: [] } } },
  ]);
  assert.deepEqual(await fetchFinComplexes("4141010400", deps), []);
  assert.equal(calls.length, 1);
});

// ── 단지 상세·하위 지역 ────────────────────────────────────────────────────

test("fetchFinComplexDetail: 좌표(y=위도, x=경도)와 동 수", async () => {
  const { deps, calls } = fakeDeps([{ json: fixture("complex-8584.json") }]);
  const d = await fetchFinComplexDetail("8584", deps);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://fin.land.naver.com/front-api/v1/complex?complexNumber=8584");
  assert.deepEqual(d, { latitude: 37.394278, longitude: 126.910219, totalBuildingCount: 4 });
});

test("fetchFinChildRegions: 시군구 아래 동 목록", async () => {
  const { deps, calls } = fakeDeps([{ json: fixture("legal-division-sub-4117100000.json") }]);
  const list = await fetchFinChildRegions("4117100000", deps);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://fin.land.naver.com/front-api/v1/legalDivision/subInfoList?legalDivisionLevelType=EUP&legalDivisionNumber=4117100000"
  );
  assert.deepEqual(list, [
    { cortarNo: "4117110300", cortarName: "박달동", cortarType: "sec", centerLat: 37.3969, centerLon: 126.8911 },
    { cortarNo: "4117110200", cortarName: "석수동", cortarType: "sec", centerLat: 37.426193, centerLon: 126.922188 },
    { cortarNo: "4117110100", cortarName: "안양동", cortarType: "sec", centerLat: 37.390226, centerLon: 126.924304 },
  ]);
});

test("fetchFinChildRegions: 시도 번호(뒤 8자리 0)면 시군구 단계로 묻는다", async () => {
  const { deps, calls } = fakeDeps([{ json: { isSuccess: true, result: [] } }]);
  assert.deepEqual(await fetchFinChildRegions("4100000000", deps), []);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /legalDivisionLevelType=GUN&legalDivisionNumber=4100000000$/);
});

test("fetchFinChildRegions: 읍면동을 물었을 때 섞여 오는 리(LI)는 뺀다", async () => {
  // 2026-12-07 강화군(2871000000) 실제 응답의 일부: 읍·면 13개 뒤에 리 96개가 함께 온다
  const { deps } = fakeDeps([
    {
      json: {
        isSuccess: true,
        result: [
          {
            legalDivisionNumber: "2871025000", legalDivisionName: "강화읍", legalDivisionLevelType: "EUP",
            coordinates: { xCoordinate: 126.4878, yCoordinate: 37.7466 },
          },
          {
            legalDivisionNumber: "2871025025", legalDivisionName: "갑곳리", legalDivisionLevelType: "LI",
            coordinates: { xCoordinate: 126.5153, yCoordinate: 37.7412 },
          },
        ],
      },
    },
  ]);
  const list = await fetchFinChildRegions("2871000000", deps);
  assert.deepEqual(list.map((r) => [r.cortarNo, r.cortarName]), [["2871025000", "강화읍"]]);
});

// ── 분석 스크립트용: 전세 목록 · 매물 상세 · 학교 ─────────────────────────
// fixture 는 2026-12-08 실제 응답. 기대값은 같은 날 구 API 가 같은 매물·단지에 준 값이다.

test("fetchFinArticlesPage: 전세(B1)는 tradeTypes 를 바꿔 묻고 보증금을 가격으로 돌려준다", async () => {
  const { deps, calls } = fakeDeps([{ json: fixture("article-list-b1-119675.json") }]);
  const page = await fetchFinArticlesPage("119675", undefined, deps, "B1");

  assert.deepEqual(calls[0].body?.tradeTypes, ["B1"]);
  assert.deepEqual(page.articleList[0], {
    articleNo: "2666606247",
    tradeTypeCode: "B1",
    dealOrWarrantPrc: "4억 1,000",
    area1: 59,
    area2: 40,
    areaName: "59",
    floorInfo: "중/21",
    direction: "남서향",
    buildingName: "1208동",
    articleFeatureDesc: "0찐매물 0 투룸 0 신혼부부환영0 전세대출 및 보증보험 0 공동죄송0",
    sameAddrCnt: 2,
    realtorName: "더조은 공인중개사사무소",
    articleConfirmYmd: "20261208",
  });
  assert.deepEqual(
    page.articleList.map((a) => [parsePriceToManwon(a.dealOrWarrantPrc), a.sameAddrCnt]),
    [[41000, 2], [55000, 7]]
  );
});

test("fetchFinArticleDetail: 세안고 매물 — 기전세금·입주 시기·방 수·상세 설명", async () => {
  const { deps, calls } = fakeDeps([{ json: fixture("article-basic-2660894529.json") }]);
  const d = await fetchFinArticleDetail("2660894529", deps);

  assert.equal(
    calls[0]?.url,
    "https://fin.land.naver.com/front-api/v1/article/basicInfo?articleNumber=2660894529&realEstateType=A01&tradeType=A1"
  );
  assert.equal(calls[0]?.method, "GET");
  assert.deepEqual(d.articlePrice, { allWarrantPrice: 22500, allRentPrice: 0 });
  assert.equal(d.articleDetail.moveInPossibleYmd, undefined);
  assert.equal(d.articleDetail.moveInTypeName, "2027년 08월 하순");
  assert.equal(d.articleDetail.roomCount, 1);
  assert.equal(d.articleDetail.bathroomCount, 1);
  assert.equal(d.articleDetail.detailDescription.slice(0, 14), "1)천호역 더블 역세권(5");
  assert.match(d.articleDetail.detailDescription, /세안고 매매\(현세입자 전세2\.25억\)/);
});

test("fetchFinArticleDetail: 즉시입주·상세 설명 없음·세입자 없음", async () => {
  const { deps } = fakeDeps([{ json: fixture("article-basic-2666294412.json") }]);
  const d = await fetchFinArticleDetail("2666294412", deps);

  assert.deepEqual(d, {
    articlePrice: { allWarrantPrice: 0, allRentPrice: 0 },
    articleDetail: {
      moveInPossibleYmd: "NOW",
      moveInTypeName: "즉시입주",
      detailDescription: "",
      roomCount: 2,
      bathroomCount: 1,
    },
  });
});

test("mapFinArticleDetail: 초순·중순, 날짜 지정, 기월세, 빈 응답", () => {
  const moving = (movingInInfo: unknown) => mapFinArticleDetail({ detailInfo: { movingInInfo } }).articleDetail;

  assert.equal(moving({ movingInDate: "2027-06-10", movingInType: "EARLY" }).moveInTypeName, "2027년 06월 초순");
  assert.equal(moving({ movingInDate: "2026-12-15", movingInType: "MID" }).moveInTypeName, "2026년 12월 중순");
  assert.equal(moving({ movingInDate: "2026-12-15", movingInType: "MID" }).moveInPossibleYmd, undefined);
  // 날짜가 박힌 그 밖의 유형: 구 API 는 8자리 날짜 + "즉시입주" 로 줬다
  assert.deepEqual(
    [moving({ movingInDate: "2027-02-21", movingInType: "MV004" }).moveInPossibleYmd,
     moving({ movingInDate: "2027-02-21", movingInType: "MV004" }).moveInTypeName],
    ["20270221", "즉시입주"]
  );

  assert.deepEqual(
    mapFinArticleDetail({ priceInfo: { previousDeposit: 20000000, previousMonthlyRent: 100000 } }).articlePrice,
    { allWarrantPrice: 2000, allRentPrice: 10 }
  );
  assert.deepEqual(mapFinArticleDetail({}), {
    articlePrice: { allWarrantPrice: 0, allRentPrice: 0 },
    articleDetail: {
      moveInPossibleYmd: undefined,
      moveInTypeName: undefined,
      detailDescription: "",
      roomCount: null,
      bathroomCount: null,
    },
  });
});

test("fetchFinArticleDetail: HTTP 400이 계속되면 6번 시도한 뒤 실패한다", async () => {
  const { deps, calls } = fakeDeps([{ status: 400, json: { detailCode: "FST_ERR_VALIDATION" } }]);
  const err = await fetchFinArticleDetail("0", deps).then(() => null, (e) => e);

  assert.equal(calls.length, 6);
  assert.match(String(err), /HTTP 400/);
});

test("fetchFinSchools: 배정 초등학교 이름과 도보 시간", async () => {
  const { deps, calls } = fakeDeps([{ json: fixture("complex-school-8584.json") }]);
  const s = await fetchFinSchools("8584", deps);

  assert.equal(
    calls[0]?.url,
    "https://fin.land.naver.com/front-api/v1/education/complex/school?itemType=complex&complexNumber=8584"
  );
  assert.deepEqual(s, { schools: [{ schoolName: "안양서초등학교", walkTime: 6 }] });
});

test("fetchFinSchools: 배정 학교가 없으면 빈 목록, 도보 시간이 없으면 null", async () => {
  const empty = fakeDeps([{ json: { isSuccess: true, result: [] } }]);
  assert.deepEqual(await fetchFinSchools("1", empty.deps), { schools: [] });
  assert.equal(empty.calls.length, 1);

  const noWalk = fakeDeps([{ json: { isSuccess: true, result: [{ name: "가나초등학교" }] } }]);
  assert.deepEqual(await fetchFinSchools("2", noWalk.deps), { schools: [{ schoolName: "가나초등학교", walkTime: null }] });
});
