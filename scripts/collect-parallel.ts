/**
 * 네이버 매물 수집 병렬 드라이버 — 도시별 자식 프로세스를 동시성 상한 아래서 돌린다.
 *
 * 사용법:
 *   npm run collect:parallel                         # 기본: 동시 2개, 전 대상 도시, --resume
 *   npm run collect:parallel -- --concurrency 3      # 동시 3개
 *   npm run collect:parallel -- --city 안양시,광명시  # 특정 도시만
 *   npm run collect:parallel -- --no-resume          # 이어하기 끄기(전체 재수집)
 *
 * 각 자식은 `collect-naver.ts --city <시> --resume --skip-finalize` 로 수집만 하고,
 * 모든 도시가 끝나면 드라이버가 `--finalize-only` 로 통계·하드삭제를 1회 실행한다.
 * 도시별 로그는 data/collect-<시>.log 에 남는다.
 *
 * ⚠️ 네이버 차단 위험: 동시 실행 수를 올리면 한 IP의 초당 요청이 그만큼 늘어난다.
 *    차단(TOO_MANY_REQUESTS/HTTP 429)이 보이면 --concurrency 를 낮추거나
 *    NAVER_DELAY_MS(자식 요청 간 딜레이, 기본 600ms)를 올린다.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadEnv } from "./lib/env";

loadEnv();

// 우선순위 순서: 관심 경기 도시 먼저, 서울·인천은 규모가 크므로 뒤로.
// (동시성이 낮아도 작은 도시가 큰 도시 뒤에서 굶지 않게)
const DEFAULT_CITIES = [
  "부천시", "광명시", "안양시", "군포시", "의왕시", "고양시",
  "인천광역시", "서울특별시",
];

function parseArgs() {
  const args = process.argv.slice(2);
  const get = (f: string) => {
    const i = args.indexOf(f);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const cityArg = get("--city");
  return {
    cities: cityArg
      ? cityArg.split(",").map((s) => s.trim()).filter(Boolean)
      : DEFAULT_CITIES,
    concurrency: Math.max(1, Number(get("--concurrency") || process.env.NAVER_PARALLEL || 2)),
    resume: !args.includes("--no-resume"),
  };
}

const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const SCRIPT = path.join("scripts", "collect-naver.ts");

interface CityResult {
  city: string;
  code: number;
  summary: string;
}

function runCity(city: string, resume: boolean): Promise<CityResult> {
  return new Promise((resolve) => {
    const childArgs = [SCRIPT, "--city", city, "--skip-finalize"];
    if (resume) childArgs.push("--resume");
    const logPath = path.join("data", `collect-${city}.log`);
    const log = fs.createWriteStream(logPath, { flags: "a" });
    log.write(`\n===== ${new Date().toISOString()} ${city} 수집 시작 =====\n`);

    const child = spawn(TSX, childArgs, { cwd: process.cwd(), env: process.env });
    let summary = "";
    let buf = "";
    child.stdout.on("data", (chunk: Buffer) => {
      log.write(chunk);
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (/^완료:/.test(line)) summary = line.trim(); // "완료: 단지 X, 활성 매물 Y"
      }
    });
    child.stderr.on("data", (c: Buffer) => log.write(c));
    child.on("close", (code) => {
      log.write(`===== ${new Date().toISOString()} ${city} 종료 (code ${code}) =====\n`);
      log.end();
      resolve({ city, code: code ?? -1, summary });
    });
  });
}

/** 동시성 상한 풀: items를 최대 limit개씩 동시에 worker에 흘린다. */
async function pool(
  items: string[],
  limit: number,
  worker: (it: string, idx: number) => Promise<CityResult>
): Promise<CityResult[]> {
  const results: CityResult[] = [];
  let idx = 0;
  const runNext = async (): Promise<void> => {
    const i = idx++;
    if (i >= items.length) return;
    const label = items[i];
    console.log(`▶ [${i + 1}/${items.length}] ${label} 수집 시작 (동시 ${limit})`);
    const r = await worker(label, i);
    results[i] = r;
    const tag = r.code === 0 ? "✅" : "❌";
    console.log(`${tag} ${label} — ${r.summary || "(요약 없음)"}${r.code === 0 ? "" : ` [code ${r.code}]`}`);
    await runNext();
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => runNext())
  );
  return results;
}

/** 전체 수집 후 통계·하드삭제를 1회만 실행 */
function finalize(): Promise<void> {
  console.log("▶ 마무리(호가 통계 재계산 + 30일+ 하드삭제) 실행…");
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, [SCRIPT, "--finalize-only"], {
      cwd: process.cwd(),
      env: process.env,
      stdio: "inherit",
    });
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`finalize 비정상 종료 (code ${code})`))
    );
  });
}

async function main() {
  const opts = parseArgs();
  console.log(
    `병렬 수집 시작: 도시 ${opts.cities.length}개 · 동시 ${opts.concurrency} · resume=${opts.resume}`
  );
  console.log(`순서: ${opts.cities.join(" → ")}`);
  const started = Date.now();

  const results = await pool(opts.cities, opts.concurrency, (c) => runCity(c, opts.resume));

  const failed = results.filter((r) => r.code !== 0);
  console.log(
    `\n수집 단계 완료: 성공 ${results.length - failed.length}/${results.length}` +
      (failed.length ? ` · 실패: ${failed.map((f) => f.city).join(", ")}` : "")
  );

  await finalize();
  console.log(`전체 소요: ${Math.round((Date.now() - started) / 1000)}s`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
