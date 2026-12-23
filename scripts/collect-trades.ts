/**
 * 국토부 아파트 매매 실거래가 수집기 — 실거래가 공개시스템 CSV 다운로드 방식.
 * (rt.molit.go.kr 조건별 자료제공 — API 키 불필요)
 *
 * 사용법:
 *   npm run collect:trades                 # 미수집 연도 백필 + 최근 2개년 갱신
 *   npm run collect:trades -- --from 2015  # 백필 시작 연도 지정
 *   npm run collect:trades -- --sgg 41210  # 특정 시군구만
 *   npm run collect:trades -- --purge-foreign --dry-run  # 섞여 들어간 다른 지역 거래: 지울 건수만 보기
 *   npm run collect:trades -- --purge-foreign            # 지우고 단지 매칭·통계 재계산 (국토부 요청 없음)
 *   npm run collect:trades -- --remap-only --dry-run     # 단지 매칭만 다시 계산: 바뀔 줄 수만 보기
 *   npm run collect:trades -- --remap-only               # 단지 매칭·통계만 다시 만들기 (국토부 요청 없음)
 *
 * 시군구·연 단위로 CSV를 받아 trades에 upsert.
 * 수집 후 단지↔실거래 매칭(complex_trade_map)과 complex_area_stats 실거래 컬럼 갱신.
 */
import { loadEnv } from "./lib/env";
import { getDb } from "../src/db/client";
import { ensureSchema } from "../src/db/schema";
import { nowIso } from "./lib/dates";
import { SIDO_BY_PREFIX, sggLabel } from "./lib/trades-csv";
import { saveYearCsv } from "./lib/trades-collect";
import { applyForeignPurge, planForeignPurge } from "./lib/trades-purge";
import { buildTradeMap, type TradeMapRow } from "./lib/trade-map";
import { loadComplexProfiles, loadTradeMapRows, loadTradeNameProfiles } from "./lib/trade-map-db";
import { TRADE_MAP_OVERRIDES } from "./lib/trade-map-overrides";
import { tradeMapJoin } from "../src/lib/trade-join";
import type { Client, InStatement } from "@libsql/client";

const PAGE_URL = "https://rt.molit.go.kr/pt/xls/xls.do?mobileAt=";
const CSV_URL = "https://rt.molit.go.kr/pt/xls/ptXlsCSVDown.do";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DEFAULT_BACKFILL_FROM_YEAR = 2015;

/** 요청 사이 대기(ms). TRADES_DELAY_MS 로 바꾼다 (테스트는 0). */
function delayMs(): number {
  const ms = Number(process.env.TRADES_DELAY_MS ?? "");
  return process.env.TRADES_DELAY_MS && Number.isFinite(ms) && ms >= 0 ? ms : 1500;
}

// 네이버 동 코드와 국토부 시군구 코드는 동일하게 5자리 앞부분을 쓴다.
// (부천시는 구 폐지 뒤에도 국토부·네이버 모두 옛 구 코드 4119x를 유지 — 별도 매핑 불필요)
function mergeSgg(code: string): string {
  return code;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 국토부 CSV는 하루 100건 다운로드 제한 — 도달 시 정상 중단(다음 실행에서 이어받음) */
class DailyLimitError extends Error {}

let sessionCookie: string | null = null;

async function getSessionCookie(force = false): Promise<string> {
  if (sessionCookie && !force) return sessionCookie;
  const res = await fetch(PAGE_URL, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`rt.molit.go.kr 접속 실패: HTTP ${res.status}`);
  sessionCookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return sessionCookie;
}

/** 시군구·연도 CSV 본문(EUC-KR 해독 후)을 받는다. 행 검증·저장은 saveYearCsv 가 한다. */
async function fetchYearCsv(sgg: string, year: number): Promise<string> {
  const sido = SIDO_BY_PREFIX[sgg.slice(0, 2)];
  if (!sido) throw new Error(`지원하지 않는 시도 코드: ${sgg}`);
  const form = new URLSearchParams({
    srhThingNo: "A", // 아파트
    srhDelngSecd: "1", // 매매
    srhAddrGbn: "1",
    srhLfstsSecd: "1",
    srhNewRonSecd: "",
    srhSidoCd: sido.code,
    srhSggCd: sgg,
    srhEmdCd: "",
    srhLoadCd: "",
    srhHsmpCd: "",
    srhArea: "",
    srhLrArea: "",
    srhFromDt: `${year}-01-01`,
    srhToDt: `${year}-12-31`,
    srhFromAmount: "",
    srhToAmount: "",
    srhRoadNm: "",
    sidoNm: sido.name,
    sggNm: "",
    emdNm: "",
    loadNm: "",
    areaNm: "",
    hsmpNm: "",
    mobileAt: "",
  });

  let lastError: unknown;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const cookie = await getSessionCookie(attempt > 0);
      const res = await fetch(CSV_URL, {
        method: "POST",
        headers: {
          "User-Agent": UA,
          Referer: PAGE_URL,
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: cookie,
        },
        body: form.toString(),
        // 국토부 서버가 느릴 때 기본 10초 연결 타임아웃으로 실패 → 30초로 완화
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      const text = new TextDecoder("euc-kr").decode(buf);
      if (text.includes("error") && text.length < 500) {
        // 일일 다운로드 100건 제한 → 재시도 무의미, 즉시 중단 신호
        if (text.includes("초과") || text.includes("100")) {
          throw new DailyLimitError(text.slice(0, 200));
        }
        throw new Error(text.slice(0, 200));
      }
      return text;
    } catch (e) {
      if (e instanceof DailyLimitError) throw e; // 재시도하지 않음
      lastError = e;
      await sleep(5000 * (attempt + 1));
    }
  }
  throw lastError;
}

interface RemapResult {
  /** 거래명이 하나라도 이어진 단지 수 */
  matched: number;
  /** 새 매칭 줄 수 */
  rows: number;
  /** 저장돼 있던 매칭 줄 수 */
  before: number;
  added: number;
  removed: number;
  /** 매칭이 달라지는 단지 수 */
  changedComplexes: number;
}

const rowKey = (r: TradeMapRow) =>
  [r.complexNo, r.sgg, r.umd, r.aptName, r.areaMin ?? "", r.areaMax ?? ""].join("\u0001");

/**
 * 네이버 단지 ↔ 실거래 (sgg, umd, apt_name) 매칭 테이블 재구축.
 * 규칙은 scripts/lib/trade-map.ts (설명: docs/trade-map.md). dryRun 이면 계산만 하고 쓰지 않는다.
 */
async function rebuildTradeMap(db: Client, dryRun = false): Promise<RemapResult> {
  const [complexes, tradeNames, before] = await Promise.all([
    loadComplexProfiles(db),
    loadTradeNameProfiles(db),
    loadTradeMapRows(db),
  ]);
  const rows = buildTradeMap(complexes, tradeNames, TRADE_MAP_OVERRIDES);

  const beforeKeys = new Set(before.map(rowKey));
  const afterKeys = new Set(rows.map(rowKey));
  const changed = new Set<string>();
  let added = 0;
  let removed = 0;
  for (const r of rows) {
    if (!beforeKeys.has(rowKey(r))) {
      added++;
      changed.add(r.complexNo);
    }
  }
  for (const r of before) {
    if (!afterKeys.has(rowKey(r))) {
      removed++;
      changed.add(r.complexNo);
    }
  }
  const result: RemapResult = {
    matched: new Set(rows.map((r) => r.complexNo)).size,
    rows: rows.length,
    before: before.length,
    added,
    removed,
    changedComplexes: changed.size,
  };
  if (dryRun) return result;

  const stmts: InStatement[] = [{ sql: `DELETE FROM complex_trade_map`, args: [] }];
  for (const r of rows) {
    stmts.push({
      sql: `INSERT OR IGNORE INTO complex_trade_map (complex_no, sgg_code, umd_name, apt_name, area_min, area_max) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [r.complexNo, r.sgg, r.umd, r.aptName, r.areaMin, r.areaMax],
    });
  }
  for (let i = 0; i < stmts.length; i += 500) {
    await db.batch(stmts.slice(i, i + 500), "write");
  }
  return result;
}

/**
 * complex_area_stats의 실거래 컬럼 갱신 (최근 6개월 평균 + 역대 최고가).
 * 먼저 전부 비운 뒤 지금 매칭으로 다시 채운다 — 매칭이 빠진 단지·면적에 옛 값이 남지 않게.
 */
async function updateTradeStats(db: Client): Promise<void> {
  const now = nowIso();
  const sixMonthsAgo = new Date(Date.now() - 183 * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  await db.batch(
    [
      `UPDATE complex_area_stats
          SET recent_trade_avg=NULL, recent_trade_count=0, peak_trade_price=NULL, peak_trade_date=NULL
        WHERE recent_trade_avg IS NOT NULL OR recent_trade_count != 0
           OR peak_trade_price IS NOT NULL OR peak_trade_date IS NOT NULL`,
      {
        sql: `INSERT INTO complex_area_stats
                (complex_no, area_group, ask_count, recent_trade_avg, recent_trade_count,
                 peak_trade_price, peak_trade_date, updated_at)
              SELECT m.complex_no,
                     CAST(t.area_exclusive AS INTEGER),
                     0,
                     CAST(AVG(CASE WHEN t.deal_date >= ? THEN t.price END) AS INTEGER),
                     SUM(CASE WHEN t.deal_date >= ? THEN 1 ELSE 0 END),
                     MAX(t.price),
                     SUBSTR(MAX(printf('%09d|%s', t.price, t.deal_date)), 11),
                     ?
              FROM complex_trade_map m
              JOIN trades t ON ${tradeMapJoin("m", "t")}
              WHERE t.canceled = 0
              GROUP BY m.complex_no, CAST(t.area_exclusive AS INTEGER)
              ON CONFLICT(complex_no, area_group) DO UPDATE SET
                recent_trade_avg=excluded.recent_trade_avg,
                recent_trade_count=excluded.recent_trade_count,
                peak_trade_price=excluded.peak_trade_price,
                peak_trade_date=excluded.peak_trade_date,
                updated_at=excluded.updated_at`,
        args: [sixMonthsAgo, sixMonthsAgo, now],
      },
    ],
    "write"
  );
}

/**
 * 단지 매칭과 실거래 통계만 다시 만든다 (--remap-only). 국토부에는 요청하지 않는다.
 * --dry-run 이면 바뀔 줄 수만 보여 주고 DB 에 아무것도 쓰지 않는다.
 */
async function runRemap(db: Client, args: string[]): Promise<void> {
  const dryRun = args.includes("--dry-run");
  const summary = (r: RemapResult) =>
    `매칭 줄 ${r.before} → ${r.rows} (추가 ${r.added}, 삭제 ${r.removed}), 바뀌는 단지 ${r.changedComplexes}개, 매칭된 단지 ${r.matched}개`;
  if (dryRun) {
    console.log(summary(await rebuildTradeMap(db, true)));
    console.log("dry-run — 아무것도 쓰지 않았습니다. 다시 만들려면 --dry-run 을 빼고 실행하세요.");
    return;
  }

  await ensureSchema(db);
  const runRs = await db.execute({
    sql: `INSERT INTO collect_runs (kind, started_at, status) VALUES ('trades', ?, 'running') RETURNING id`,
    args: [nowIso()],
  });
  const runId = Number(runRs.rows[0].id);
  try {
    const result = await rebuildTradeMap(db);
    await updateTradeStats(db);
    console.log(`${summary(result)}, 실거래 통계 갱신 완료`);
    await db.execute({
      sql: `UPDATE collect_runs SET finished_at=?, status='success', detail=? WHERE id=?`,
      args: [nowIso(), JSON.stringify({ remapOnly: true, matched: result.matched }), runId],
    });
  } catch (e) {
    await db.execute({
      sql: `UPDATE collect_runs SET finished_at=?, status='error', detail=? WHERE id=?`,
      args: [nowIso(), String(e), runId],
    });
    throw e;
  }
}

/**
 * 이미 들어간 다른 지역 거래 정리 (--purge-foreign). 국토부에는 요청하지 않는다.
 * --dry-run 이면 지울 건수만 보여 주고 DB 에 아무것도 쓰지 않는다.
 */
async function runPurge(db: Client, args: string[]): Promise<void> {
  const dryRun = args.includes("--dry-run");
  const beforeIdx = args.indexOf("--native-before");
  const nativeBefore = beforeIdx >= 0 ? args[beforeIdx + 1] : undefined;
  if (beforeIdx >= 0 && !/^\d{4}-\d{2}-\d{2}$/.test(nativeBefore ?? "")) {
    throw new Error(`--native-before 는 YYYY-MM-DD 형식이어야 합니다: ${nativeBefore}`);
  }
  const plan = await planForeignPurge(db, nativeBefore ? { nativeBefore } : {});

  let total = 0;
  for (const t of plan.targets) {
    total += t.ids.length;
    console.log(
      `${t.sgg}: 낯선 동 ${t.foreignUmds}개 ${t.foreignRows}건 + 낀 행 ${t.sandwichedRows}건 (계약일 ${t.minDate}~${t.maxDate})`
    );
  }
  for (const k of plan.kept) {
    console.log(`남김 — ${k.sgg} ${k.umdName} ${k.rows}건 (낯선 동이 기준 미만: 경계 단지로 봄)`);
  }
  console.log(`지울 행 ${total}건 (시군구 ${plan.targets.length}곳)`);
  if (dryRun) {
    console.log("dry-run — 아무것도 지우지 않았습니다. 지우려면 --dry-run 을 빼고 다시 실행하세요.");
    return;
  }

  await ensureSchema(db);
  const runRs = await db.execute({
    sql: `INSERT INTO collect_runs (kind, started_at, status) VALUES ('trades', ?, 'running') RETURNING id`,
    args: [nowIso()],
  });
  const runId = Number(runRs.rows[0].id);
  try {
    const { deleted, fetchLogReset } = await applyForeignPurge(db, plan);
    const { matched } = await rebuildTradeMap(db);
    await updateTradeStats(db);
    console.log(
      `삭제 ${deleted}건, 수집 기록 ${fetchLogReset}건 초기화(다음 수집 때 다시 받음), 단지 매칭 ${matched}개, 실거래 통계 갱신 완료`
    );
    await db.execute({
      sql: `UPDATE collect_runs SET finished_at=?, status='success', detail=? WHERE id=?`,
      args: [
        nowIso(),
        JSON.stringify({ purgeForeign: true, deleted, fetchLogReset, sggs: plan.targets.map((t) => t.sgg), matched }),
        runId,
      ],
    });
  } catch (e) {
    await db.execute({
      sql: `UPDATE collect_runs SET finished_at=?, status='error', detail=? WHERE id=?`,
      args: [nowIso(), String(e), runId],
    });
    throw e;
  }
}

/** 실거래 수집 1회. args 는 명령줄 인자(process.argv.slice(2)) 그대로. */
export async function runTrades(db: Client, args: string[]): Promise<void> {
  if (args.includes("--purge-foreign")) return runPurge(db, args);
  if (args.includes("--remap-only")) return runRemap(db, args);
  const fromIdx = args.indexOf("--from");
  const backfillFromYear = Number(
    fromIdx >= 0
      ? args[fromIdx + 1]
      : process.env.TRADES_BACKFILL_FROM_YEAR || DEFAULT_BACKFILL_FROM_YEAR
  );

  await ensureSchema(db);

  const runRs = await db.execute({
    sql: `INSERT INTO collect_runs (kind, started_at, status) VALUES ('trades', ?, 'running') RETURNING id`,
    args: [nowIso()],
  });
  const runId = Number(runRs.rows[0].id);

  try {
    const sggRs = await db.execute(
      `SELECT SUBSTR(cortar_no, 1, 5) AS sgg, MIN(division) AS division
       FROM regions WHERE active=1 GROUP BY sgg ORDER BY sgg`
    );
    // 받은 행이 요청한 시군구의 것인지 확인할 이름 — 예: 41210 → "경기도 광명시"
    const labels = new Map<string, string>();
    for (const r of sggRs.rows) {
      const sgg = mergeSgg(String(r.sgg));
      if (!labels.has(sgg)) labels.set(sgg, sggLabel(sgg, String(r.division)));
    }
    let sggCodes = [...labels.keys()];
    const sggIdx = args.indexOf("--sgg");
    if (sggIdx >= 0) sggCodes = sggCodes.filter((s) => s === args[sggIdx + 1]);
    if (sggCodes.length === 0) {
      throw new Error("regions가 비어 있습니다. 먼저 collect:naver를 실행하세요.");
    }

    const fetchedRs = await db.execute(`SELECT sgg_code, deal_ym FROM trade_fetch_log`);
    const fetched = new Set(fetchedRs.rows.map((r) => `${r.sgg_code}|${r.deal_ym}`));
    const currentYear = new Date(Date.now() + 9 * 3600 * 1000).getUTCFullYear();

    let totalTrades = 0;
    let fetchedYears = 0;
    let foreignRows = 0;
    const mixedYears: string[] = []; // 다른 지역·다른 연도 행이 섞여 온 "시군구 연도"
    let limitHit = false;
    outer: for (const sgg of sggCodes) {
      for (let year = backfillFromYear; year <= currentYear; year++) {
        // 최근 2개년은 항상 재수집 (지연 신고·해제 반영), 과거는 1회만
        if (year < currentYear - 1 && fetched.has(`${sgg}|Y${year}`)) continue;
        let text;
        try {
          text = await fetchYearCsv(sgg, year);
        } catch (e) {
          if (e instanceof DailyLimitError) {
            console.log(
              `일일 다운로드 100건 제한 도달 — 실거래 수집 중단 (이번 ${fetchedYears}건 수집, 나머지는 다음 실행에서 이어받음)`
            );
            limitHit = true;
            break outer;
          }
          throw e;
        }
        const saved = await saveYearCsv(db, { sgg, label: labels.get(sgg)!, year, text });
        totalTrades += saved.saved;
        fetchedYears++;
        if (saved.foreign > 0) {
          foreignRows += saved.foreign;
          mixedYears.push(`${sgg} ${year}`);
          console.log(
            `${sgg} ${year}: ${saved.saved}건 저장, 다른 지역·다른 연도 ${saved.foreign}건 버림 — 수집 완료로 기록하지 않음`
          );
        } else {
          console.log(`${sgg} ${year}: ${saved.saved}건`);
        }
        await sleep(delayMs());
      }
    }

    const { matched } = await rebuildTradeMap(db);
    await updateTradeStats(db);
    console.log(`단지 매칭: ${matched}개, 실거래 통계 갱신 완료`);

    await db.execute({
      sql: `UPDATE collect_runs SET finished_at=?, status='success', detail=? WHERE id=?`,
      args: [nowIso(), JSON.stringify({ sggCount: sggCodes.length, fetchedYears, totalTrades, matched, limitHit, foreignRows, mixedYears }), runId],
    });
  } catch (e) {
    await db.execute({
      sql: `UPDATE collect_runs SET finished_at=?, status='error', detail=? WHERE id=?`,
      args: [nowIso(), String(e), runId],
    });
    throw e;
  }
}

async function main() {
  loadEnv();
  await runTrades(getDb(), process.argv.slice(2));
}

// 직접 실행했을 때만 수집을 돌린다 (테스트에서 import 할 때는 돌리지 않는다)
if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
