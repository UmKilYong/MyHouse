/**
 * 국토부 실거래 CSV 해석과 "요청한 시군구·연도의 행인지" 판정 테스트.
 * fixture 는 rt.molit.go.kr 실제 응답(41210 광명시, 2026년) 앞부분 사본이다.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { belongsToSgg, parseCsv, sggLabel, splitForeign, type TradeRow } from "./trades-csv";

const fixture = fs.readFileSync(
  path.join(__dirname, "__fixtures__", "trades", "gwangmyeong-2026.csv"),
  "utf8"
);

function row(sggText: string, dealDate: string): TradeRow {
  return {
    sggText,
    umdName: sggText.split(" ").pop() ?? "",
    aptName: "시험단지",
    areaExclusive: 59.9,
    dealDate,
    price: 50000,
    floor: 5,
    canceled: false,
  };
}

test("parseCsv: 머리말을 건너뛰고 행마다 시군구 원문·동·단지·면적·계약일·금액·층을 읽는다", () => {
  const rows = parseCsv(fixture);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], {
    sggText: "경기도 광명시 광명동",
    umdName: "광명동",
    aptName: "중앙하이츠2",
    areaExclusive: 84.79,
    dealDate: "2026-12-16",
    price: 55000,
    floor: 7,
    canceled: false,
  });
  assert.deepEqual(
    rows.map((r) => [r.umdName, r.aptName, r.price]),
    [
      ["광명동", "중앙하이츠2", 55000],
      ["소하동", "개운저층", 25500],
      ["철산동", "주공13", 205000],
    ]
  );
});

test("parseCsv: 머리줄이 없거나 빈 본문이면 빈 목록", () => {
  assert.deepEqual(parseCsv(""), []);
  assert.deepEqual(parseCsv('{"error":"일일 다운로드 횟수는 최대 100건 입니다."}'), []);
});

test("sggLabel: 시도 이름과 구 이름을 붙인다", () => {
  assert.equal(sggLabel("41210", "광명시"), "경기도 광명시");
  assert.equal(sggLabel("41173", "안양시 동안구"), "경기도 안양시 동안구");
  assert.equal(sggLabel("11140", "중구"), "서울특별시 중구");
  assert.equal(sggLabel("28290", "검단구"), "인천광역시 검단구");
});

test("sggLabel: 지원하지 않는 시도 코드는 오류", () => {
  assert.throws(() => sggLabel("26110", "중구"), /지원하지 않는 시도 코드: 26110/);
});

test("belongsToSgg: 요청한 시군구 아래의 동이면 참", () => {
  assert.equal(belongsToSgg("경기도 광명시 철산동", "경기도 광명시"), true);
  assert.equal(belongsToSgg("경기도 안양시 동안구 관양동", "경기도 안양시 동안구"), true);
  // 읍·면 아래 리 (낱말 4개)
  assert.equal(belongsToSgg("인천광역시 강화군 강화읍 갑곳리", "인천광역시 강화군"), true);
  // 공백이 여러 칸이어도 같다
  assert.equal(belongsToSgg("  경기도  광명시   철산동 ", "경기도 광명시"), true);
});

test("belongsToSgg: 다른 시군구의 행이면 거짓", () => {
  assert.equal(belongsToSgg("경기도 수원시 영통구 영통동", "경기도 안양시 동안구"), false);
  assert.equal(belongsToSgg("경기도 남양주시 다산동", "경기도 광명시"), false);
  // 같은 시의 다른 구
  assert.equal(belongsToSgg("경기도 안양시 만안구 안양동", "경기도 안양시 동안구"), false);
  assert.equal(belongsToSgg("경기도 고양시 일산동구 장항동", "경기도 고양시 일산서구"), false);
});

test("belongsToSgg: 이름이 비슷한 시군구는 낱말 단위로 구분한다", () => {
  // 글자 앞부분만 같다: 중구 ↔ 중랑구, 광명시 ↔ 광주시
  assert.equal(belongsToSgg("서울특별시 중랑구 면목동", "서울특별시 중구"), false);
  assert.equal(belongsToSgg("경기도 광주시 오포읍", "경기도 광명시"), false);
  // 구 이름은 같고 시도가 다르다
  assert.equal(belongsToSgg("인천광역시 중구 신흥동", "서울특별시 중구"), false);
  // 뒷부분만 같다: 양주시 ↔ 남양주시
  assert.equal(belongsToSgg("경기도 남양주시 다산동", "경기도 양주시"), false);
});

test("belongsToSgg: 빈 값·동 이름이 없는 값은 거짓", () => {
  assert.equal(belongsToSgg("", "경기도 광명시"), false);
  assert.equal(belongsToSgg("   ", "경기도 광명시"), false);
  assert.equal(belongsToSgg("경기도 광명시", "경기도 광명시"), false);
  assert.equal(belongsToSgg("경기도 광명시 철산동", ""), false);
});

test("splitForeign: 다른 시군구 행과 다른 연도 행을 가른다", () => {
  const a = row("경기도 광명시 철산동", "2026-08-03");
  const b = row("경기도 수원시 영통구 영통동", "2026-08-03");
  const c = row("경기도 광명시 하안동", "2025-09-10");
  const d = row("경기도 광명시 광명동", "2026-01-15");
  const { kept, foreign } = splitForeign([a, b, c, d], "경기도 광명시", 2026);
  assert.deepEqual(kept, [a, d]);
  assert.deepEqual(foreign, [b, c]);
});

test("splitForeign: 연도 경계 — 요청 연도의 첫날·마지막 날은 남기고 그 앞뒤 날은 버린다", () => {
  const before = row("경기도 광명시 철산동", "2025-12-31");
  const first = row("경기도 광명시 철산동", "2026-01-01");
  const last = row("경기도 광명시 철산동", "2026-12-31");
  const after = row("경기도 광명시 철산동", "2027-01-01");
  const { kept, foreign } = splitForeign([before, first, last, after], "경기도 광명시", 2026);
  assert.deepEqual(kept, [first, last]);
  assert.deepEqual(foreign, [before, after]);
});

test("splitForeign: 빈 목록이면 둘 다 빈 목록", () => {
  assert.deepEqual(splitForeign([], "경기도 광명시", 2026), { kept: [], foreign: [] });
});
