# 네이버 부동산 fin API 메모 (수집기용)

네이버 매물 수집기(`scripts/collect-naver.ts`)는 새 사이트 `fin.land.naver.com`의 비공식 API를 쓴다.
클라이언트는 `scripts/lib/naver-fin-client.ts`, 테스트는 `npm test`.
구 사이트(`new.land.naver.com`)용 클라이언트 `scripts/lib/naver-client.ts`는 가격 문자열 해석(`parsePriceToManwon`)과 타입 정의 때문에 남겨 두었다.

기준일 2026-12-07. 아래 형식은 그날 사이트 스크립트와 실제 응답으로 확인한 것이다. 공식 문서가 없으므로 예고 없이 바뀔 수 있다.

## 공통

- 주소: `https://fin.land.naver.com/front-api/v1`
- 토큰·쿠키 없이 응답한다. 보내는 헤더: `user-agent`(Chrome), `accept`, `accept-language`, `referer: https://fin.land.naver.com/map`, POST일 때 `content-type: application/json` · `origin`.
- 성공 응답: `{ "isSuccess": true, "result": ... }`. 요청 형식이 틀리면 HTTP 400 + `{"detailCode":"FST_ERR_VALIDATION"}`.
- 요청 간격: `NAVER_DELAY_MS`(기본 600ms) + 최대 50% 무작위. 실패 시 최대 5회 재시도 — HTTP 429는 30초×시도, `isSuccess:false`는 15초×시도, 그 밖의 HTTP 오류는 3초×시도, 네트워크 오류는 2초×시도.

## 쓰는 API 4개

| 용도 | 요청 | 클라이언트 함수 |
|---|---|---|
| 하위 지역 목록 | `GET /legalDivision/subInfoList?legalDivisionLevelType=GUN\|EUP&legalDivisionNumber=<상위 번호>` | `fetchFinChildRegions` |
| 동별 단지 목록 | `GET /complex/region?eupLegalDivisionNumber=<동 번호>&size=100&sortType=HOUSEHOLD&page=<0부터>` | `fetchFinComplexes` |
| 단지 상세 | `GET /complex?complexNumber=<단지 번호>` | `fetchFinComplexDetail` |
| 단지 매물 목록 | `POST /complex/article/list` | `fetchFinArticlesPage` |

### 하위 지역 목록

- `legalDivisionLevelType`은 돌려받을 단계다. 시도 번호(뒤 8자리 0)를 넣을 때는 `GUN`, 시군구 번호를 넣을 때는 `EUP`.
- `EUP`로 물어도 군 지역(강화군·옹진군)은 리(`legalDivisionLevelType: "LI"`)가 섞여 온다. 클라이언트가 물은 단계만 남긴다.
- 좌표는 `coordinates.xCoordinate`(경도) · `yCoordinate`(위도).

### 동별 단지 목록

- `result.list[].complexInfo`: `complexNumber`(숫자) · `name` · `type` · `totalHouseholdNumber` · `useApprovalDate`. 매물 수는 `articleCountInfo.dealCount`.
- `type`: `A01` 아파트, `A02` 오피스텔, `A04` 재건축. 수집기는 `A01`만 쓴다(구 API의 `realEstateType=APT`와 같은 집합).
- `result.hasNextPage`가 참이면 `page`를 1씩 올린다. `sortType`: `HOUSEHOLD` · `DICTIONARY` · `MOVE_IN_YEAR_MONTH` · `ARTICLE_COUNT`.
- 좌표·동 수는 없다. 수집기는 DB에 없는 단지만 단지 상세를 한 번 불러 채우고, 이미 있는 단지의 좌표·동 수는 그대로 둔다.

### 단지 상세

- `result.coordinates`(x=경도, y=위도) · `dongCount`(동 수) · `totalHouseholdNumber` · `useApprovalDate` · `address`.

### 단지 매물 목록

요청 본문:

```json
{
  "complexNumber": "8584",
  "tradeTypes": ["A1"],
  "userChannelType": "PC",
  "size": 30,
  "articleSortType": "PRICE_ASC",
  "lastInfo": []
}
```

- `size`는 30이 최댓값이다.
- 응답 `result`: `list` · `hasNextPage` · `lastInfo` · `seed` · `totalCount`. 다음 쪽은 응답의 `lastInfo`와 `seed`를 그대로 본문에 넣어 다시 부른다.
- `articleSortType`: `PRICE_ASC` · `PRICE_DESC` · `DATE_DESC` · `SPACE_ASC` · `SPACE_DESC` · `RANKING_DESC`.
- 목록은 같은 집을 여러 중개사가 올린 매물을 한 줄로 묶어서 준다. `representativeArticleInfo`가 대표 매물, `duplicatedArticleInfo.articleInfoList`가 묶인 매물 전체다(묶음이 없으면 `duplicatedArticleInfo` 자체가 없다).
- `PRICE_ASC`는 일반 매물을 가격 오름차순으로 준 뒤, 한국공인중개사협회 매물(`verificationInfo.isAssociationArticle: true`)을 다시 가격 오름차순으로 붙인다. 구 API의 `order=prc`도 같은 순서였다.
  - 수집기는 가격 상한(`MAX_PRICE_MANWON`, 기본 10억)에 닿으면 그 단지 수집을 멈춘다. 그래서 일반 매물이 상한에 닿은 단지에서는 상한 아래 협회 매물이 빠질 수 있다(구 API 때와 같은 동작).

## 구 API 필드와의 대응 (매물)

DB 값이 이어지도록 `mapFinArticle`이 구 형식으로 바꾼다. 2026-12-07에 단지 3곳(8584·2015·8386) 126건을 구·신 API로 받아 전부 일치함을 확인했다.

| DB 컬럼 | 구 API | fin API (`representativeArticleInfo` 아래) | 변환 |
|---|---|---|---|
| `article_no` | `articleNo` | `articleNumber` | 그대로 |
| `price` | `dealOrWarrantPrc` ("4억 5,000") | `priceInfo.dealPrice` (원) | 만원으로 반올림 후 구 표기로 |
| `area_supply` | `area1` | `spaceInfo.supplySpace` | 소수점 버림 (79.91 → 79) |
| `area_exclusive` | `area2` | `spaceInfo.exclusiveSpace` | 소수점 버림 (59.89 → 59) |
| `area_name` | `areaName` | `spaceInfo.supplySpaceName` | 그대로 |
| `floor_info` | `floorInfo` | `articleDetail.floorInfo` | 그대로 |
| `direction` | `direction` ("남향") | `articleDetail.direction` ("SS") | 코드 → 이름. 모르는 코드는 비움 |
| `building_name` | `buildingName` ("103동") | `dongName` ("103") | 뒤에 "동" |
| `description` | `articleFeatureDesc` | `articleDetail.articleFeatureDescription` | 그대로 |
| `same_addr_cnt` | `sameAddrCnt` | `duplicatedArticleInfo.articleInfoList` 길이 | 없으면 1 |
| `realtor_name` | `realtorName` | `brokerInfo.brokerageName` | 그대로 |
| `confirm_ymd` | `articleConfirmYmd` | `verificationInfo.articleConfirmDate` ("2026-12-02") | `-` 제거 |
| `tag_list` | `tagList` | 없음 | 아래 참고 |

방향 코드: `EE` 동향 · `WW` 서향 · `SS` 남향 · `NN` 북향 · `ES` 남동향 · `WS` 남서향 · `EN` 북동향 · `WN` 북서향.

### 태그(`tag_list`)

fin 목록 응답에는 구 API의 태그(예: "올수리", "25년이상")가 없다.

- 이미 DB에 있는 매물: 수집기가 `tag_list`를 건드리지 않는다(구 API 때 받은 태그가 남는다).
- fin 전환 뒤 처음 들어오는 매물: `tag_list`가 `[]`다.

## 확인한 것과 못 한 것

- 확인 (2026-12-07): 빈 임시 DB에 의왕시 수집 → 기존 DB와 지역 735개·단지 122개·매물 129건의 값이 전부 일치. 기존 DB 사본에 군포시 수집 → 갱신된 매물 622건의 값 변화 0건, 태그 유지, 가격 이력 추가 0건.
- 미검증 — 전체 지역 수집(동 735개, 요청 수만 건)에서의 요청 제한. 300건 안팎의 연속 요청에서는 429가 없었다.
- 미검증 — 전세·월세(`tradeTypes` `B1`·`B2`), 매물 상세, 학교 정보 API. 수집기가 쓰지 않는다.

갱신일 2026-12-07 · 기준 커밋 e8e495b
