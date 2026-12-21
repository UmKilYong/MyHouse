/**
 * 이미 들어간 다른 지역 거래를 찾아 지우는 경로 테스트 — 임시 SQLite 파일.
 * 시드(trades-fixture.ts 의 SEED_TRADES)의 구성은 그 파일 주석에 적혀 있다.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { ensureSchema } from "../../src/db/schema";
import { applyForeignPurge, planForeignPurge, sandwichedIds } from "./trades-purge";
import { SEED_PURGE_IDS, SEED_TRADES, seedForeignTrades } from "./trades-fixture";

let dir: string;
let db: Client;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "house-trades-purge-test-"));
  db = createClient({ url: `file:${path.join(dir, "test.db")}` });
  await ensureSchema(db);
  await seedForeignTrades(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function tradeIds(): Promise<number[]> {
  const rs = await db.execute(`SELECT id FROM trades ORDER BY id`);
  return rs.rows.map((r) => Number(r.id));
}

async function fetchLog(): Promise<string[]> {
  const rs = await db.execute(`SELECT sgg_code, deal_ym FROM trade_fetch_log ORDER BY 1, 2`);
  return rs.rows.map((r) => `${r.sgg_code} ${r.deal_ym}`);
}

// ── 낀 행 판정 (순수 함수) ────────────────────────────────────────────────

test("sandwichedIds: 낯선 행 두 개 사이의 정상 이름 행을 고른다", () => {
  const rows = [
    { id: 1, foreign: false },
    { id: 10, foreign: true },
    { id: 11, foreign: false },
    { id: 12, foreign: false },
    { id: 13, foreign: true },
    { id: 14, foreign: false },
  ];
  assert.deepEqual(sandwichedIds(rows, 200), [11, 12]);
});

test("sandwichedIds: 앞뒤 낯선 행의 id 간격이 기준과 같으면 고르고, 1 크면 고르지 않는다", () => {
  const at = (next: number) => [
    { id: 100, foreign: true },
    { id: 150, foreign: false },
    { id: next, foreign: true },
  ];
  assert.deepEqual(sandwichedIds(at(300), 200), [150]);
  assert.deepEqual(sandwichedIds(at(301), 200), []);
});

test("sandwichedIds: 빈 목록·낯선 행이 없거나 하나뿐이면 빈 목록", () => {
  assert.deepEqual(sandwichedIds([], 200), []);
  assert.deepEqual(sandwichedIds([{ id: 1, foreign: false }, { id: 2, foreign: false }], 200), []);
  assert.deepEqual(
    sandwichedIds([{ id: 1, foreign: false }, { id: 2, foreign: true }, { id: 3, foreign: false }], 200),
    []
  );
});

// ── 계획 (dry-run 이 보여 주는 것) ────────────────────────────────────────

test("planForeignPurge: 낯선 동이 10개 이상인 시군구만 대상으로, 낯선 동 행과 낀 행을 고른다", async () => {
  const plan = await planForeignPurge(db);
  assert.deepEqual(plan.targets, [
    {
      sgg: "11140",
      foreignUmds: 10,
      foreignRows: 13,
      sandwichedRows: 2,
      minDate: "2025-01-01",
      maxDate: "2026-07-16",
      years: [2025, 2026],
      ids: SEED_PURGE_IDS,
    },
  ]);
});

test("planForeignPurge: 낯선 동이 기준 미만인 시군구는 남길 목록으로 보여 준다", async () => {
  const plan = await planForeignPurge(db);
  assert.deepEqual(plan.kept, [
    { sgg: "11200", umdName: "신당동", rows: 2 },
    ...["구동", "사동", "삼동", "오동", "육동", "이동", "일동", "칠동", "팔동"].map((umdName) => ({
      sgg: "41173",
      umdName,
      rows: 1,
    })),
  ]);
});

test("planForeignPurge: 계획만 세우고 행은 지우지 않는다", async () => {
  await planForeignPurge(db);
  assert.equal((await tradeIds()).length, SEED_TRADES.length);
  assert.equal((await fetchLog()).length, 5);
});

test("planForeignPurge: minForeignUmds 를 9로 낮추면 낯선 동 9개인 시군구도 대상이 된다", async () => {
  const plan = await planForeignPurge(db, { minForeignUmds: 9 });
  assert.deepEqual(plan.targets.map((t) => [t.sgg, t.foreignUmds, t.ids.length]), [
    ["11140", 10, 15],
    ["41173", 9, 9],
  ]);
});

test("planForeignPurge: nativeBefore 를 늦추면 그 앞에 거래가 있는 동은 정상으로 본다", async () => {
  // 새날동(2025-01-01 거래)이 정상이 되어 11140 의 낯선 동이 9개 → 대상 없음
  const plan = await planForeignPurge(db, { nativeBefore: "2026-01-01" });
  assert.deepEqual(plan.targets, []);
  assert.equal(plan.kept.filter((k) => k.sgg === "11140").length, 9);
});

// ── 삭제 ────────────────────────────────────────────────────────────────

test("applyForeignPurge: 계획의 행만 지우고 경계 단지·2024년 이전·묶음 밖 행은 남긴다", async () => {
  const result = await applyForeignPurge(db, await planForeignPurge(db));
  assert.equal(result.deleted, 15);
  assert.deepEqual(
    await tradeIds(),
    [1, 2, 3, 4, 1050, 1300, 1500, 2001, 2002, 2003, 3001, 3002, 3003, 3004, 3005, 3006, 3007, 3008, 3009, 3100]
  );
});

test("applyForeignPurge: 지운 시군구·연도의 수집 기록을 빼 다음 수집 때 다시 받게 한다", async () => {
  const result = await applyForeignPurge(db, await planForeignPurge(db));
  assert.equal(result.fetchLogReset, 2);
  assert.deepEqual(await fetchLog(), ["11140 Y2024", "11200 Y2025", "41173 Y2026"]);
});

test("applyForeignPurge: 대상이 없으면 아무것도 지우지 않는다", async () => {
  const result = await applyForeignPurge(db, { targets: [], kept: [] });
  assert.deepEqual(result, { deleted: 0, fetchLogReset: 0 });
  assert.equal((await tradeIds()).length, SEED_TRADES.length);
});

test("applyForeignPurge: 다시 계획을 세우면 대상이 없다", async () => {
  await applyForeignPurge(db, await planForeignPurge(db));
  const again = await planForeignPurge(db);
  assert.deepEqual(again.targets, []);
});
