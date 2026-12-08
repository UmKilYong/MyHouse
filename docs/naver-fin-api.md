# 네이버 부동산 fin API 메모

네이버 매물 수집기(`scripts/collect-naver.ts`)는 새 사이트 `fin.land.naver.com`의 비공식 API를 쓴다.
클라이언트는 `scripts/lib/naver-fin-client.ts`, 테스트는 `npm test`.
구 사이트(`new.land.naver.com`)용 클라이언트 `scripts/lib/naver-client.ts`는 가격 문자열 해석(`parsePriceToManwon`)과 타입 정의 때문에 남겨 두었다.
저장소 밖 분석 스크립트(`~/.house-collect/analysis/`의 `scan`·`scan-db`·`scan-ext`·`verify`·`rank`·`monitor`)도 같은 클라이언트를 쓴다.

기준일 2026-12-07(수집기용 API 4개) · 2026-12-08(분석용 API 3개). 아래 형식은 그날 사이트 스크립트와 실제 응답으로 확인한 것이다. 공식 문서가 없으므로 예고 없이 바뀔 수 있다.

## 공통

- 주소: `https://fin.land.naver.com/front-api/v1`
- 토큰·쿠키 없이 응답한다. 보내는 헤더: `user-agent`(Chrome), `accept`, `accept-language`, `referer: https://fin.land.naver.com/map`, POST일 때 `content-type: application/json` · `origin`.
- 성공 응답: `{ "isSuccess": true, "result": ... }`. 요청 형식이 틀리면 HTTP 400 + `{"detailCode":"FST_ERR_VALIDATION"}`.
- 요청 간격: `NAVER_DELAY_MS`(기본 600ms) + 최대 50% 무작위. 실패 시 최대 5회 재시도 — HTTP 429는 30초×시도, `isSuccess:false`는 15초×시도, 그 밖의 HTTP 오류는 3초×시도, 네트워크 오류는 2초×시도.

## 쓰는 API 7개

| 용도 | 요청 | 클라이언트 함수 | 쓰는 곳 |
|---|---|---|---|
| 하위 지역 목록 | `GET /legalDivision/subInfoList?legalDivisionLevelType=GUN\|EUP&legalDivisionNumber=<상위 번호>` | `fetchFinChildRegions` | 수집기 · 분석 |
| 동별 단지 목록 | `GET /complex/region?eupLegalDivisionNumber=<동 번호>&size=100&sortType=HOUSEHOLD&page=<0부터>` | `fetchFinComplexes` | 수집기 · 분석 |
| 단지 상세 | `GET /complex?complexNumber=<단지 번호>` | `fetchFinComplexDetail` | 수집기 · 분석 |
| 단지 매물 목록 (매매·전세) | `POST /complex/article/list` | `fetchFinArticlesPage` | 수집기(매매) · 분석(매매·전세) |
| 매물 상세 | `GET /article/basicInfo?articleNumber=<매물 번호>&realEstateType=A01&tradeType=A1` | `fetchFinArticleDetail` | 분석 |
| 단지 배정 초등학교 | `GET /education/complex/school?itemType=complex&complexNumber=<단지 번호>` | `fetchFinSchools` | 분석 |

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

- `tradeTypes`: `A1` 매매, `B1` 전세. `fetchFinArticlesPage`의 네 번째 인자로 고른다(기본 매매). 전세 매물의 가격은 `priceInfo.warrantyPrice`(원)다.
- `size`는 30이 최댓값이다.
- 응답 `result`: `list` · `hasNextPage` · `lastInfo` · `seed` · `totalCount`. 다음 쪽은 응답의 `lastInfo`와 `seed`를 그대로 본문에 넣어 다시 부른다.
- `articleSortType`: `PRICE_ASC` · `PRICE_DESC` · `DATE_DESC` · `SPACE_ASC` · `SPACE_DESC` · `RANKING_DESC`.
- 목록은 같은 집을 여러 중개사가 올린 매물을 한 줄로 묶어서 준다. `representativeArticleInfo`가 대표 매물, `duplicatedArticleInfo.articleInfoList`가 묶인 매물 전체다(묶음이 없으면 `duplicatedArticleInfo` 자체가 없다).
- `PRICE_ASC`는 일반 매물을 가격 오름차순으로 준 뒤, 한국공인중개사협회 매물(`verificationInfo.isAssociationArticle: true`)을 다시 가격 오름차순으로 붙인다. 구 API의 `order=prc`도 같은 순서였다.
  - 수집기는 가격 상한(`MAX_PRICE_MANWON`, 기본 10억)에 닿으면 그 단지 수집을 멈춘다. 그래서 일반 매물이 상한에 닿은 단지에서는 상한 아래 협회 매물이 빠질 수 있다(구 API 때와 같은 동작).

### 매물 상세

- 사이트는 `articleNumber`·`realEstateType`·`tradeType` 세 인자를 함께 보낸다(둘을 뺀 요청은 시험하지 않았다). 클라이언트는 아파트 매매(`A01`·`A1`)로 고정해 부른다.
- `result.priceInfo`: `previousDeposit`(기전세금, 원) · `previousMonthlyRent`(기월세, 원). 세입자가 없으면 0.
- `result.detailInfo.movingInInfo`: `movingInType` · `movingInDate`("2027-08-30") · `movingInNegotiation`.
  - `movingInType`: `MV001` 즉시입주 · `MV002` 이내입주 · `MV003` 이후입주 · `MV004` 지정날짜 · `EARLY` 초순 · `MID` 중순 · `LATE` 하순.
- `result.detailInfo.spaceInfo`: `roomCount` · `bathRoomCount`.
- `result.detailInfo.articleDetailInfo.articleDescription`: 중개사가 쓴 긴 상세 설명. 없는 매물은 필드 자체가 없다.

`mapFinArticleDetail`이 구 API(`/articles/<매물 번호>`)에서 분석 스크립트가 읽던 모양으로 바꾼다.

| 구 API | fin API | 변환 |
|---|---|---|
| `articlePrice.allWarrantPrice` (만원) | `priceInfo.previousDeposit` (원) | 만원으로 반올림 |
| `articlePrice.allRentPrice` (만원) | `priceInfo.previousMonthlyRent` (원) | 만원으로 반올림 |
| `articleDetail.moveInPossibleYmd` · `moveInTypeName` | `movingInInfo` | 초순·중순·하순: 날짜 없이 이름만 "2027년 08월 하순" / 그 밖에 날짜가 있으면: "20270221" + "즉시입주" / 날짜 없는 `MV001`: "NOW" + "즉시입주" |
| `articleDetail.roomCount` · `bathroomCount` | `spaceInfo.roomCount` · `bathRoomCount` | 그대로 (없으면 null) |
| `articleDetail.detailDescription` | `articleDetailInfo.articleDescription` | 그대로 (없으면 빈 문자열) |

### 단지 배정 초등학교

- `result`는 학교 배열이다: `name` · `walkingMinute`(도보 분) · `distance`(m) · `studentsPerClassroom` · `code`.
- 클라이언트는 구 API(`/complexes/<단지 번호>/schools`)의 `schools[].schoolName` · `walkTime` 모양으로 돌려준다.
- 동 단위로 물으려면 `GET /education/building/school?itemType=complex&complexNumber=&buildingNumber=<동 번호>`를 쓴다(동 번호는 `GET /complex/buildingList?complexNumber=`). 동 기준 도보 시간은 단지 기준과 다를 수 있다(단지 8584: 단지 기준 6분, 104동 기준 13분). 클라이언트는 쓰지 않는다.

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
- 확인 (2026-12-07~08): 전체 지역 수집(동 735개, 매물 86,559건)에서 429로 실패한 요청 0건. 재시도 횟수는 로그에 남지 않아 429가 한 번도 없었는지는 미확인.
- 확인 (2026-12-08): 같은 시각에 단지 10곳을 구·신 API로 받아 대조 — 매매 목록 650건의 가격·면적·층·방향·설명·중복 수와 1차·2차 통과 판정 일치, 매물 상세 189건의 기전세금·기월세·입주 시기·방 수 일치, 전세 집계(면적별 건수·최저·중앙값) 10곳 일치, 배정 초등학교 이름·도보 시간 10곳 일치.
- 미검증 — 입주 유형 `MV002`·`MV003`·`MV004`가 각각 구 API에서 어떤 표기였는지. 대조한 189건에는 "8자리 날짜 + 즉시입주" 67건이 있었고 전부 일치했지만, 그 안에 세 유형이 모두 들어 있었는지는 확인하지 못했다.
- 미검증 — 월세(`tradeTypes` `B2`) 목록. 쓰는 곳이 없다.

갱신일 2026-12-08 · 기준 커밋 9a57ba2
