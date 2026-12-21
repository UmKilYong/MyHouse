/**
 * 국토부 실거래 CSV(rt.molit.go.kr) 해석과 "요청한 시군구·연도의 행인지" 판정.
 * 국토부 서버가 요청과 다른 조회 결과를 함께 돌려줄 때가 있어, 행마다 확인한 뒤 저장한다.
 */

export const SIDO_BY_PREFIX: Record<string, { code: string; name: string }> = {
  "11": { code: "11000", name: "서울특별시" },
  "28": { code: "28000", name: "인천광역시" },
  "41": { code: "41000", name: "경기도" },
};

export interface TradeRow {
  /** CSV "시군구" 열 원문 — 예: "경기도 광명시 철산동" */
  sggText: string;
  umdName: string;
  aptName: string;
  areaExclusive: number;
  dealDate: string;
  price: number;
  floor: number | null;
  canceled: boolean;
}

/** CSV 한 줄 → 따옴표 필드 배열 ("92,000" 내부 콤마 처리) */
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/"([^"]*)"/g)) out.push(m[1]);
  return out;
}

export function parseCsv(text: string): TradeRow[] {
  const lines = text.split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => l.startsWith('"NO"'));
  if (headerIdx < 0) return [];
  const header = parseCsvLine(lines[headerIdx]);
  const col = (name: string) => header.findIndex((h) => h.includes(name));
  const iSgg = col("시군구");
  const iApt = col("단지명");
  const iArea = col("전용면적");
  const iYm = col("계약년월");
  const iDay = col("계약일");
  const iPrice = col("거래금액");
  const iFloor = col("층");
  const iCancel = col("해제사유발생일");

  const rows: TradeRow[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const f = parseCsvLine(lines[i]);
    if (f.length < header.length) continue;
    const ym = f[iYm];
    const day = f[iDay].padStart(2, "0");
    const price = Number(f[iPrice].replace(/,/g, ""));
    const area = Number(f[iArea]);
    if (!ym || !Number.isFinite(price) || !Number.isFinite(area)) continue;
    const sggText = f[iSgg].trim();
    // "경기도 광명시 철산동" → "철산동"
    const umdName = sggText.split(/\s+/).pop() ?? "";
    const floorNum = Number(f[iFloor]);
    rows.push({
      sggText,
      umdName,
      aptName: f[iApt].trim(),
      areaExclusive: area,
      dealDate: `${ym.slice(0, 4)}-${ym.slice(4, 6)}-${day}`,
      price,
      floor: Number.isFinite(floorNum) ? floorNum : null,
      canceled: f[iCancel] !== "-" && f[iCancel] !== "",
    });
  }
  return rows;
}

/** 시군구 코드와 regions.division → CSV "시군구" 열의 앞부분. 예: ("41210", "광명시") → "경기도 광명시" */
export function sggLabel(sggCode: string, division: string): string {
  const sido = SIDO_BY_PREFIX[sggCode.slice(0, 2)];
  if (!sido) throw new Error(`지원하지 않는 시도 코드: ${sggCode}`);
  return `${sido.name} ${division.trim()}`;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

/** CSV "시군구" 열이 요청한 시군구(label) 아래의 동인지 — 낱말 단위로 앞부분을 비교한다. */
export function belongsToSgg(sggText: string, label: string): boolean {
  const want = words(label);
  const got = words(sggText);
  // 시군구 이름 뒤에 동(또는 읍·면과 리) 이름이 하나 이상 있어야 한다
  if (want.length === 0 || got.length <= want.length) return false;
  return want.every((w, i) => got[i] === w);
}

/** 요청한 시군구·연도의 행(kept)과 그 밖의 행(foreign)으로 나눈다. */
export function splitForeign(
  rows: TradeRow[],
  label: string,
  year: number
): { kept: TradeRow[]; foreign: TradeRow[] } {
  const kept: TradeRow[] = [];
  const foreign: TradeRow[] = [];
  const yearPrefix = `${year}-`;
  for (const r of rows) {
    const ok = belongsToSgg(r.sggText, label) && r.dealDate.startsWith(yearPrefix);
    (ok ? kept : foreign).push(r);
  }
  return { kept, foreign };
}
