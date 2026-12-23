/**
 * 단지 상세 API(GET /api/complexes/[id]) — 서버 없이 핸들러를 직접 부른다.
 * 실거래 목록이 complex_trade_map 의 면적 조건을 지키는지 본다.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { NextRequest } from "next/server";
import { ensureSchema } from "../src/db/schema";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "house-route-test-"));
process.env.LOCAL_DB_URL = `file:${path.join(dir, "test.db")}`;
// 로컬 SQLite 를 읽게 한다 (D1 설정이 있으면 D1 로 간다)
delete process.env.CF_ACCOUNT_ID;
delete process.env.CF_D1_DATABASE_ID;
delete process.env.CF_API_TOKEN;

const NOW = "2026-12-01T00:00:00.000Z";

before(async () => {
  const db = createClient({ url: process.env.LOCAL_DB_URL! });
  await ensureSchema(db);
  await db.batch(
    [
      `INSERT INTO regions (cortar_no, name, city, division) VALUES ('4119410700', '소사본동', '부천시', '부천시 소사구')`,
      `INSERT INTO complexes (complex_no, name, cortar_no, lat, lng, updated_at) VALUES ('3960', '주공1단지', '4119410700', 37.47, 126.79, '${NOW}')`,
      `INSERT INTO complexes (complex_no, name, cortar_no, lat, lng, updated_at) VALUES ('18957', '주공3단지', '4119410700', 37.47, 126.79, '${NOW}')`,
      `INSERT INTO complexes (complex_no, name, cortar_no, lat, lng, updated_at) VALUES ('14462', '소새울역중흥S클래스', '4119410700', 37.47, 126.79, '${NOW}')`,
      `INSERT INTO complex_trade_map (complex_no, sgg_code, umd_name, apt_name, area_min, area_max) VALUES ('3960', '41194', '소사본동', '주공', NULL, 59)`,
      `INSERT INTO complex_trade_map (complex_no, sgg_code, umd_name, apt_name, area_min, area_max) VALUES ('18957', '41194', '소사본동', '주공', 59, NULL)`,
      `INSERT INTO complex_trade_map (complex_no, sgg_code, umd_name, apt_name) VALUES ('14462', '41194', '소사본동', '주공뜨란채')`,
      `INSERT INTO trades (sgg_code, umd_name, apt_name, area_exclusive, deal_date, price, floor) VALUES ('41194', '소사본동', '주공', 37.67, '2026-11-01', 21000, 3)`,
      `INSERT INTO trades (sgg_code, umd_name, apt_name, area_exclusive, deal_date, price, floor) VALUES ('41194', '소사본동', '주공', 58.14, '2026-11-02', 33000, 15)`,
      `INSERT INTO trades (sgg_code, umd_name, apt_name, area_exclusive, deal_date, price, floor) VALUES ('41194', '소사본동', '주공', 59.45, '2026-11-03', 41000, 20)`,
      `INSERT INTO trades (sgg_code, umd_name, apt_name, area_exclusive, deal_date, price, floor) VALUES ('41194', '소사본동', '주공뜨란채', 84.97, '2026-11-04', 62000, 9)`,
    ],
    "write"
  );
  db.close();
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function tradesOf(id: string): Promise<[string, number, number][]> {
  const { GET } = await import("../src/app/api/complexes/[id]/route");
  const res = await GET(new NextRequest(`http://localhost/api/complexes/${id}`), { params: Promise.resolve({ id }) });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { trades: { dealDate: string; price: number; areaExclusive: number }[] };
  return body.trades.map((t) => [t.dealDate, t.areaExclusive, t.price]);
}

test("단지 상세: 면적 상한이 있는 매핑은 그 미만 면적의 거래만 보여 준다", async () => {
  assert.deepEqual(await tradesOf("3960"), [
    ["2026-11-02", 58.14, 33000],
    ["2026-11-01", 37.67, 21000],
  ]);
});

test("단지 상세: 면적 하한이 있는 매핑은 그 이상 면적의 거래만 보여 준다", async () => {
  assert.deepEqual(await tradesOf("18957"), [["2026-11-03", 59.45, 41000]]);
});

test("단지 상세: 면적 조건이 없는 매핑은 모든 거래를 보여 준다", async () => {
  assert.deepEqual(await tradesOf("14462"), [["2026-11-04", 84.97, 62000]]);
});
