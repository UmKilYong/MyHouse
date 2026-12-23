/**
 * 단지↔실거래 매칭에 쓰는 프로필을 DB 에서 읽는다 (읽기 전용).
 */
import type { Client } from "@libsql/client";
import type { ComplexProfile, TradeMapRow, TradeNameProfile } from "./trade-map";
import type { AuditTrade } from "./trade-map-audit";

/** 단지와 매물 이력(전 기간, 내려간 매물 포함)의 면적·최고층 */
export async function loadComplexProfiles(db: Client): Promise<ComplexProfile[]> {
  const complexesRs = await db.execute(
    `SELECT c.complex_no, c.name AS complex_name, c.cortar_no, r.name AS region_name
     FROM complexes c JOIN regions r ON r.cortar_no = c.cortar_no`
  );
  const byNo = new Map<string, ComplexProfile>();
  for (const row of complexesRs.rows) {
    byNo.set(String(row.complex_no), {
      complexNo: String(row.complex_no),
      name: String(row.complex_name),
      // 네이버 동 코드와 국토부 시군구 코드는 앞 5자리가 같다 (부천시도 옛 구 코드 4119x 를 둘 다 유지)
      sgg: String(row.cortar_no).slice(0, 5),
      umd: String(row.region_name),
      areas: {},
      topFloor: null,
    });
  }
  // floor_info 는 "5/15"·"고/25" 꼴 — "/" 뒤가 그 동의 최고층
  const articlesRs = await db.execute(
    `SELECT complex_no, CAST(area_exclusive AS INTEGER) AS area, COUNT(*) AS n,
            MAX(CASE WHEN INSTR(floor_info, '/') > 0
                     THEN CAST(SUBSTR(floor_info, INSTR(floor_info, '/') + 1) AS INTEGER) END) AS top
     FROM articles WHERE area_exclusive IS NOT NULL
     GROUP BY complex_no, CAST(area_exclusive AS INTEGER)`
  );
  for (const row of articlesRs.rows) {
    const c = byNo.get(String(row.complex_no));
    if (!c) continue;
    const area = Number(row.area);
    if (area > 0) c.areas[area] = Number(row.n);
    const top = Number(row.top ?? 0);
    if (top > 0) c.topFloor = Math.max(c.topFloor ?? 0, top);
  }
  return [...byNo.values()];
}

/** 실거래 단지명마다 면적별 거래 수·최고 거래층 (해제 거래 제외) */
export async function loadTradeNameProfiles(db: Client): Promise<TradeNameProfile[]> {
  const rs = await db.execute(
    `SELECT sgg_code, umd_name, apt_name, CAST(area_exclusive AS INTEGER) AS area,
            COUNT(*) AS n, MAX(floor) AS max_floor
     FROM trades WHERE canceled = 0
     GROUP BY sgg_code, umd_name, apt_name, CAST(area_exclusive AS INTEGER)`
  );
  const byKey = new Map<string, TradeNameProfile>();
  for (const row of rs.rows) {
    const key = `${row.sgg_code}|${row.umd_name}|${row.apt_name}`;
    let t = byKey.get(key);
    if (!t) {
      t = { sgg: String(row.sgg_code), umd: String(row.umd_name), aptName: String(row.apt_name), areas: {}, maxFloor: null };
      byKey.set(key, t);
    }
    t.areas[Number(row.area)] = Number(row.n);
    if (row.max_floor != null) t.maxFloor = Math.max(t.maxFloor ?? Number(row.max_floor), Number(row.max_floor));
  }
  return [...byKey.values()];
}

/** 저장된 매칭 줄. 면적 조건 컬럼이 아직 없는 DB 도 읽는다 */
export async function loadTradeMapRows(db: Client): Promise<TradeMapRow[]> {
  const rs = await db.execute(`SELECT * FROM complex_trade_map`);
  return rs.rows.map((r) => ({
    complexNo: String(r.complex_no),
    sgg: String(r.sgg_code),
    umd: String(r.umd_name),
    aptName: String(r.apt_name),
    areaMin: r.area_min == null ? null : Number(r.area_min),
    areaMax: r.area_max == null ? null : Number(r.area_max),
  }));
}

/** 점검용 거래 묶음 — since(YYYY-MM-DD) 이후, 해제 제외, 거래명·면적·층별 건수 */
export async function loadAuditTrades(db: Client, since: string): Promise<AuditTrade[]> {
  const rs = await db.execute({
    sql: `SELECT sgg_code, umd_name, apt_name, area_exclusive AS area, floor, COUNT(*) AS n
          FROM trades WHERE canceled = 0 AND deal_date >= ?
          GROUP BY sgg_code, umd_name, apt_name, area_exclusive, floor`,
    args: [since],
  });
  return rs.rows.map((r) => ({
    sgg: String(r.sgg_code),
    umd: String(r.umd_name),
    aptName: String(r.apt_name),
    area: Number(r.area),
    floor: r.floor == null ? null : Number(r.floor),
    n: Number(r.n),
  }));
}
