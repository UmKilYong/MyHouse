#!/bin/zsh
# 네이버 매물 수집을 로컬(가정용 IP)에서 실행 → Turso.
# 네이버가 GitHub Actions(데이터센터 IP)를 차단하므로 이 스크립트를 launchd로 하루 3회 실행한다.
# 접속 정보는 .env.collect.local(gitignore)에서 읽는다.
set -euo pipefail

# 프로젝트 루트로 이동 (스크립트 위치 기준)
cd "$(dirname "$0")/.."

# node/npm 경로 보장 (launchd는 최소 PATH로 실행)
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"

# Turso 접속 정보 로드
set -a
[ -f .env.collect.local ] && source .env.collect.local
set +a

mkdir -p data
LOG=data/launchd-naver.log
echo "===== $(date '+%F %T') 네이버 수집 시작 =====" >> "$LOG"

# 네트워크 연결 대기
# 잠에서 막 깨어난 직후나 화면이 꺼진 채 깨어난 상태(DarkWake)에서는 Wi-Fi가 늦게 붙거나 아예 안 붙는다.
# 10초 간격으로 최대 NET_WAIT_SEC(기본 300초) 동안 확인하고, 끝내 연결되지 않으면 수집을 건너뛴다.
# NET_CHECK_ONLY=1 이면 연결 확인만 하고 끝낸다(점검용).
NET_HOST="${NET_HOST:-fin.land.naver.com}"
NET_WAIT_SEC="${NET_WAIT_SEC:-300}"
net_ok() { curl -s -o /dev/null --connect-timeout 5 --max-time 8 -I "https://$NET_HOST/"; }
waited=0
until net_ok; do
  if [ "$waited" -ge "$NET_WAIT_SEC" ]; then
    echo "네트워크 연결 안 됨($NET_HOST, ${waited}초 대기) — 스킵" >> "$LOG"
    echo "===== $(date '+%F %T') 네이버 수집 종료 =====" >> "$LOG"
    exit 0
  fi
  sleep 10; waited=$((waited + 10))
done
[ "$waited" -gt 0 ] && echo "네트워크 연결 대기 ${waited}초 후 연결됨" >> "$LOG"
if [ "${NET_CHECK_ONLY:-0}" = "1" ]; then
  echo "네트워크 확인만 실행(NET_CHECK_ONLY=1) — 수집 안 함" >> "$LOG"
  echo "===== $(date '+%F %T') 네이버 수집 종료 =====" >> "$LOG"
  exit 0
fi

# 동시 실행 방지 (앞 실행이 안 끝났으면 스킵)
if [ -f data/.naver.lock ] && kill -0 "$(cat data/.naver.lock)" 2>/dev/null; then
  echo "이전 수집이 아직 실행 중 — 이번 실행 스킵" >> "$LOG"
  exit 0
fi
echo $$ > data/.naver.lock

# 도시별 병렬 수집(기본 동시 2). 차단 시 NAVER_PARALLEL/NAVER_DELAY_MS 로 조절.
npm run collect:parallel >> "$LOG" 2>&1 || echo "수집 비정상 종료 ($?)" >> "$LOG"

rm -f data/.naver.lock
echo "===== $(date '+%F %T') 네이버 수집 종료 =====" >> "$LOG"
