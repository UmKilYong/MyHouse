/**
 * 네이버 단지 ↔ 국토부 실거래 단지명 매칭 (순수 함수 — DB·네트워크 없음).
 * 규칙 설명은 docs/trade-map.md.
 */

/** 단지 프로필 — 매물 이력에서 얻는다 */
export interface ComplexProfile {
  complexNo: string;
  name: string;
  /** 시군구 코드 5자리 */
  sgg: string;
  /** 법정동 이름 */
  umd: string;
  /** 전용면적(정수 절사) → 매물 수. 매물 이력이 없으면 빈 객체 */
  areas: Record<number, number>;
  /** 매물 floor_info("5/15")의 최고층 중 가장 큰 값. 모르면 null */
  topFloor: number | null;
}

/** 실거래 단지명 프로필 — 해제되지 않은 거래에서 얻는다 */
export interface TradeNameProfile {
  sgg: string;
  umd: string;
  aptName: string;
  /** 전용면적(정수 절사) → 거래 수 */
  areas: Record<number, number>;
  /** 거래된 가장 높은 층. 모르면 null */
  maxFloor: number | null;
}

export interface TradeMapRow {
  complexNo: string;
  sgg: string;
  umd: string;
  aptName: string;
  /** 전용면적 하한(이상). 조건이 없으면 null */
  areaMin: number | null;
  /** 전용면적 상한(미만). 조건이 없으면 null */
  areaMax: number | null;
}

/** 이름·면적으로 풀 수 없는 단지의 수동 지정 (개명, 한 거래명에 두 단지가 섞인 곳) */
export interface TradeMapOverride {
  complexNo: string;
  /** 네이버 단지명 — 읽는 사람을 위한 표기 */
  name: string;
  umd: string;
  trades: { aptName: string; areaMin?: number; areaMax?: number }[];
  /** 근거 */
  note: string;
}

/** 이름이 얼마나 강하게 맞는지: 0 = 후보 아님 … 4 = 같은 이름 */
export type NameTier = 0 | 1 | 2 | 3 | 4;

// ── 기준값 ───────────────────────────────────────────────────────────────

/** 매물 면적과 거래 면적(둘 다 정수 절사)을 같은 면적으로 보는 차이 */
export const AREA_TOLERANCE = 1;
/** "면적이 전혀 안 겹친다"고 판단하는 데 필요한 최소 매물 수·거래 수 */
const MIN_ARTICLES_FOR_VETO = 3;
const MIN_TRADES_FOR_VETO = 5;
/** 등급이 낮은 거래명을 덧붙일 때, 한쪽에만 동 이름이 붙은 이름을 이을 때 필요한 면적 일치 비율 */
const COMPLEMENT_FIT = 0.8;
/** 다른 단지가 이만큼 더 잘 맞으면 양보한다 */
const YIELD_MARGIN = 0.1;

// ── 이름 정규화 ──────────────────────────────────────────────────────────

/** 네이버 단지명 괄호 안의 유형 꼬리표 — 이름이 아니다 */
const TAGS = new Set(["도시형", "주상복합", "민간임대", "실버주택", "주거복합", "임대"]);

/** 로마자 읽기 — "SK" ↔ "에스케이", "LH" ↔ "엘에이치", "e편한세상" ↔ "이편한세상" */
const LATIN: Record<string, string> = {
  a: "에이", b: "비", c: "씨", d: "디", e: "이", f: "에프", g: "지", h: "에이치", i: "아이",
  j: "제이", k: "케이", l: "엘", m: "엠", n: "엔", o: "오", p: "피", q: "큐", r: "알",
  s: "에스", t: "티", u: "유", v: "브이", w: "더블유", x: "엑스", y: "와이", z: "제트",
};

/**
 * 표기 차이를 없앤다: 공백·구두점, "아파트"·"마을", "제1" ↔ "1", "1단지"·"1차" ↔ "1", 로마자 읽기.
 * 숫자와 숫자 사이의 구분("1,2차"·"4-2"·"4단지1차")은 쉼표로 남긴다 — "12"·"42"·"41" 로 붙으면 다른 이름이 된다.
 */
function clean(s: string, keepVillage = false): string {
  const out = s
    .toLowerCase()
    .replace(/(\d)(?:단지|차)(?=\d)/g, "$1,")
    .replace(/(\d)[,\-·.](?=\d)/g, "$1,")
    .replace(/(?<!\d),|,(?!\d)/g, "")
    .replace(/[\s\-·.'()]/g, "")
    .replace(/아파트/g, "")
    .replace(/제(\d)/g, "$1")
    .replace(/(\d)(단지|차)/g, "$1")
    .replace(/[a-z]/g, (ch) => LATIN[ch]);
  return keepVillage ? out : out.replace(/마을/g, "");
}

/** 지번 꼴 괄호 조각이면 정규화한 지번("813-0" → "813"), 아니면 null. 한두 자리 숫자는 차수로 본다. */
function lotOf(piece: string): string | null {
  if (/^\d+-\d+$/.test(piece) || /^\d{3,}$/.test(piece)) return piece.replace(/-0$/, "");
  return null;
}

interface NameForm {
  /** 괄호 밖 이름 */
  base: string;
  /** 괄호 밖 이름 — "마을"을 떼지 않은 것 (포함 비교의 글자 수 기준) */
  baseKeep: string;
  /** 괄호 밖 + 괄호 안 이름 조각 */
  full: string;
}

interface NameParts {
  /** 첫째가 이름 그대로. 차수를 나열한 이름("한양2,3,4차")은 차수마다 하나씩 더 있다 */
  forms: NameForm[];
  /** 괄호 안 이름 조각 (건설사·차수 등) */
  tokens: string[];
  /** 괄호 안 지번 */
  lots: string[];
}

const partsCache = new Map<string, NameParts>();

function parseName(raw: string): NameParts {
  const hit = partsCache.get(raw);
  if (hit) return hit;
  const name = raw.replace(/\s/g, "");
  const tokens: string[] = [];
  const lots: string[] = [];
  for (const m of name.matchAll(/\(([^()]*)\)?/g)) {
    for (const piece of m[1].split(",")) {
      if (!piece || TAGS.has(piece)) continue;
      const lot = lotOf(piece);
      if (lot) lots.push(lot);
      else tokens.push(piece);
    }
  }
  const outside = name.replace(/\([^()]*\)?/g, "");
  const form = (o: string): NameForm => ({
    base: clean(o),
    baseKeep: clean(o, true),
    full: clean(o + tokens.join("")),
  });
  const forms = [form(outside)];
  const list = outside.match(/\d+(?:,\d+)+/);
  if (list) for (const n of list[0].split(",")) forms.push(form(outside.replace(list[0], n)));
  const parts: NameParts = { forms, tokens: tokens.map((t) => clean(t)).filter(Boolean), lots };
  partsCache.set(raw, parts);
  return parts;
}

const isDigit = (ch: string | undefined) => ch !== undefined && ch >= "0" && ch <= "9";

/** long 안에 short 가 들어 있는가 — 숫자가 이어지는 자리에서 잘린 것("11" 안의 "1")은 치지 않는다 */
function includesAtBoundary(long: string, short: string): boolean {
  for (let i = long.indexOf(short); i >= 0; i = long.indexOf(short, i + 1)) {
    const cutHead = isDigit(short[0]) && isDigit(long[i - 1]);
    const cutTail = isDigit(short[short.length - 1]) && isDigit(long[i + short.length]);
    if (!cutHead && !cutTail) return true;
  }
  return false;
}

/** 3글자 이상인 두 이름의 한쪽이 다른 쪽을 포함하는가 */
function eitherIncludes(a: string, b: string): boolean {
  if (a.length < 3 || b.length < 3) return false;
  return a.length >= b.length ? includesAtBoundary(a, b) : includesAtBoundary(b, a);
}

function tierOfForm(c: NameForm, cParts: NameParts, t: NameForm, tParts: NameParts): NameTier {
  // 지번이 한쪽에만 있으면 같은 이름의 다른 건물일 수 있다 — 괄호 밖 이름만 같은 것으로 본다
  if (c.full && c.full === t.full) return (cParts.lots.length > 0) === (tParts.lots.length > 0) ? 4 : 2;
  // 한쪽 괄호 안 이름이 다른 쪽 이름 전체와 같다: "건영3차" ↔ "LIG대학마을(건영아파트3차)"
  if (c.full.length >= 3 && tParts.tokens.includes(c.full)) return 3;
  if (t.full.length >= 3 && cParts.tokens.includes(t.full)) return 3;
  // 마을(건설사) 꼴: 괄호 밖 이름으로 시작하고, 괄호 안 이름이 나머지에 들어 있다
  if (tParts.tokens.length > 0 && t.base && c.full.startsWith(t.base)) {
    const rest = c.full.slice(t.base.length);
    const restNumbers: string[] = rest.match(/\d+/g) ?? [];
    const named = tParts.tokens.some((tok) => {
      const word = tok.replace(/\d+$/, ""); // "우성1" → "우성"
      const number = tok.slice(word.length); // "태영9" → "9"
      if (word.length < 2 || !rest.includes(word)) return false;
      // 단지명에도 숫자가 있으면 같은 숫자여야 한다: "신원당9단지태영" ↔ "신원당(태영9)", "(태영2)" 는 아님
      return number === "" || restNumbers.length === 0 || restNumbers.includes(number);
    });
    if (named) return 3;
  }
  if (c.base && c.base === t.base) return 2;
  // "마을"을 뗀 이름끼리, 또는 떼지 않은 이름끼리 ("승기마을" ⊂ "승기마을,연수1차시영")
  if (eitherIncludes(c.base, t.base) || eitherIncludes(c.baseKeep, t.baseKeep)) return 1;
  return 0;
}

// ── 동 이름 접두·어순 ────────────────────────────────────────────────────

/** 번호(차수·단지)를 뺀 이름과 번호 목록: "마전3풍림아이원" → ["마전풍림아이원", "3"] */
function splitNumbers(s: string): [string, string] {
  const numbers = s.match(/\d+(?:,\d+)*/g) ?? [];
  return [s.replace(/\d+(?:,\d+)*/g, ""), numbers.sort().join("|")];
}

/** 두 글자 이상인 두 덩어리의 앞뒤만 바뀌었는가: "송도아이파크" ↔ "아이파크송도" */
function isSwap(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < 4) return false;
  for (let k = 2; k <= a.length - 2; k++) if (a.slice(k) + a.slice(0, k) === b) return true;
  return false;
}

/** 번호의 자리나 두 낱말의 앞뒤만 다른 같은 이름인가 */
function sameReordered(a: string, b: string): boolean {
  if (a === b) return false;
  const [restA, numbersA] = splitNumbers(a);
  const [restB, numbersB] = splitNumbers(b);
  if (numbersA !== numbersB || restA.length < 2) return false;
  return restA === restB || isSwap(restA, restB);
}

/**
 * 이름 앞에 붙은 법정동 이름을 뗀 꼴들. "신림동부"(신림동) → ["동부"], "신림동쌍용" → ["쌍용", "동쌍용"].
 * 어간이 한 글자인 동("창동"·"중동")은 "동"까지 붙은 꼴만 떼고, 떼고 한 글자만 남으면 떼지 않는다.
 */
function withoutDong(s: string, umd: string): string[] {
  const dong = clean(umd.replace(/\d+가$/, ""));
  const stem = dong.endsWith("동") ? dong.slice(0, -1) : dong;
  const prefixes = stem.length >= 2 && stem !== dong ? [dong, stem] : [dong];
  const out: string[] = [];
  for (const p of prefixes) if (p && s.startsWith(p) && s.length - p.length >= 2) out.push(s.slice(p.length));
  return out;
}

/**
 * 표기는 다르지만 같은 이름으로 볼 수 있는 꼴.
 *  3 = 번호의 자리나 두 낱말의 앞뒤만 다르다, 또는 양쪽에 동 이름이 있고 "동" 글자만 다르다
 *  1 = 한쪽에만 동 이름이 앞에 붙었다 — 이름이 일부만 맞는 것(포함)과 같은 급으로 본다
 */
function looseTier(c: string, t: string, umd: string | undefined): NameTier {
  if (!c || !t) return 0;
  if (sameReordered(c, t)) return 3;
  if (!umd) return 0;
  const cs = withoutDong(c, umd);
  const ts = withoutDong(t, umd);
  const same = (a: string, b: string) => a === b || sameReordered(a, b);
  if (cs.some((x) => ts.some((y) => same(x, y)))) return 3;
  if (cs.some((x) => same(x, t)) || ts.some((x) => same(c, x))) return 1;
  return 0;
}

/**
 * 단지명과 거래명이 이름으로 얼마나 맞는지.
 *  4 = 표기 차이만 있는 같은 이름 ("미리내동성" ↔ "미리내마을(동성)")
 *  3 = 거래명 괄호 안 이름이 단지명에 들어 있다 ("그린타운금호한양" ↔ "그린타운(금호)"),
 *      또는 번호의 자리·두 낱말의 앞뒤만 다르다 ("마전풍림아이원3차" ↔ "마전3차풍림아이원")
 *  2 = 괄호 밖 이름만 같다 ("대동(477-1)" ↔ "대동")
 *  1 = 괄호 밖 이름의 한쪽이 다른 쪽을 포함한다 (3글자 이상),
 *      또는 한쪽에만 동 이름이 앞에 붙었다 ("정릉대우" ↔ "대우")
 * umd(법정동 이름)를 주면 동 이름 접두를 본다: 양쪽에 있고 "동" 글자만 다르면 3
 * ("신림쌍용" ↔ "신림동쌍용아파트").
 *  0 = 후보가 아니다 (지번이 서로 다른 경우 포함)
 */
export function nameTier(complexName: string, tradeName: string, umd?: string): NameTier {
  const c = parseName(complexName);
  const t = parseName(tradeName);
  if (c.lots.length > 0 && t.lots.length > 0 && !c.lots.some((l) => t.lots.includes(l))) return 0;
  let best: NameTier = 0;
  for (const form of c.forms) {
    let tier = tierOfForm(form, c, t.forms[0], t);
    if (tier < 3) tier = Math.max(tier, looseTier(form.full, t.forms[0].full, umd)) as NameTier;
    if (tier > best) best = tier;
  }
  return best;
}

// ── 면적 대조 ────────────────────────────────────────────────────────────

const areaKeys = (areas: Record<number, number>) => Object.keys(areas).map(Number);
const total = (areas: Record<number, number>) => Object.values(areas).reduce((a, b) => a + b, 0);
const near = (a: number, list: number[]) => list.some((x) => Math.abs(a - x) <= AREA_TOLERANCE);

/** 거래 중 단지 매물 면적에 드는 비율. 매물 이력이나 거래가 없으면 null */
function areaFit(c: ComplexProfile, t: TradeNameProfile): number | null {
  const listed = areaKeys(c.areas);
  const n = total(t.areas);
  if (listed.length === 0 || n === 0) return null;
  let ok = 0;
  for (const [a, cnt] of Object.entries(t.areas)) if (near(Number(a), listed)) ok += cnt;
  return ok / n;
}

/** 자료가 충분한데 겹치는 면적이 하나도 없다 */
function areasDisjoint(c: ComplexProfile, t: TradeNameProfile): boolean {
  return (
    areaFit(c, t) === 0 && total(c.areas) >= MIN_ARTICLES_FOR_VETO && total(t.areas) >= MIN_TRADES_FOR_VETO
  );
}

// ── 매칭 ─────────────────────────────────────────────────────────────────

interface Edge {
  c: ComplexProfile;
  t: TradeNameProfile;
  tier: NameTier;
  fit: number | null;
}

/**
 * 포함으로만 맞은(등급 1) 거래명 가운데, 단지명에 함께 들어 있는 더 긴 거래명의 일부인 것.
 * "부천중동역푸르지오2차B단지" 에게 "푸르지오" 는 "중동역푸르지오2차" 보다 덜 구체적인 이름이다.
 */
function isGenericAmong(e: Edge, list: Edge[], best: number): boolean {
  if (best !== 1) return false;
  const complexBase = parseName(e.c.name).forms[0].base;
  const mine = parseName(e.t.aptName).forms[0].base;
  return list.some((o) => {
    if (o === e || o.tier !== 1) return false;
    const other = parseName(o.t.aptName).forms[0].base;
    return (
      other.length > mine.length &&
      includesAtBoundary(other, mine) &&
      includesAtBoundary(complexBase, other)
    );
  });
}

/** 한 동 안에서 단지와 거래명을 잇는다 */
function matchWithinDong(complexes: ComplexProfile[], tradeNames: TradeNameProfile[]): Edge[] {
  let edges: Edge[] = [];
  for (const c of complexes) {
    for (const t of tradeNames) {
      const tier = nameTier(c.name, t.aptName, c.umd);
      if (tier === 0) continue;
      const fit = areaFit(c, t);
      // 한쪽에만 동 이름이 붙어서 맞은 이름("정릉대우" ↔ "대우")은 근거가 약하다 — 면적·층이 맞을 때만 후보로 둔다
      if (tier === 1 && nameTier(c.name, t.aptName) === 0) {
        const floorOk = c.topFloor === null || t.maxFloor === null || t.maxFloor <= c.topFloor;
        if (fit === null || fit < COMPLEMENT_FIT || !floorOk) continue;
      }
      edges.push({ c, t, tier, fit });
    }
  }

  // 1. 면적이 전혀 안 겹치는 후보는 버린다.
  //    이름이 같고 그 단지의 유일한 후보면 남긴다 — 매물로 나온 면적형에 거래가 없었을 수 있다.
  const candidates = new Map<string, number>();
  for (const e of edges) candidates.set(e.c.complexNo, (candidates.get(e.c.complexNo) ?? 0) + 1);
  edges = edges.filter(
    (e) => !areasDisjoint(e.c, e.t) || (e.tier === 4 && candidates.get(e.c.complexNo) === 1)
  );

  // 2. 거래명마다 이름이 가장 강하게 맞는 단지만 남긴다.
  const bestForTrade = new Map<string, number>();
  for (const e of edges) bestForTrade.set(e.t.aptName, Math.max(bestForTrade.get(e.t.aptName) ?? 0, e.tier));
  edges = edges.filter((e) => e.tier === bestForTrade.get(e.t.aptName));

  // 3. 단지마다 가장 강하게 맞는 거래명을 남긴다.
  //    등급이 낮은 거래명은 앞선 거래명이 못 채운 매물 면적을 채울 때만 덧붙인다
  //    ("복사골건영" = "복사골(건영)" 78·84㎡ + "복사골아파트" 39·56㎡).
  const byComplex = new Map<string, Edge[]>();
  for (const e of edges) {
    if (!byComplex.has(e.c.complexNo)) byComplex.set(e.c.complexNo, []);
    byComplex.get(e.c.complexNo)!.push(e);
  }
  edges = [];
  for (const list of byComplex.values()) {
    const c = list[0].c;
    const best = Math.max(...list.map((e) => e.tier));
    const listed = areaKeys(c.areas);
    const covered = new Set<number>();
    const cover = (t: TradeNameProfile) => listed.filter((a) => !covered.has(a) && near(a, areaKeys(t.areas)));
    for (const e of list) {
      if (e.tier !== best || isGenericAmong(e, list, best)) continue;
      for (const a of cover(e.t)) covered.add(a);
      edges.push(e);
    }
    const lower = list
      .filter((e) => e.tier !== best)
      .sort((a, b) => b.tier - a.tier || a.t.aptName.localeCompare(b.t.aptName));
    for (const e of lower) {
      const adds = cover(e.t);
      const floorOk = c.topFloor === null || e.t.maxFloor === null || e.t.maxFloor <= c.topFloor;
      if (e.fit !== null && e.fit >= COMPLEMENT_FIT && adds.length > 0 && floorOk) {
        for (const a of adds) covered.add(a);
        edges.push(e);
      }
    }
  }

  // 4. 한 거래명을 여러 단지가 쥐고 있으면, 더 잘 맞는 단지가 있고
  //    자기에게 더 잘 맞는 다른 거래명이 있는 단지가 양보한다 ("뉴서울1차" ↔ "뉴서울2차").
  for (;;) {
    const claimants = new Map<string, Edge[]>();
    const owned = new Map<string, Edge[]>();
    for (const e of edges) {
      if (!claimants.has(e.t.aptName)) claimants.set(e.t.aptName, []);
      claimants.get(e.t.aptName)!.push(e);
      if (!owned.has(e.c.complexNo)) owned.set(e.c.complexNo, []);
      owned.get(e.c.complexNo)!.push(e);
    }
    const loser = edges.find((e) => {
      const fit = e.fit;
      if (fit === null) return false;
      const rivals = claimants.get(e.t.aptName)!.filter((r) => r !== e);
      const mine = owned.get(e.c.complexNo)!.filter((o) => o !== e);
      if (rivals.length === 0 || mine.length === 0) return false;
      if (!rivals.some((r) => r.fit !== null && r.fit >= fit + YIELD_MARGIN)) return false;
      return mine.some(
        (o) =>
          o.fit !== null &&
          o.fit > fit &&
          claimants.get(o.t.aptName)!.every((r) => r === o || (r.fit ?? 0) <= o.fit!)
      );
    });
    if (!loser) break;
    edges = edges.filter((e) => e !== loser);
  }
  return edges;
}

/**
 * 단지 ↔ 실거래 단지명 매칭 줄을 만든다.
 * 같은 시군구·동 안에서만 잇는다. overrides 에 있는 단지는 규칙 대신 지정한 거래명만 갖는다
 * (그 동에 실제로 있는 거래명만).
 */
export function buildTradeMap(
  complexes: ComplexProfile[],
  tradeNames: TradeNameProfile[],
  overrides: TradeMapOverride[] = []
): TradeMapRow[] {
  const dongKey = (x: { sgg: string; umd: string }) => `${x.sgg}|${x.umd}`;
  const tradesByDong = new Map<string, TradeNameProfile[]>();
  for (const t of tradeNames) {
    if (!tradesByDong.has(dongKey(t))) tradesByDong.set(dongKey(t), []);
    tradesByDong.get(dongKey(t))!.push(t);
  }
  const overrideByComplex = new Map(overrides.map((o) => [o.complexNo, o]));

  const rows: TradeMapRow[] = [];
  const autoByDong = new Map<string, ComplexProfile[]>();
  for (const c of complexes) {
    const override = overrideByComplex.get(c.complexNo);
    if (!override) {
      if (!autoByDong.has(dongKey(c))) autoByDong.set(dongKey(c), []);
      autoByDong.get(dongKey(c))!.push(c);
      continue;
    }
    const existing = new Set((tradesByDong.get(dongKey(c)) ?? []).map((t) => t.aptName));
    for (const t of override.trades) {
      if (!existing.has(t.aptName)) continue;
      rows.push({
        complexNo: c.complexNo,
        sgg: c.sgg,
        umd: c.umd,
        aptName: t.aptName,
        areaMin: t.areaMin ?? null,
        areaMax: t.areaMax ?? null,
      });
    }
  }
  for (const [key, list] of autoByDong) {
    const trades = tradesByDong.get(key);
    if (!trades) continue;
    for (const e of matchWithinDong(list, trades)) {
      rows.push({ complexNo: e.c.complexNo, sgg: e.c.sgg, umd: e.c.umd, aptName: e.t.aptName, areaMin: null, areaMax: null });
    }
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return rows.sort(
    (a, b) => cmp(a.sgg, b.sgg) || cmp(a.umd, b.umd) || cmp(a.complexNo, b.complexNo) || cmp(a.aptName, b.aptName)
  );
}
