/**
 * 받은 실거래 CSV 한 건(시군구·연도)을 검증해 trades 에 저장한다.
 */
import type { Client, InStatement } from "@libsql/client";
import { nowIso } from "./dates";
import { parseCsv, splitForeign, type TradeRow } from "./trades-csv";

export interface SaveYearResult {
  /** 저장한 행 수 (요청한 시군구·연도의 행) */
  saved: number;
  /** 버린 행 수 (다른 시군구이거나 다른 연도) */
  foreign: number;
  /** trade_fetch_log 에 수집 완료로 기록했는지 */
  logged: boolean;
}

async function insertTrades(db: Client, sgg: string, rows: TradeRow[], logYear: number | null): Promise<void> {
  const stmts: InStatement[] = rows.map((t) => ({
    sql: `INSERT INTO trades (sgg_code, umd_name, apt_name, area_exclusive, deal_date, price, floor, canceled)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(sgg_code, umd_name, apt_name, area_exclusive, deal_date, price, floor)
          DO UPDATE SET canceled=excluded.canceled`,
    args: [sgg, t.umdName, t.aptName, t.areaExclusive, t.dealDate, t.price, t.floor, t.canceled ? 1 : 0],
  }));
  if (logYear !== null) {
    stmts.push({
      sql: `INSERT INTO trade_fetch_log (sgg_code, deal_ym, fetched_at, trade_count)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(sgg_code, deal_ym) DO UPDATE SET
              fetched_at=excluded.fetched_at, trade_count=excluded.trade_count`,
      args: [sgg, `Y${logYear}`, nowIso(), rows.length],
    });
  }
  // 대량 insert를 500개 단위로 나눠 실행 (Turso HTTP 요청 크기 제한 대비)
  for (let i = 0; i < stmts.length; i += 500) {
    await db.batch(stmts.slice(i, i + 500), "write");
  }
}

/**
 * CSV 본문을 해석해 요청한 시군구·연도의 행만 저장한다.
 * - 다른 행이 섞여 있으면 버리고, 그 응답은 수집 완료로 기록하지 않는다.
 * - 맞는 행이 하나도 없는데 다른 행만 있으면 아무것도 쓰지 않는다.
 */
export async function saveYearCsv(
  db: Client,
  req: { sgg: string; label: string; year: number; text: string }
): Promise<SaveYearResult> {
  const { kept, foreign } = splitForeign(parseCsv(req.text), req.label, req.year);
  if (kept.length === 0 && foreign.length > 0) {
    return { saved: 0, foreign: foreign.length, logged: false };
  }
  const logged = foreign.length === 0;
  await insertTrades(db, req.sgg, kept, logged ? req.year : null);
  return { saved: kept.length, foreign: foreign.length, logged };
}
