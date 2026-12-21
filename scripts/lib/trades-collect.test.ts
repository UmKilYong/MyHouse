/**
 * 받은 실거래 CSV 한 건을 저장하는 경로 테스트 — 임시 SQLite 파일.
 * 요청한 시군구·연도의 행만 남고, 섞인 응답은 수집 완료로 기록되지 않는지 본다.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { ensureSchema } from "../../src/db/schema";
import { saveYearCsv } from "./trades-collect";
import { csvHead, gwangmyeongCsv, tradesCsv, type CsvTrade } from "./trades-fixture";

let dir: string;
let db: Client;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "house-trades-collect-test-"));
  db = createClient({ url: `file:${path.join(dir, "test.db")}` });
  await ensureSchema(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const REQ = { sgg: "41210", label: "경기도 광명시", year: 2026 };

const SUWON: CsvTrade = {
  sggText: "경기도 수원시 영통구 영통동", apt: "영통시험", area: "59.9000",
  ym: "202608", day: "03", price: "60,000", floor: "9",
};
const OTHER_YEAR: CsvTrade = {
  sggText: "경기도 광명시 철산동", apt: "주공13", area: "121.2600",
  ym: "202509", day: "10", price: "190,000", floor: "4",
};
const CHEOLSAN: CsvTrade = {
  sggText: "경기도 광명시 철산동", apt: "주공13", area: "121.2600",
  ym: "202612", day: "14", price: "205,000", floor: "10",
};
const SOHA: CsvTrade = {
  sggText: "경기도 광명시 소하동", apt: "개운저층", area: "46.9800",
  ym: "202612", day: "14", price: "25,500", floor: "3",
};

async function tradeRows() {
  const rs = await db.execute(
    `SELECT sgg_code, umd_name, apt_name, deal_date, price FROM trades ORDER BY umd_name, deal_date`
  );
  return rs.rows.map((r) => [r.sgg_code, r.umd_name, r.apt_name, r.deal_date, Number(r.price)]);
}

async function fetchLog() {
  const rs = await db.execute(`SELECT sgg_code, deal_ym, trade_count FROM trade_fetch_log ORDER BY 1, 2`);
  return rs.rows.map((r) => [r.sgg_code, r.deal_ym, Number(r.trade_count)]);
}

test("saveYearCsv: 정상 응답은 전부 저장하고 수집 완료로 기록한다", async () => {
  const result = await saveYearCsv(db, { ...REQ, text: gwangmyeongCsv() });
  assert.deepEqual(result, { saved: 3, foreign: 0, logged: true });
  assert.deepEqual(await tradeRows(), [
    ["41210", "광명동", "중앙하이츠2", "2026-12-16", 55000],
    ["41210", "소하동", "개운저층", "2026-12-14", 25500],
    ["41210", "철산동", "주공13", "2026-12-14", 205000],
  ]);
  assert.deepEqual(await fetchLog(), [["41210", "Y2026", 3]]);
});

test("saveYearCsv: 다른 시군구·다른 연도 행이 섞이면 맞는 행만 저장하고 수집 완료로 기록하지 않는다", async () => {
  const text = tradesCsv([CHEOLSAN, SUWON, OTHER_YEAR, SOHA]);
  const result = await saveYearCsv(db, { ...REQ, text });
  assert.deepEqual(result, { saved: 2, foreign: 2, logged: false });
  assert.deepEqual(await tradeRows(), [
    ["41210", "소하동", "개운저층", "2026-12-14", 25500],
    ["41210", "철산동", "주공13", "2026-12-14", 205000],
  ]);
  assert.deepEqual(await fetchLog(), []);
});

test("saveYearCsv: 맞는 행이 없고 다른 행만 있으면 아무것도 쓰지 않는다", async () => {
  await db.execute(
    `INSERT INTO trade_fetch_log (sgg_code, deal_ym, fetched_at, trade_count) VALUES ('41210','Y2026','2026-12-01T00:00:00.000Z',7)`
  );
  const result = await saveYearCsv(db, { ...REQ, text: tradesCsv([SUWON, OTHER_YEAR]) });
  assert.deepEqual(result, { saved: 0, foreign: 2, logged: false });
  assert.deepEqual(await tradeRows(), []);
  // 앞서 남긴 수집 기록은 그대로다
  assert.deepEqual(await fetchLog(), [["41210", "Y2026", 7]]);
});

test("saveYearCsv: 거래가 없는 응답(머리줄만)은 0건으로 수집 완료 기록한다", async () => {
  const result = await saveYearCsv(db, { ...REQ, text: csvHead() });
  assert.deepEqual(result, { saved: 0, foreign: 0, logged: true });
  assert.deepEqual(await tradeRows(), []);
  assert.deepEqual(await fetchLog(), [["41210", "Y2026", 0]]);
});
