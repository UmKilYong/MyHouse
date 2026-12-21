/**
 * trades 에 이미 들어간 "다른 지역 거래"를 찾아 지운다.
 *
 * 저장된 행에는 CSV "시군구" 원문이 없어 동 이름과 id(들어온 순서)로 판단한다.
 * - 낯선 동: 그 시군구의 regions 에도 없고, nativeBefore 이전 거래에도 없는 동 이름
 * - 낯선 동이 minForeignUmds 개 이상인 시군구만 정리 대상 (1~2개는 경계 단지로 보고 남긴다)
 * - 낀 행: 지울 행 두 개 사이(id 간격 maxGap 이내)에 들어온, 동 이름만 같은 다른 지역 행
 */
import type { Client } from "@libsql/client";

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
  void rows;
  void maxGap;
  return [];
}

export async function planForeignPurge(
  db: Client,
  options: Partial<PurgeOptions> = {}
): Promise<PurgePlan> {
  void db;
  void options;
  return { targets: [], kept: [] };
}

/** 계획의 행을 지우고, 지운 시군구·연도를 trade_fetch_log 에서 빼 다음 수집 때 다시 받게 한다. */
export async function applyForeignPurge(
  db: Client,
  plan: PurgePlan
): Promise<{ deleted: number; fetchLogReset: number }> {
  void db;
  void plan;
  return { deleted: 0, fetchLogReset: 0 };
}
