/**
 * 테스트용: 국토부 실거래 CSV 본문을 만든다.
 * 머리말·머리줄은 실제 응답 사본(__fixtures__/trades/gwangmyeong-2026.csv)에서 가져온다.
 */
import fs from "node:fs";
import path from "node:path";

const FIXTURE = path.join(__dirname, "__fixtures__", "trades", "gwangmyeong-2026.csv");

/** 실제 응답 사본 그대로 (광명시 2026년 3건) */
export function gwangmyeongCsv(): string {
  return fs.readFileSync(FIXTURE, "utf8");
}

/** 머리말 + 머리줄 (자료 행 없음) */
export function csvHead(): string {
  const lines = gwangmyeongCsv().split("\n");
  const headerIdx = lines.findIndex((l) => l.startsWith('"NO"'));
  return lines.slice(0, headerIdx + 1).join("\n") + "\n";
}

export interface CsvTrade {
  sggText: string;
  apt: string;
  area: string;
  /** 계약년월 YYYYMM */
  ym: string;
  day: string;
  /** 거래금액(만원), 쉼표 포함 표기 */
  price: string;
  floor: string;
}

/** 실제 응답과 같은 열 순서의 자료 행 한 줄 */
export function csvLine(no: number, t: CsvTrade): string {
  const f = [
    String(no), t.sggText, "1", "0001", "0000", t.apt, t.area, t.ym, t.day, t.price,
    "-", t.floor, "개인", "개인", "2000", "시험로 1", "-", "중개거래", "-", "-",
  ];
  return f.map((v) => `"${v}"`).join(",");
}

export function tradesCsv(trades: CsvTrade[]): string {
  return csvHead() + trades.map((t, i) => csvLine(i + 1, t)).join("\n") + "\n";
}

// ── 정리(다른 지역 거래 삭제) 테스트용 시드 ─────────────────────────────────

interface SeedDb {
  batch(stmts: { sql: string; args: (string | number)[] }[], mode: "write"): Promise<unknown>;
}

type SeedTrade = [id: number, sgg: string, umd: string, apt: string, dealDate: string, price: number];

/**
 * 서울 중구(11140)에 다른 지역 거래 묶음이 섞인 상태를 만든다.
 *
 * 11140 — 낯선 동 10개(13건) + 그 사이에 낀 같은 이름 동 2건(1005·1100) = 지울 행 15건
 *   남길 행: 1·2·3·4(옛 id), 1050(낀 자리지만 2024년 거래), 1300(앞뒤 낯선 행 간격 201), 1500(묶음 뒤)
 * 11200 — 낯선 동 1개(신당동 2건): 경계 단지로 보고 남긴다
 * 41173 — 낯선 동 9개(각 1건): 기준(10개) 미만이라 남긴다
 */
export const SEED_TRADES: SeedTrade[] = [
  [1, "11140", "신당동", "남산타운", "2024-05-01", 90000],
  [2, "11140", "신당동", "남산타운", "2026-07-03", 110000],
  [3, "11140", "옛동", "옛단지", "2024-12-31", 30000],
  [4, "11140", "옛동", "옛단지", "2025-01-01", 31000],
  [1001, "11140", "영통동", "영통시험", "2026-07-16", 60000],
  [1002, "11140", "다산동", "다산시험", "2026-07-15", 61000],
  [1003, "11140", "산본동", "산본시험", "2026-07-14", 62000],
  [1004, "11140", "송도동", "송도시험", "2026-07-13", 63000],
  [1005, "11140", "주교동", "벽산", "2026-07-05", 20000],
  [1006, "11140", "범어동", "범어시험", "2026-07-12", 64000],
  [1007, "11140", "우동", "우동시험", "2026-07-11", 65000],
  [1008, "11140", "둔산동", "둔산시험", "2026-07-10", 66000],
  [1009, "11140", "봉선동", "봉선시험", "2026-07-09", 67000],
  [1010, "11140", "영통동", "영통시험", "2026-07-08", 68000],
  [1011, "11140", "상인동", "상인시험", "2026-07-07", 69000],
  [1012, "11140", "새날동", "새날시험", "2025-01-01", 70000],
  [1050, "11140", "신당동", "남산타운", "2024-11-11", 95000],
  [1100, "11140", "주교동", "동원", "2026-07-07", 21000],
  [1212, "11140", "다산동", "다산시험", "2026-07-06", 71000],
  [1300, "11140", "신당동", "새단지", "2026-07-20", 120000],
  [1413, "11140", "산본동", "산본시험", "2026-07-04", 72000],
  [1500, "11140", "신당동", "남산타운", "2026-08-01", 105000],
  [2001, "11200", "신당동", "경계단지", "2025-09-27", 80000],
  [2002, "11200", "신당동", "경계단지", "2025-03-01", 79000],
  [2003, "11200", "성수동1가", "성수단지", "2026-01-01", 150000],
  [3001, "41173", "일동", "시험", "2026-08-01", 40000],
  [3002, "41173", "이동", "시험", "2026-08-02", 40000],
  [3003, "41173", "삼동", "시험", "2026-08-03", 40000],
  [3004, "41173", "사동", "시험", "2026-08-04", 40000],
  [3005, "41173", "오동", "시험", "2026-08-05", 40000],
  [3006, "41173", "육동", "시험", "2026-08-06", 40000],
  [3007, "41173", "칠동", "시험", "2026-08-07", 40000],
  [3008, "41173", "팔동", "시험", "2026-08-08", 40000],
  [3009, "41173", "구동", "시험", "2026-08-09", 40000],
  [3100, "41173", "관양동", "관양단지", "2026-08-10", 90000],
];

/** SEED_TRADES 에서 지워져야 하는 id */
export const SEED_PURGE_IDS = [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011, 1012, 1100, 1212, 1413];

export async function seedForeignTrades(db: SeedDb): Promise<void> {
  const regions: [string, string, string, string][] = [
    ["1114016200", "신당동", "서울특별시", "중구"],
    ["1114015500", "주교동", "서울특별시", "중구"],
    ["1120011400", "성수동1가", "서울특별시", "성동구"],
    ["4117310100", "관양동", "안양시", "안양시 동안구"],
  ];
  const fetchLog: [string, string][] = [
    ["11140", "Y2024"], ["11140", "Y2025"], ["11140", "Y2026"], ["11200", "Y2025"], ["41173", "Y2026"],
  ];
  await db.batch(
    [
      ...regions.map((r) => ({
        sql: `INSERT INTO regions (cortar_no, name, city, division) VALUES (?, ?, ?, ?)`,
        args: r,
      })),
      ...SEED_TRADES.map(([id, sgg, umd, apt, dealDate, price]) => ({
        sql: `INSERT INTO trades (id, sgg_code, umd_name, apt_name, area_exclusive, deal_date, price, floor, canceled)
              VALUES (?, ?, ?, ?, 59.9, ?, ?, 5, 0)`,
        args: [id, sgg, umd, apt, dealDate, price],
      })),
      ...fetchLog.map(([sgg, ym]) => ({
        sql: `INSERT INTO trade_fetch_log (sgg_code, deal_ym, fetched_at, trade_count) VALUES (?, ?, '2026-12-01T00:00:00.000Z', 1)`,
        args: [sgg, ym],
      })),
    ],
    "write"
  );
}
