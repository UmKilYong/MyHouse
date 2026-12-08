/**
 * 로컬 DB 연결(src/db/client.ts)의 잠금 대기 테스트 — 임시 SQLite 파일 + 잠금을 잡는 자식 프로세스.
 * 다른 수집기가 같은 파일에 쓰는 동안 즉시 SQLITE_BUSY 로 죽지 않고 기다리는지 본다.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { busyTimeoutMs, getDb, openLocalDb } from "../src/db/client";
import { holdWriteLock } from "./lib/db-lock-holder";

let dir: string;
let url: string;
const opened: Client[] = [];

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "house-db-client-test-"));
  url = `file:${path.join(dir, "test.db")}`;
  const setup = createClient({ url });
  await setup.execute("CREATE TABLE t (x INTEGER)");
  setup.close();
});

afterEach(() => {
  for (const c of opened.splice(0)) c.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** transaction() 을 한 번 쓰면 libsql 이 연결을 새로 연다 — 새 연결에도 대기 설정이 따라가야 한다. */
async function useTransactionOnce(client: Client): Promise<void> {
  const tx = await client.transaction("read");
  await tx.execute("SELECT 1");
  await tx.commit();
}

/** 쓰기를 한 번 시도해 "성공" 또는 오류 코드를 돌려준다. */
async function tryWrite(client: Client): Promise<string> {
  try {
    await client.execute("INSERT INTO t VALUES (1)");
    return "성공";
  } catch (e) {
    return String((e as { code?: string }).code);
  }
}

test("busyTimeoutMs: 기본 5분, DB_BUSY_TIMEOUT_MS 로 바꾸고, 못 읽는 값은 기본값", () => {
  assert.equal(busyTimeoutMs(undefined), 300000);
  assert.equal(busyTimeoutMs(""), 300000);
  assert.equal(busyTimeoutMs("1000"), 1000);
  assert.equal(busyTimeoutMs("0"), 0);
  assert.equal(busyTimeoutMs("abc"), 300000);
  assert.equal(busyTimeoutMs("-5"), 300000);
});

test("openLocalDb: transaction() 을 쓴 뒤에도 다른 프로세스의 쓰기 잠금이 풀릴 때까지 기다린다", async () => {
  const client = openLocalDb(url, 30000);
  opened.push(client);
  await useTransactionOnce(client);
  const holder = await holdWriteLock(url, 800);

  assert.equal(await tryWrite(client), "성공");
  await holder.released;
});

test("openLocalDb: 잠금이 대기 시간보다 길면 SQLITE_BUSY 로 실패한다", async () => {
  const client = openLocalDb(url, 300);
  opened.push(client);
  const holder = await holdWriteLock(url, 1200);

  assert.equal(await tryWrite(client), "SQLITE_BUSY");
  await holder.released;
});

test("getDb: transaction() 을 쓴 뒤에도 쓰기 잠금을 기다린다", async () => {
  process.env.LOCAL_DB_URL = url;
  delete process.env.DB_BUSY_TIMEOUT_MS;
  const client = getDb();
  opened.push(client);
  await useTransactionOnce(client);
  const holder = await holdWriteLock(url, 800);

  assert.equal(await tryWrite(client), "성공");
  await holder.released;
});
