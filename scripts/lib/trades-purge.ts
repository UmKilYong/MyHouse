/**
 * trades 에 이미 들어간 "다른 지역 거래"를 찾아 지운다.
 *
 * 저장된 행에는 CSV "시군구" 원문이 없어 동 이름과 id(들어온 순서)로 판단한다.
 * - 낯선 동: 그 시군구의 regions 에도 없고, nativeBefore 이전 거래에도 없는 동 이름
 * - 낯선 동이 minForeignUmds 개 이상인 시군구만 정리 대상 (1~2개는 경계 단지로 보고 남긴다)
 * - 낀 행: 지울 행 두 개 사이(id 간격 maxGap 이내)에 들어온, 동 이름만 같은 다른 지역 행
 */
import type { Client, InStatement } from "@libsql/client";

export interface PurgeOptions {
  /** 이 날짜 앞의 거래는 정상으로 본다 (동 이름 기준이 되고, 지우지 않는다) */
  nativeBefore: string;
  minForeignUmds: number;
  maxGap: number;
}

export const DEFAULT_PURGE_OPTIONS: PurgeOptions = {
  nativeBefore: "2025-01-01",
  minForeignUmds: 10,
  maxGap: 200,
};

export interface PurgeTarget {
  sgg: string;
  /** 낯선 동 이름 수 */
  foreignUmds: number;
  /** 낯선 동 이름으로 들어온 행 수 */
  foreignRows: number;
  /** 그 사이에 낀 행 수 */
  sandwichedRows: number;
  minDate: string;
  maxDate: string;
  /** 지울 행이 있는 계약 연도 */
  years: number[];
  /** 지울 행 id (낯선 동 + 낀 행) */
  ids: number[];
}

export interface PurgePlan {
  targets: PurgeTarget[];
  /** 낯선 동이 기준 미만이라 남기는 것 */
  kept: { sgg: string; umdName: string; rows: number }[];
}

/** id 순으로 정렬된 행에서, 낯선 행 두 개 사이(간격 maxGap 이내)에 낀 정상 이름 행의 id */
export function sandwichedIds(rows: { id: number; foreign: boolean }[], maxGap: number): number[] {
  const out: number[] = [];
  let prevForeign: number | null = null;
  let between: number[] = [];
  for (const r of rows) {
    if (!r.foreign) {
      if (prevForeign !== null) between.push(r.id);
      continue;
    }
    if (prevForeign !== null && r.id - prevForeign <= maxGap) out.push(...between);
    prevForeign = r.id;
    between = [];
  }
  return out;
}

export async function planForeignPurge(
  db: Client,
  options: Partial<PurgeOptions> = {}
): Promise<PurgePlan> {
  const opts = { ...DEFAULT_PURGE_OPTIONS, ...options };

  // 정상 동 이름: regions 의 동 + nativeBefore 이전 거래의 동
  const nativeRs = await db.execute({
    sql: `SELECT DISTINCT SUBSTR(cortar_no, 1, 5) AS sgg, name AS umd FROM regions
          UNION
          SELECT DISTINCT sgg_code, umd_name FROM trades WHERE deal_date < ?`,
    args: [opts.nativeBefore],
  });
  const native = new Set(nativeRs.rows.map((r) => `${r.sgg}|${r.umd}`));

  const umdRs = await db.execute({
    sql: `SELECT sgg_code, umd_name, COUNT(*) AS n FROM trades
          WHERE deal_date >= ? GROUP BY sgg_code, umd_name ORDER BY sgg_code, umd_name`,
    args: [opts.nativeBefore],
  });
  const strange = new Map<string, { umdName: string; rows: number }[]>();
  for (const r of umdRs.rows) {
    const sgg = String(r.sgg_code);
    if (native.has(`${sgg}|${r.umd_name}`)) continue;
    if (!strange.has(sgg)) strange.set(sgg, []);
    strange.get(sgg)!.push({ umdName: String(r.umd_name), rows: Number(r.n) });
  }

  const plan: PurgePlan = { targets: [], kept: [] };
  for (const [sgg, umds] of strange) {
    if (umds.length < opts.minForeignUmds) {
      for (const u of umds) plan.kept.push({ sgg, umdName: u.umdName, rows: u.rows });
      continue;
    }
    const strangeNames = new Set(umds.map((u) => u.umdName));
    const rowsRs = await db.execute({
      sql: `SELECT id, umd_name, deal_date FROM trades WHERE sgg_code = ? AND deal_date >= ? ORDER BY id`,
      args: [sgg, opts.nativeBefore],
    });
    const rows = rowsRs.rows.map((r) => ({
      id: Number(r.id),
      dealDate: String(r.deal_date),
      foreign: strangeNames.has(String(r.umd_name)),
    }));
    const sandwiched = new Set(sandwichedIds(rows, opts.maxGap));
    const doomed = rows.filter((r) => r.foreign || sandwiched.has(r.id));
    const dates = doomed.map((r) => r.dealDate).sort();
    plan.targets.push({
      sgg,
      foreignUmds: umds.length,
      foreignRows: doomed.length - sandwiched.size,
      sandwichedRows: sandwiched.size,
      minDate: dates[0],
      maxDate: dates[dates.length - 1],
      years: [...new Set(dates.map((d) => Number(d.slice(0, 4))))],
      ids: doomed.map((r) => r.id),
    });
  }
  return plan;
}

/** 계획의 행을 지우고, 지운 시군구·연도를 trade_fetch_log 에서 빼 다음 수집 때 다시 받게 한다. */
export async function applyForeignPurge(
  db: Client,
  plan: PurgePlan
): Promise<{ deleted: number; fetchLogReset: number }> {
  let deleted = 0;
  let fetchLogReset = 0;
  for (const t of plan.targets) {
    const stmts: InStatement[] = [];
    for (let i = 0; i < t.ids.length; i += 500) {
      const chunk = t.ids.slice(i, i + 500);
      stmts.push({
        sql: `DELETE FROM trades WHERE id IN (${chunk.map(() => "?").join(",")})`,
        args: chunk,
      });
    }
    for (let i = 0; i < stmts.length; i += 50) {
      const results = await db.batch(stmts.slice(i, i + 50), "write");
      for (const r of results) deleted += r.rowsAffected;
    }
    const logRs = await db.execute({
      sql: `DELETE FROM trade_fetch_log WHERE sgg_code = ? AND deal_ym IN (${t.years.map(() => "?").join(",")})`,
      args: [t.sgg, ...t.years.map((y) => `Y${y}`)],
    });
    fetchLogReset += logRs.rowsAffected;
  }
  return { deleted, fetchLogReset };
}
