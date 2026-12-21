/**
 * 실거래 수집기 테스트 — 임시 SQLite 파일 + 가짜 fetch.
 * 국토부 응답(scripts/lib/__fixtures__/trades/ 의 EUC-KR 사본)에 다른 지역 거래가 섞여 와도
 * 요청한 시군구·연도의 행만 저장하는지, 정리 옵션(--purge-foreign)이 지울 행만 지우는지 본다.
 */
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { ensureSchema } from "../src/db/schema";
import { runTrades } from "./collect-trades";
import { SEED_TRADES, seedForeignTrades } from "./lib/trades-fixture";

process.env.TRADES_DELAY_MS = "0";

const PAGE_URL = "https://rt.molit.go.kr/pt/xls/xls.do?mobileAt=";
const CSV_URL = "https://rt.molit.go.kr/pt/xls/ptXlsCSVDown.do";
const raw = (name: string) => fs.readFileSync(path.join(__dirname, "lib", "__fixtures__", "trades", name));
const HEAD = raw("head.euckr.csv"); // 머리말 + 머리줄
const GWANGMYEONG = raw("gwangmyeong-rows.euckr.csv"); // 광명시 2026년 3건
const FOREIGN = raw("foreign-rows.euckr.csv"); // 수원 영통동 1건 + 광명시 2025년 1건

let dir: string;
let db: Client;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "house-trades-test-"));
  db = createClient({ url: `file:${path.join(dir, "test.db")}` });
  await ensureSchema(db);
});

afterEach(() => {
  mock.restoreAll();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

interface CsvCall {
  sgg: string;
  year: number;
}

/** 2026년 요청에는 body2026 을, 다른 연도 요청에는 거래 없는 응답을 돌려준다. */
function installFetch(body2026: Buffer[]): CsvCall[] {
  const calls: CsvCall[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === PAGE_URL) {
      return new Response("", { status: 200, headers: { "Set-Cookie": "JSESSIONID=test; Path=/" } });
    }
    if (url === CSV_URL) {
      const form = new URLSearchParams(String(init?.body));
      const year = Number(String(form.get("srhFromDt")).slice(0, 4));
      calls.push({ sgg: String(form.get("srhSggCd")), year });
      return new Response(new Uint8Array(Buffer.concat(year === 2026 ? [HEAD, ...body2026] : [HEAD])), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });
  return calls;
}

function forbidFetch(): { count: number } {
  const seen = { count: 0 };
  mock.method(globalThis, "fetch", async () => {
    seen.count++;
    throw new Error("정리 중에는 국토부에 요청하지 않는다");
  });
  return seen;
}

function captureLog(): string[] {
  const lines: string[] = [];
  mock.method(console, "log", (...a: unknown[]) => {
    lines.push(a.map(String).join(" "));
  });
  return lines;
}

async function seedGwangmyeong() {
  await db.execute(
    `INSERT INTO regions (cortar_no, name, city, division) VALUES ('4121010100', '광명동', '광명시', '광명시')`
  );
}

async function tradeRows() {
  const rs = await db.execute(`SELECT sgg_code, umd_name, apt_name, deal_date, price FROM trades ORDER BY umd_name, deal_date`);
  return rs.rows.map((r) => [r.sgg_code, r.umd_name, r.apt_name, r.deal_date, Number(r.price)]);
}

async function fetchLog2026() {
  const rs = await db.execute(`SELECT sgg_code, trade_count FROM trade_fetch_log WHERE deal_ym='Y2026'`);
  return rs.rows.map((r) => [r.sgg_code, Number(r.trade_count)]);
}

async function lastRun() {
  const rs = await db.execute(`SELECT status, detail FROM collect_runs ORDER BY id DESC LIMIT 1`);
  const r = rs.rows[0];
  return r ? { status: String(r.status), detail: JSON.parse(String(r.detail)) } : null;
}

const GWANGMYEONG_ROWS = [
  ["41210", "광명동", "중앙하이츠2", "2026-12-16", 55000],
  ["41210", "소하동", "개운저층", "2026-12-14", 25500],
  ["41210", "철산동", "주공13", "2026-12-14", 205000],
];

// ── 수집 ────────────────────────────────────────────────────────────────

test("runTrades: 정상 응답은 전부 저장하고 수집 완료로 기록한다", async () => {
  await seedGwangmyeong();
  const calls = installFetch([GWANGMYEONG]);
  captureLog();
  await runTrades(db, ["--from", "2026"]);

  assert.deepEqual(calls.find((c) => c.year === 2026), { sgg: "41210", year: 2026 });
  assert.deepEqual(await tradeRows(), GWANGMYEONG_ROWS);
  assert.deepEqual(await fetchLog2026(), [["41210", 3]]);
  const run = await lastRun();
  assert.equal(run?.status, "success");
  assert.equal(run?.detail.totalTrades, 3);
  assert.equal(run?.detail.foreignRows, 0);
  assert.deepEqual(run?.detail.mixedYears, []);
});

test("runTrades: 다른 지역·다른 연도 거래가 섞여 오면 요청한 시군구·연도의 행만 저장한다", async () => {
  await seedGwangmyeong();
  installFetch([GWANGMYEONG, FOREIGN]);
  const log = captureLog();
  await runTrades(db, ["--from", "2026"]);

  assert.deepEqual(await tradeRows(), GWANGMYEONG_ROWS);
  // 섞인 응답은 수집 완료로 기록하지 않는다
  assert.deepEqual(await fetchLog2026(), []);
  const run = await lastRun();
  assert.equal(run?.status, "success");
  assert.equal(run?.detail.totalTrades, 3);
  assert.equal(run?.detail.foreignRows, 2);
  assert.deepEqual(run?.detail.mixedYears, ["41210 2026"]);
  assert.ok(
    log.some((l) => l.includes("41210 2026") && l.includes("3건") && l.includes("2건")),
    `버린 건수가 로그에 없다:\n${log.join("\n")}`
  );
});

test("runTrades: 응답이 전부 다른 지역 거래면 그 시군구·연도는 저장하지 않는다", async () => {
  await seedGwangmyeong();
  installFetch([FOREIGN]);
  captureLog();
  await runTrades(db, ["--from", "2026"]);

  assert.deepEqual(await tradeRows(), []);
  assert.deepEqual(await fetchLog2026(), []);
  const run = await lastRun();
  assert.equal(run?.detail.totalTrades, 0);
  assert.equal(run?.detail.foreignRows, 2);
  assert.deepEqual(run?.detail.mixedYears, ["41210 2026"]);
});

// ── 정리 (--purge-foreign) ───────────────────────────────────────────────

async function seedPurgeDb() {
  await seedForeignTrades(db);
  const now = "2026-12-01T00:00:00.000Z";
  await db.batch(
    [
      // 신당동 남산타운: 정상 거래와 이어진다
      `INSERT INTO complexes (complex_no, name, cortar_no, lat, lng, updated_at) VALUES ('A1', '남산타운', '1114016200', 37.5, 127.0, '${now}')`,
      // 주교동 벽산: 다른 지역의 같은 이름 동 거래(id 1005)에 잘못 이어져 있다
      `INSERT INTO complexes (complex_no, name, cortar_no, lat, lng, updated_at) VALUES ('B1', '벽산', '1114015500', 37.5, 127.0, '${now}')`,
      `INSERT INTO complex_trade_map (complex_no, sgg_code, umd_name, apt_name) VALUES ('A1', '11140', '신당동', '남산타운')`,
      `INSERT INTO complex_trade_map (complex_no, sgg_code, umd_name, apt_name) VALUES ('B1', '11140', '주교동', '벽산')`,
    ],
    "write"
  );
}

async function tradeCount() {
  return Number((await db.execute(`SELECT COUNT(*) AS n FROM trades`)).rows[0].n);
}

async function tradeMap() {
  const rs = await db.execute(`SELECT complex_no, umd_name, apt_name FROM complex_trade_map ORDER BY 1, 2, 3`);
  return rs.rows.map((r) => [r.complex_no, r.umd_name, r.apt_name]);
}

test("runTrades --purge-foreign --dry-run: 지울 건수만 보여 주고 아무것도 바꾸지 않는다", async () => {
  await seedPurgeDb();
  const fetched = forbidFetch();
  const log = captureLog();
  await runTrades(db, ["--purge-foreign", "--dry-run"]);

  assert.equal(fetched.count, 0);
  assert.equal(await tradeCount(), SEED_TRADES.length);
  assert.equal(await lastRun(), null);
  assert.deepEqual(await tradeMap(), [
    ["A1", "신당동", "남산타운"],
    ["B1", "주교동", "벽산"],
  ]);
  const out = log.join("\n");
  assert.match(out, /11140: 낯선 동 10개 13건 \+ 낀 행 2건/);
  assert.match(out, /지울 행 15건/);
  assert.match(out, /남김 — 11200 신당동 2건/);
  assert.match(out, /dry-run/);
});

test("runTrades --purge-foreign: 지우고 단지 매칭과 실거래 통계를 다시 만든다", async () => {
  await seedPurgeDb();
  const fetched = forbidFetch();
  captureLog();
  await runTrades(db, ["--purge-foreign"]);

  assert.equal(fetched.count, 0);
  assert.equal(await tradeCount(), SEED_TRADES.length - 15);
  // 잘못 이어져 있던 벽산 매칭이 사라진다
  assert.deepEqual(await tradeMap(), [["A1", "신당동", "남산타운"]]);
  const stats = await db.execute(
    `SELECT complex_no, area_group, peak_trade_price, peak_trade_date FROM complex_area_stats ORDER BY 1, 2`
  );
  assert.deepEqual(
    stats.rows.map((r) => [r.complex_no, Number(r.area_group), Number(r.peak_trade_price), r.peak_trade_date]),
    [["A1", 59, 110000, "2026-07-03"]]
  );
  const run = await lastRun();
  assert.equal(run?.status, "success");
  assert.deepEqual(run?.detail, { purgeForeign: true, deleted: 15, fetchLogReset: 2, sggs: ["11140"], matched: 1 });
});

test("runTrades --purge-foreign --native-before: 기준일을 늦추면 그 앞에 거래가 있는 동은 정상으로 본다", async () => {
  await seedPurgeDb();
  forbidFetch();
  const log = captureLog();
  // 새날동(2025-01-01 거래)이 정상이 되어 11140 의 낯선 동이 9개 → 지울 대상 없음
  await runTrades(db, ["--purge-foreign", "--dry-run", "--native-before", "2026-01-01"]);
  assert.match(log.join("\n"), /지울 행 0건/);
});

test("runTrades --purge-foreign --native-before: 날짜 형식이 아니면 오류를 내고 아무것도 지우지 않는다", async () => {
  await seedPurgeDb();
  forbidFetch();
  captureLog();
  await assert.rejects(
    runTrades(db, ["--purge-foreign", "--native-before", "2025"]),
    /--native-before 는 YYYY-MM-DD 형식이어야 합니다: 2025/
  );
  await assert.rejects(runTrades(db, ["--purge-foreign", "--native-before"]), /--native-before 는 YYYY-MM-DD/);
  assert.equal(await tradeCount(), SEED_TRADES.length);
  assert.equal(await lastRun(), null);
});
