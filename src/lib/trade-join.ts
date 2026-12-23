/**
 * complex_trade_map(m) ↔ trades(t) 조인 조건.
 * 매핑에 면적 조건(area_min 이상, area_max 미만)이 있으면 그 범위의 거래만 잇는다.
 */
export function tradeMapJoin(m = "m", t = "t"): string {
  return `${t}.sgg_code = ${m}.sgg_code AND ${t}.umd_name = ${m}.umd_name AND ${t}.apt_name = ${m}.apt_name
    AND (${m}.area_min IS NULL OR ${t}.area_exclusive >= ${m}.area_min)
    AND (${m}.area_max IS NULL OR ${t}.area_exclusive < ${m}.area_max)`;
}
