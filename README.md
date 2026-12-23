# 🏠 급매지도

관심 지역(광명·안양·인천·서울·고양) 아파트 매매 매물의 **최저가와 급매**를 지도에서 한눈에 보는 개인용 웹사이트.

기존 부동산 서비스의 불편을 해결한다:

| 불편 | 해결 |
|---|---|
| 단지를 클릭해야 가격이 보임 | 지도 핀에 최저 호가를 바로 표시 |
| 핀 가격과 실제 매물 가격의 갭 | 핀 가격 = DB에 있는 실제 매물의 최저 호가 |
| 전용면적 필터가 불편 | 59/74/84㎡ 프리셋 + 범위 필터가 모든 핀에 즉시 반영 |
| 급매와 평균 매물 구분 불가 | 평균 호가·실거래가 대비 급매 판별, 빨간 핀·배지로 구분 |
| 대출 가능 매물을 골라보기 어려움 | 보금자리론 필터 (실제 매매가 6억 이하 + KB시세 6억 이하) |
| 가격 흐름을 알 수 없음 | 전일/전주/전월 변동율 + 전고점(역대 실거래 최고가) 대비 % |

## 구성 (전부 무료 티어)

- **웹**: Next.js → Vercel Hobby. 배포 사이트는 **Cloudflare D1**을 REST로 읽는다.
- **DB**: 로컬 수집은 `data/house.db`(SQLite, 원본), 배포 읽기는 **Cloudflare D1**. 로컬→D1은 델타 동기화(`sync:d1`).
  - D1 무료 제약(쓰기 10만/일, 파라미터 100개, 500MB)을 피하려고 D1엔 **웹앱이 읽는 읽기모델 부분집합만**(활성 매물·집계·KB·최근 실거래·최근 스냅샷) 올리고, 바뀐 행만 값-인라인 SQL로 푸시한다.
- **수집** (전부 **로컬 Mac의 launchd**로 실행 → 로컬 SQLite 기록 → D1 동기화. 한국 서비스가 GitHub Actions 데이터센터 IP를 차단·타임아웃시키므로 가정용 IP에서 수집한다):
  - 네이버 매물 호가: KST 08/13/20시 하루 3회 (`com.house.naver-collect`). 새 사이트 `fin.land.naver.com`의 비공식 API를 쓴다 — 요청 형식·필드 대응은 [docs/naver-fin-api.md](docs/naver-fin-api.md)
  - 국토부 실거래(CSV, 키 불필요) + **D1 동기화**: 매일 21시 (`com.house.trades-kb`). 일일 100건 제한은 며칠에 걸쳐 이어받음. 응답에 다른 지역 거래가 섞여 올 때가 있어 요청한 시군구·연도의 행만 저장한다 — [실거래 검증과 정리](#실거래-검증과-정리)
  - KB시세(보금자리론 판정용): 토요일 21시 (`com.house.trades-kb`가 요일 판별)
  - GitHub Actions(`.github/workflows/collect.yml`)는 **수동 실행(workflow_dispatch)만** — 평소엔 돌지 않아 실패 알람이 없다.
- **지도**: 네이버 Maps JavaScript API v3 (NCP)

## 급매 판별 기준

동일 단지 + 동일 평형(전용면적 정수 그룹) 기준으로,

- 평균 호가 대비 **5% 이상** 저렴 (해당 평형 매물 3건 이상일 때), **또는**
- **최근 6개월 실거래 평균 이하** 호가

기준은 `URGENT_DISCOUNT` 환경변수로 조정 가능. 매물마다 평균대비/실거래대비/호가인하 지표를 함께 표시한다.

## 로컬 실행

```bash
npm install
cp .env.example .env.local   # 키 입력 (없어도 수집·목록은 동작)
npm run migrate              # 스키마 생성
npm run collect:naver -- --city 광명시   # 첫 수집 (전체는 --city 생략)
npm run dev                  # http://localhost:3000
```

- `NEXT_PUBLIC_NCP_KEY_ID` 없이도 목록/상세는 동작하고, 지도만 안 보인다.
- 전일/전주/전월 변동율은 수집이 이틀 이상 쌓이면 표시된다.

### 수집 명령

```bash
npm run collect                    # 네이버 매물 + 실거래 전체
npm run collect:naver -- --city 서울특별시   # 특정 시만
npm run collect:naver -- --refresh-regions   # 동 목록 재발견 (행정구역 개편 시)
npm run collect:trades -- --from 2015        # 실거래 백필 시작 연도 지정
npm run collect:trades -- --sgg 41210        # 특정 시군구만
npm run collect:trades -- --purge-foreign --dry-run   # 섞여 들어간 다른 지역 거래: 지울 건수만 보기
npm run collect:trades -- --purge-foreign             # 지우고 단지 매칭·실거래 통계 재계산
npm run collect:trades -- --remap-only --dry-run      # 단지↔실거래 매칭: 바뀔 줄 수만 보기
npm run collect:trades -- --remap-only                # 매칭·실거래 통계만 다시 만들기 (국토부 요청 없음)
npm run audit:trade-map                               # 틀렸을 가능성이 있는 매칭 뽑기 (읽기 전용)
npm run audit:trade-map -- --unmapped                 # 매핑 없는 단지와 거래명 후보
npm run collect:kb                           # KB시세 (보금자리론 판정용)
npm run collect:kb -- --city 광명시           # 특정 시만
```

### 테스트

```bash
npm test    # 네이버 수집기·fin 클라이언트·실거래 수집기·단지 매칭과 점검·단지 상세 API·로컬 DB 연결 (Node 내장 테스트, 네트워크·실제 DB 사용 안 함)
```

테스트는 `scripts/lib/__fixtures__/fin/`(네이버)·`scripts/lib/__fixtures__/trades/`(국토부 CSV)의 실제 응답 사본과 임시 SQLite 파일로 돈다. DB 잠금 테스트는 잠금을 잡는 자식 프로세스(`scripts/lib/db-lock-holder.ts`)를 띄운다.

- 국토부 CSV 사본: `gwangmyeong-2026.csv`는 41210(광명시) 2026년 응답 앞부분을 UTF-8로 바꾼 것이고, `*.euckr.csv`는 같은 내용을 응답 그대로의 EUC-KR로 나눠 둔 것이다(머리말·광명 3건·섞여 온 다른 지역 2건). 다른 지역 2건은 실제 행 형식에 맞춰 만든 것이다.
- 실거래 수집기 테스트는 요청 사이 대기를 `TRADES_DELAY_MS=0`으로 줄여 돈다.
- 단지 상세 API 테스트(`scripts/complex-route.test.ts`)는 서버를 띄우지 않고 라우트의 `GET` 핸들러를 임시 SQLite 로 직접 부른다.
- 단지 매칭 테스트(`scripts/lib/trade-map.test.ts`)의 프로필은 2026-12-23 원본 DB 의 매물 면적·최고층, 거래 면적·층을 옮겨 적은 값이다.

### 실거래 검증과 정리

국토부 서버(`rt.molit.go.kr`)는 요청한 시군구·연도의 거래 뒤에 다른 조회 결과(다른 시도, 다른 기간)를 붙여 돌려줄 때가 있다. 수집기는 행마다 확인하고 저장한다.

- **검증**: CSV "시군구" 열(`경기도 광명시 철산동`)이 요청한 시군구 이름(`regions`의 시·구 이름으로 만든 `경기도 광명시`)으로 시작하고, 계약일이 요청한 연도 안에 있는 행만 저장한다. 이름은 낱말 단위로 비교한다(`중구`와 `중랑구`, `양주시`와 `남양주시`를 구분).
- **섞인 응답**: 맞는 행은 저장하고 나머지는 버린다. 그 시군구·연도는 `trade_fetch_log`에 수집 완료로 기록하지 않아 다음 실행 때 다시 받는다. 맞는 행이 하나도 없으면 아무것도 저장하지 않는다. 버린 건수는 로그와 `collect_runs.detail`의 `foreignRows`·`mixedYears`에 남는다.
- **이미 들어간 행 정리** (`--purge-foreign`, 국토부 요청 없음): 저장된 행에는 "시군구" 원문이 없어 동 이름과 id(들어온 순서)로 고른다.
  - 낯선 동 = 그 시군구의 `regions`에도 없고 2025-01-01 이전 거래에도 없는 동 이름. 기준일은 `--native-before YYYY-MM-DD`로 바꾼다. 기준일 이전 거래는 지우지 않는다.
  - 낯선 동이 10개 이상인 시군구만 지운다. 그보다 적으면 경계에 걸친 단지로 보고 남기며 목록만 보여 준다.
  - 낯선 동 행 두 개 사이(id 간격 200 이내)에 들어온 행도 지운다 — 동 이름이 우연히 같은 다른 지역 거래다.
  - 지운 시군구·연도는 `trade_fetch_log`에서 빼서 다음 수집 때 다시 받는다. 그 뒤 `complex_trade_map`과 `complex_area_stats`의 실거래 컬럼을 다시 만든다.
  - 지운 행은 다음 `sync:d1`에서 D1에서도 지워진다. D1 쓰기 예산(하루 9만 행)을 넘는 분량은 며칠에 나뉘어 지워진다.
- 미확인 — 국토부 일일 제한으로 확인하지 못함: 구가 없던 시기(2016~2023년) 부천시 거래의 "시군구" 표기, 다른 구 동 이름으로 저장된 경계 단지 거래(성동구 신당동 등)의 "시군구" 표기. 표기가 요청한 시군구 이름과 다르면 그 행은 버려진다.

### 단지 ↔ 실거래 매칭

`collect:trades` 는 수집 끝에 단지와 실거래 단지명을 다시 잇는다(`complex_trade_map`). 이름 등급(괄호 안 건설사·지번 포함)과 매물 면적·최고층 대조로 잇고, 규칙으로 못 푸는 곳은 `scripts/lib/trade-map-overrides.ts`(2026-12-23 후보 검토분은 `trade-map-overrides-reviewed.ts`)에 수동으로 지정한다. 규칙·수동 지정 절차·점검 기준은 [docs/trade-map.md](docs/trade-map.md).

- 매핑에는 면적 조건(`area_min` 이상·`area_max` 미만)을 걸 수 있다 — 한 거래명에 두 단지가 섞인 곳.
- D1: 이 컬럼을 쓰는 코드를 배포·동기화하기 전에 `npm run migrate:d1` 을 먼저 실행한다. 미확인 — D1 에는 실행해 보지 않았다.

## 무료 배포 절차

1. **키 발급 (전부 무료)**
   - [네이버 클라우드 플랫폼](https://www.ncloud.com/product/applicationService/maps) → Maps 이용 신청 → *Web Dynamic Map* Key ID 발급. 콘솔에서 **이용 한도를 무료 구간 이하로 설정**하면 초과 시 호출만 차단되고 과금되지 않는다.
   - [Cloudflare](https://dash.cloudflare.com) 가입 → API Tokens에서 **Account · D1 · Edit** 커스텀 토큰 발급, Account ID 확인.
     - D1 DB 생성: `curl -X POST https://api.cloudflare.com/client/v4/accounts/<ACCT>/d1/database -H "Authorization: Bearer <TOKEN>" -d '{"name":"house"}'` → 반환 `uuid`가 `CF_D1_DATABASE_ID`.
     - 스키마: `.env.collect.local`에 `CF_*` 넣고 `npm run migrate:d1`.
2. **GitHub 저장소** 생성 후 푸시 (public 권장). GitHub Actions는 수동 실행만 남아 있어 상시 수집엔 관여하지 않는다(로컬 launchd가 담당).
3. **Vercel** 프로젝트 연결 (Hobby 무료). 환경변수 등록:
   - `NEXT_PUBLIC_NCP_KEY_ID`, `CF_ACCOUNT_ID`, `CF_D1_DATABASE_ID`, `CF_API_TOKEN`, `APP_PASSWORD`
   - NCP 콘솔의 Web Dynamic Map **서비스 URL에 Vercel 도메인 등록** 필요.
4. 접속 → `APP_PASSWORD`로 로그인.

### 수집 = 로컬 Mac launchd (필수)

한국 서비스가 GitHub Actions 데이터센터 IP를 차단·타임아웃시키므로(네이버 ECONNRESET, 국토부 CONNECT_TIMEOUT) 모든 수집을 가정용 IP(집 Mac)에서 돌린다.

- 접속 정보: `~/.house-collect/.env` (TCC 보호 밖, `CF_ACCOUNT_ID`/`CF_D1_DATABASE_ID`/`CF_API_TOKEN`, chmod 600) — 프로젝트 `.env.collect.local`과 동일
- launchd 잡 2개 (`~/Library/LaunchAgents/`):
  - `com.house.naver-collect` → `~/.house-collect/naver-collect.sh` : 매물, 08/13/20시. 로그 `~/.house-collect/naver.log`
  - `com.house.trades-kb` → `~/.house-collect/trades-kb.sh` : 실거래 매일 21시 + KB시세 토요일. 로그 `~/.house-collect/trades-kb.log`
- 저장소의 래퍼 원본: `scripts/local-collect-naver.sh` (나머지 래퍼는 `~/.house-collect/`에만 있고 git 미추적)
- 수집기들이 같은 `data/house.db`에 동시에 쓸 수 있다(매물 수집이 21시를 넘기면 실거래 수집과 겹친다). 다른 수집기가 쓰기 잠금을 잡고 있으면 최대 5분(`DB_BUSY_TIMEOUT_MS`, 단위 ms) 기다린 뒤 `SQLITE_BUSY`로 실패한다.
- 매물 수집이 실패하면 `collect_runs`에 `status='error'`와 오류를 남긴다. 그 기록조차 쓰지 못하면 행이 `running`으로 남고, 원래 오류와 기록 실패 오류가 둘 다 로그(`data/collect-<시>.log`)에 찍힌다.
- 매물 래퍼는 시작할 때 네트워크 연결을 기다린다: `fin.land.naver.com`에 10초 간격으로 최대 300초(`NET_WAIT_SEC`) 접속을 시도하고, 끝내 안 되면 그 회차를 건너뛴다. `NET_CHECK_ONLY=1`이면 연결 확인만 한다.

```bash
# 등록 / 재적용
launchctl unload ~/Library/LaunchAgents/com.house.naver-collect.plist 2>/dev/null
launchctl load  ~/Library/LaunchAgents/com.house.naver-collect.plist
launchctl load  ~/Library/LaunchAgents/com.house.trades-kb.plist
launchctl start com.house.naver-collect   # 즉시 1회 실행 (테스트)
launchctl start com.house.trades-kb
launchctl list | grep house               # 등록 확인
tail -f ~/.house-collect/naver.log        # 진행 로그
```

> Mac이 꺼져 있거나 잠자기면 그 시각 실행은 건너뛰고, 다음 예약 시각(또는 깨어난 뒤)에 다시 돈다. 화면이 꺼진 채 잠깐 깨어난 상태(DarkWake)에서는 네트워크가 붙지 않아 건너뛸 수 있다. 스크립트가 프로젝트(`~/Documents/...`)를 읽으려면 실행 주체에 **파일 및 폴더(또는 전체 디스크) 접근 권한**이 필요할 수 있다.

`.github/workflows/collect.yml`은 수동 실행(workflow_dispatch)만 남아 있어 평소엔 돌지 않는다.

## 데이터 흐름

```
네이버·국토부·KB API ─┐ (로컬 Mac launchd)         ┌─ /api/map-data (핀: 단지별 최저가·급매·보금자리)
                     ├→ 로컬 SQLite ─(sync:d1 델타)→ Cloudflare D1 ─(Vercel REST)→ ├─ /api/complexes/[id]
                     ┘                              └─ /api/status
```

핵심 테이블: `articles`(매물, 가격 변동 이력 추적) · `trades`(실거래 전체 이력) · `complex_area_stats`(단지·평형별 집계: 평균 호가, 6개월 실거래 평균, 전고점) · `complex_daily_stats`(일별 스냅샷 → 전일/전주/전월 변동율)

## 주의

네이버 부동산 데이터는 비공식 API로 수집하며 약관 위반 소지가 있다. **개인·가족 용도로만 사용**하고, 재배포·상업적 이용은 하지 않는다.

갱신일 2026-12-23 · 기준 커밋 411a01c
