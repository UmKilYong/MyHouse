/**
 * 네이버 매물 수집기 테스트 — 임시 SQLite 파일 + 가짜 fetch.
 * fin.land.naver.com 응답(scripts/lib/__fixtures__/fin/)을 받아 DB에 어떻게 남는지 본다.
 * 구 사이트(new.land) 주소로 요청이 가면 빈 목록을 돌려줘, 구 경로로 되돌아가면 단언이 실패한다.
 */
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { ensureSchema } from "../src/db/schema";
import { collectComplexArticles, discoverRegions, runCollect, syncRegionComplexes } from "./collect-naver";
import { holdWriteLock, type LockHolder } from "./lib/db-lock-holder";

process.env.NAVER_DELAY_MS = "0";

const FIN = "https://fin.land.naver.com/front-api/v1";
const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "lib", "__fixtures__", "fin", name), "utf8"));

interface Call {
  url: string;
  body: Record<string, unknown> | null;
}

let dir: string;
let db: Client;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "house-collect-test-"));
  db = createClient({ url: `file:${path.join(dir, "test.db")}` });
  await ensureSchema(db);
});

afterEach(() => {
  mock.restoreAll();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function installFetch(routes: {
  articlePages?: unknown[];
  region?: unknown;
  detail?: unknown;
  /** 하위 지역 목록: "<단계>:<번호>" → result 배열 */
  subRegions?: Record<string, unknown[]>;
}): Call[] {
  const calls: Call[] = [];
  let articleCall = 0;
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url === `${FIN}/complex/article/list`) {
      const pages = routes.articlePages ?? [];
      return json(pages[Math.min(articleCall++, pages.length - 1)]);
    }
    if (url.startsWith(`${FIN}/complex/region?`)) return json(routes.region);
    if (url.startsWith(`${FIN}/complex?complexNumber=`)) return json(routes.detail);
    if (url.startsWith(`${FIN}/legalDivision/subInfoList?`)) {
      const q = new URL(url).searchParams;
      const key = `${q.get("legalDivisionLevelType")}:${q.get("legalDivisionNumber")}`;
      return json({ isSuccess: true, result: routes.subRegions?.[key] ?? [] });
    }
    // 구 사이트: 세션은 만들어 주되 목록은 비어 있다
    if (url.startsWith("https://new.land.naver.com/complexes")) {
      return new Response('<script>{"token":"eyJ0ZXN0"}</script>', { status: 200 });
    }
    if (url.startsWith("https://new.land.naver.com/api/")) {
      return json({ articleList: [], complexList: [], regionList: [], isMoreData: false });
    }
    return new Response("not found", { status: 404 });
  });
  return calls;
}

const GRACE_CUTOFF = "2026-12-05T00:00:00.000Z";

async function articleRow(articleNo: string) {
  const rs = await db.execute({ sql: `SELECT * FROM articles WHERE article_no=?`, args: [articleNo] });
  return rs.rows[0] as Record<string, unknown> | undefined;
}

async function historyPrices(articleNo: string) {
  const rs = await db.execute({
    sql: `SELECT price FROM article_price_history WHERE article_no=? ORDER BY id`,
    args: [articleNo],
  });
  return rs.rows.map((r) => Number(r.price));
}

/** 매물 가격(원)만 바꾼 목록 응답 */
function articlePage(prices: number[], opts: { hasNextPage?: boolean; lastInfo?: unknown[]; pick?: number[] } = {}) {
  const page = structuredClone(fixture("article-list-8584.json"));
  const pick = opts.pick ?? [0, 1];
  page.result.list = pick.map((i, k) => {
    const item = page.result.list[i];
    item.representativeArticleInfo.priceInfo.dealPrice = prices[k];
    return item;
  });
  page.result.hasNextPage = opts.hasNextPage ?? false;
  if (opts.lastInfo) page.result.lastInfo = opts.lastInfo;
  return page;
}

// ── 단지별 매물 수집 ──────────────────────────────────────────────────────

test("collectComplexArticles: fin 목록의 매물을 구 형식 값으로 저장한다", async () => {
  installFetch({ articlePages: [fixture("article-list-8584.json")] });

  const n = await collectComplexArticles(db, "8584", GRACE_CUTOFF);

  assert.equal(n, 2);
  const row = await articleRow("2665340969");
  assert.ok(row, "매물 2665340969 행이 있어야 한다");
  assert.deepEqual(
    {
      complex_no: row.complex_no, price: row.price, area_supply: row.area_supply,
      area_exclusive: row.area_exclusive, area_name: row.area_name, floor_info: row.floor_info,
      direction: row.direction, building_name: row.building_name, description: row.description,
      tag_list: row.tag_list, same_addr_cnt: row.same_addr_cnt, realtor_name: row.realtor_name,
      confirm_ymd: row.confirm_ymd, initial_price: row.initial_price, is_active: row.is_active,
    },
    {
      complex_no: "8584", price: 45000, area_supply: 79, area_exclusive: 59, area_name: "79",
      floor_info: "19/20", direction: "남향", building_name: "103동",
      description: "수리산  전망이 너무아름다운집.  입주일짜 조정가능해요.",
      tag_list: "[]", same_addr_cnt: 2, realtor_name: "학사공인중개사",
      confirm_ymd: "20261202", initial_price: 45000, is_active: 1,
    }
  );
  assert.deepEqual(await historyPrices("2665340969"), [45000]);
  assert.deepEqual(await historyPrices("2665675950"), [33000]);
});

test("collectComplexArticles: 기존 매물의 태그는 지우지 않고 가격 변동은 이력에 남긴다", async () => {
  await db.execute({
    sql: `INSERT INTO articles (article_no, complex_no, price, tag_list, same_addr_cnt, initial_price,
            first_seen_at, last_seen_at, is_active)
          VALUES ('2665340969', '8584', 46000, '["올수리","25년이상"]', 1, 46000,
            '2026-12-01T00:00:00.000Z', '2026-12-04T00:00:00.000Z', 0)`,
    args: [],
  });
  installFetch({ articlePages: [fixture("article-list-8584.json")] });

  await collectComplexArticles(db, "8584", GRACE_CUTOFF);

  const row = await articleRow("2665340969");
  assert.equal(row?.price, 45000);
  assert.equal(row?.tag_list, '["올수리","25년이상"]');
  assert.equal(row?.initial_price, 46000);
  assert.equal(row?.is_active, 1);
  assert.equal(row?.same_addr_cnt, 2);
  assert.deepEqual(await historyPrices("2665340969"), [45000]);
});

test("collectComplexArticles: 다음 쪽이 있으면 lastInfo를 넘겨 이어 받는다", async () => {
  const calls = installFetch({
    articlePages: [
      articlePage([330000000], { pick: [1], hasNextPage: true, lastInfo: [1, 330000000, 7.5, "2665675950"] }),
      articlePage([450000000], { pick: [0], hasNextPage: false }),
    ],
  });

  const n = await collectComplexArticles(db, "8584", GRACE_CUTOFF);

  assert.equal(n, 2);
  const listCalls = calls.filter((c) => c.url === `${FIN}/complex/article/list`);
  assert.equal(listCalls.length, 2);
  assert.deepEqual(listCalls[0].body?.lastInfo, []);
  assert.deepEqual(listCalls[1].body?.lastInfo, [1, 330000000, 7.5, "2665675950"]);
  assert.ok(await articleRow("2665340969"));
  assert.ok(await articleRow("2665675950"));
});

test("collectComplexArticles: 상한(10억) 바로 아래는 저장하고, 상한에 닿으면 멈춘다", async () => {
  const calls = installFetch({
    articlePages: [
      // 9억 9,999만원(저장) → 10억(중단). 다음 쪽이 있어도 더 부르지 않는다.
      articlePage([999990000, 1000000000], { hasNextPage: true, lastInfo: [1, 1000000000, 1, "x"] }),
      articlePage([1100000000, 1200000000]),
    ],
  });

  const n = await collectComplexArticles(db, "8584", GRACE_CUTOFF);

  assert.equal(n, 1);
  assert.equal((await articleRow("2665340969"))?.price, 99999);
  assert.equal(await articleRow("2665675950"), undefined);
  assert.equal(calls.filter((c) => c.url === `${FIN}/complex/article/list`).length, 1);
});

test("collectComplexArticles: 매물이 없으면 0건이고 유예기간 지난 활성 매물만 내린다", async () => {
  for (const [no, seen] of [["old", "2026-12-04T23:59:59.000Z"], ["recent", "2026-12-05T00:00:00.000Z"]]) {
    await db.execute({
      sql: `INSERT INTO articles (article_no, complex_no, price, first_seen_at, last_seen_at, is_active)
            VALUES (?, '8584', 40000, '2026-12-01T00:00:00.000Z', ?, 1)`,
      args: [no, seen],
    });
  }
  installFetch({ articlePages: [articlePage([], { pick: [] })] });

  const n = await collectComplexArticles(db, "8584", GRACE_CUTOFF);

  assert.equal(n, 0);
  assert.equal((await articleRow("old"))?.is_active, 0);
  assert.equal((await articleRow("recent"))?.is_active, 1);
});

// ── 동별 단지 목록 반영 ────────────────────────────────────────────────────

test("syncRegionComplexes: 아파트만 반영하고, 좌표는 새 단지만 상세로 받아 채운다", async () => {
  await db.execute({
    sql: `INSERT INTO complexes (complex_no, name, cortar_no, lat, lng, total_households,
            total_buildings, use_approve_ymd, deal_count, updated_at)
          VALUES ('101283', '옛이름', '4141010400', 37.1, 126.9, 2000, 34, '20100920', 5,
            '2026-12-01T00:00:00.000Z')`,
    args: [],
  });
  const calls = installFetch({
    region: fixture("complex-region-4141010400.json"),
    detail: fixture("complex-8584.json"),
  });

  const list = await syncRegionComplexes(db, "4141010400", "2026-12-07T00:00:00.000Z");

  assert.deepEqual(list.map((c) => [c.complexNo, c.dealCount]), [["101283", 101], ["2906", 31]]);
  const rs = await db.execute(`SELECT * FROM complexes ORDER BY complex_no`);
  assert.deepEqual(
    rs.rows.map((r) => ({
      complex_no: r.complex_no, name: r.name, cortar_no: r.cortar_no, lat: r.lat, lng: r.lng,
      total_households: r.total_households, total_buildings: r.total_buildings,
      use_approve_ymd: r.use_approve_ymd, deal_count: r.deal_count, updated_at: r.updated_at,
    })),
    [
      // 기존 단지: 이름·세대수·매물 수는 갱신, 좌표·동 수는 그대로
      {
        complex_no: "101283", name: "래미안하이어스", cortar_no: "4141010400", lat: 37.1, lng: 126.9,
        total_households: 2644, total_buildings: 34, use_approve_ymd: "20100920", deal_count: 101,
        updated_at: "2026-12-07T00:00:00.000Z",
      },
      // 새 단지: 상세 응답의 좌표·동 수
      {
        complex_no: "2906", name: "주몽주공10단지", cortar_no: "4141010400", lat: 37.394278, lng: 126.910219,
        total_households: 2118, total_buildings: 4, use_approve_ymd: "19950503", deal_count: 31,
        updated_at: "2026-12-07T00:00:00.000Z",
      },
    ]
  );
  const detailCalls = calls.filter((c) => c.url.startsWith(`${FIN}/complex?complexNumber=`));
  assert.deepEqual(detailCalls.map((c) => c.url), [`${FIN}/complex?complexNumber=2906`]);
});

test("syncRegionComplexes: 단지가 없는 동은 빈 배열이고 DB를 건드리지 않는다", async () => {
  installFetch({ region: { isSuccess: true, result: { hasNextPage: false, totalCount: 0, list: [] } } });

  const list = await syncRegionComplexes(db, "4141010400", "2026-12-07T00:00:00.000Z");

  assert.deepEqual(list, []);
  const rs = await db.execute(`SELECT COUNT(*) AS c FROM complexes`);
  assert.equal(Number(rs.rows[0].c), 0);
});

// ── 지역(동) 목록 발견 ─────────────────────────────────────────────────────

test("discoverRegions: 대상 시군구의 동만 regions에 넣는다 (경기는 대상 시만)", async () => {
  const gun = (no: string, name: string) => ({
    legalDivisionNumber: no, legalDivisionName: name, legalDivisionLevelType: "GUN",
    coordinates: { xCoordinate: 127, yCoordinate: 37.5 },
  });
  const calls = installFetch({
    subRegions: {
      "GUN:1100000000": [gun("1162000000", "관악구")],
      "GUN:2800000000": [],
      "GUN:4100000000": [gun("4182000000", "가평군"), gun("4117100000", "안양시 만안구")],
      "EUP:1162000000": [
        {
          legalDivisionNumber: "1162010200", legalDivisionName: "신림동", legalDivisionLevelType: "EUP",
          coordinates: { xCoordinate: 126.9292, yCoordinate: 37.4871 },
        },
      ],
      "EUP:4117100000": fixture("legal-division-sub-4117100000.json").result,
    },
  });

  await discoverRegions(db);

  const rs = await db.execute(`SELECT cortar_no, name, city, division, lat, lng, active FROM regions ORDER BY cortar_no`);
  assert.deepEqual(
    rs.rows.map((r) => [r.cortar_no, r.name, r.city, r.division, r.lat, r.lng, r.active]),
    [
      ["1162010200", "신림동", "서울특별시", "관악구", 37.4871, 126.9292, 1],
      ["4117110100", "안양동", "안양시", "안양시 만안구", 37.390226, 126.924304, 1],
      ["4117110200", "석수동", "안양시", "안양시 만안구", 37.426193, 126.922188, 1],
      ["4117110300", "박달동", "안양시", "안양시 만안구", 37.3969, 126.8911, 1],
    ]
  );
  // 대상이 아닌 가평군의 동은 묻지 않는다
  assert.equal(calls.some((c) => c.url.includes("legalDivisionNumber=4182000000")), false);
});

/** 응답 본문을 읽다가 실패하는 fin 호출 — 재시도 없이 바로 수집 오류가 된다. onCall 은 실패 직전에 한 번 돈다. */
function installFailingFetch(message: string, onCall: () => Promise<void> = async () => {}): void {
  mock.method(globalThis, "fetch", async () => {
    await onCall();
    return {
      ok: true,
      status: 200,
      text: async () => {
        throw new Error(message);
      },
    } as unknown as Response;
  });
}

async function seedRegion(): Promise<void> {
  await db.execute(
    `INSERT INTO regions (cortar_no, name, city, division, lat, lng, active)
     VALUES ('4117110100', '안양동', '테스트시', '테스트시 만안구', 37.39, 126.92, 1)`
  );
}

test("runCollect: 수집 중 오류가 나면 collect_runs 에 error 와 원래 오류를 남기고 그 오류로 끝난다", async () => {
  await seedRegion();
  installFailingFetch("fin 응답 읽기 실패");

  const err = await runCollect(db, { city: "테스트시", skipFinalize: true }).then(() => null, (e) => e);

  assert.equal(err?.message, "fin 응답 읽기 실패");
  const rs = await db.execute(`SELECT status, detail, finished_at IS NOT NULL AS finished FROM collect_runs`);
  assert.deepEqual(
    rs.rows.map((r) => [r.status, r.detail, r.finished]),
    [["error", "Error: fin 응답 읽기 실패", 1]]
  );
});

test("runCollect: 실패 기록 쓰기까지 DB 잠금으로 실패해도 원래 오류로 끝나고 두 오류가 로그에 남는다", async () => {
  await seedRegion();
  // 수집 오류가 나는 순간부터 다른 프로세스가 쓰기 잠금을 잡고 있다 (2026-12-08 서울 수집 실패 상황)
  let holder: LockHolder | undefined;
  installFailingFetch("fin 응답 읽기 실패", async () => {
    holder = await holdWriteLock(`file:${path.join(dir, "test.db")}`);
  });
  const logged: string[] = [];
  mock.method(console, "error", (...args: unknown[]) => {
    logged.push(args.map(String).join(" "));
  });

  const err = await runCollect(db, { city: "테스트시", skipFinalize: true }).then(() => null, (e) => e);
  await holder?.release();

  assert.equal(err?.message, "fin 응답 읽기 실패");
  assert.equal(logged.filter((line) => line.includes("SQLITE_BUSY")).length, 1);
});
