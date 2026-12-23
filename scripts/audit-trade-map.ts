/**
 * 단지↔실거래 매칭 점검 — 틀렸을 가능성이 있는 매핑을 뽑는다. DB 는 읽기만 한다.
 *
 * 사용법:
 *   npm run audit:trade-map                          # 최근 12개월 거래 기준, 위에서 50개
 *   npm run audit:trade-map -- --since 2025-01-01    # 거래 기간 시작일
 *   npm run audit:trade-map -- --limit 200           # 보여 줄 개수 (0 = 전부)
 *   npm run audit:trade-map -- --off-area-ratio 0.5  # "없는 면적" 비율 기준 (기본 0.3)
 *   npm run audit:trade-map -- --json out.json       # 전체 결과를 JSON 으로 저장
 *   npm run audit:trade-map -- --unmapped            # 매핑 없는 단지와, 면적·층이 맞는 미매핑 거래명 후보
 *
 * 뽑는 기준 (docs/trade-map.md "점검"):
 *   층 초과     — 단지 최고층(매물 기준)보다 높은 층의 거래가 2건 이상
 *   없는 면적   — 매물 이력에 없는 면적의 거래가 3건 이상이고 비율 기준 이상
 *   거래명 공유 — 여러 단지가 같은 거래명에 이어져 있음
 * --unmapped 의 후보 기준: 매물 5건·거래 10건 이상, 면적 구성 90% 이상 일치, 거래 최고층이 단지 최고층 이하이고 2층 이내
 */
import fs from "node:fs";
import { loadEnv } from "./lib/env";
import { getDb } from "../src/db/client";
import { auditTradeMap, suggestUnmapped, type AuditFinding } from "./lib/trade-map-audit";
import { loadAuditTrades, loadComplexProfiles, loadTradeMapRows, loadTradeNameProfiles } from "./lib/trade-map-db";

function argValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function line(f: AuditFinding): string {
  const off = Object.entries(f.offAreas)
    .map(([a, n]) => `${a}㎡×${n}`)
    .join(" ");
  return [
    `${f.complexNo} ${f.name} [${f.umd}]`,
    f.reasons.join("·"),
    `거래 ${f.trades}건`,
    `최고층 ${f.topFloor ?? "?"} 초과 ${f.floorOver}건`,
    `없는 면적 ${f.offArea}건${off ? ` (${off})` : ""}`,
    `매물 면적 ${f.listingAreas.join(",") || "없음"}`,
    `거래명 ${f.aptNames.join(" + ")}`,
    f.sharedWith.length > 0 ? `공유 단지 ${f.sharedWith.join(",")}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

async function main() {
  loadEnv();
  const args = process.argv.slice(2);
  const since =
    argValue(args, "--since") ?? new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error(`--since 는 YYYY-MM-DD 형식이어야 합니다: ${since}`);
  const limit = Number(argValue(args, "--limit") ?? 50);
  const ratio = Number(argValue(args, "--off-area-ratio") ?? 0.3);
  if (!Number.isFinite(limit) || limit < 0) throw new Error("--limit 는 0 이상의 숫자여야 합니다");
  if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 1) throw new Error("--off-area-ratio 는 0 초과 1 이하여야 합니다");

  const db = getDb();
  const jsonPath = argValue(args, "--json");

  if (args.includes("--unmapped")) {
    const [complexes, rows, tradeNames] = await Promise.all([
      loadComplexProfiles(db),
      loadTradeMapRows(db),
      loadTradeNameProfiles(db),
    ]);
    const suggestions = suggestUnmapped(complexes, rows, tradeNames);
    const mapped = new Set(rows.map((r) => r.complexNo));
    const unmapped = complexes.filter((c) => !mapped.has(c.complexNo) && Object.keys(c.areas).length > 0).length;
    console.log(
      `매물 이력이 있는데 매핑이 없는 단지 ${unmapped}개 — 그중 면적·층이 맞는 미매핑 거래명이 같은 동에 있는 단지 ${suggestions.length}개 ` +
        `(후보가 하나뿐인 단지 ${suggestions.filter((s) => s.candidates.length === 1).length}개)`
    );
    for (const s of limit === 0 ? suggestions : suggestions.slice(0, limit)) {
      const cands = s.candidates
        .map((c) => `${c.aptName} (${c.areas.join(",")}㎡ ${c.maxFloor}층 ${c.trades}건)`)
        .join(" / ");
      console.log(`${s.complexNo} ${s.name} [${s.umd}] 매물 ${s.articles}건 ${s.listingAreas.join(",")}㎡ ${s.topFloor}층 → ${cands}`);
    }
    if (limit > 0 && suggestions.length > limit) console.log(`… ${suggestions.length - limit}개 더 있음 (--limit 0 으로 전부 보기)`);
    if (jsonPath) {
      fs.writeFileSync(jsonPath, JSON.stringify({ suggestions }, null, 2));
      console.log(`전체 결과 저장: ${jsonPath}`);
    }
    return;
  }

  const [complexes, rows, trades] = await Promise.all([
    loadComplexProfiles(db),
    loadTradeMapRows(db),
    loadAuditTrades(db, since),
  ]);
  const findings = auditTradeMap(complexes, rows, trades, { offAreaRatio: ratio });

  const count = (reason: string) => findings.filter((f) => f.reasons.includes(reason as never)).length;
  console.log(
    `단지 ${complexes.length}개, 매칭 줄 ${rows.length}개, ${since} 이후 거래 기준 — 의심 ${findings.length}개 ` +
      `(층 초과 ${count("층 초과")}, 없는 면적 ${count("없는 면적")}, 거래명 공유 ${count("거래명 공유")})`
  );
  for (const f of limit === 0 ? findings : findings.slice(0, limit)) console.log(line(f));
  if (limit > 0 && findings.length > limit) console.log(`… ${findings.length - limit}개 더 있음 (--limit 0 으로 전부 보기)`);

  if (jsonPath) {
    fs.writeFileSync(jsonPath, JSON.stringify({ since, offAreaRatio: ratio, findings }, null, 2));
    console.log(`전체 결과 저장: ${jsonPath}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
