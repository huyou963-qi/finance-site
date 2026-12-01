#!/usr/bin/env bash
# Probe the mainland China-official HTTP CONNECT proxy used by HK data workers.
#
# Usage (on Hong Kong host):
#   CHINA_OFFICIAL_PROXY_URL=http://127.0.0.1:18080 bash scripts/ops/check-china-official-proxy.sh
# Optional Slack: DATA_LAG_SLACK_WEBHOOK_URL or CHINA_PROXY_SLACK_WEBHOOK_URL
set -euo pipefail

# Env (Slack webhook / proxy URL) comes from `npm run data:check-china-proxy`
# → `dotenv -e .env.local`. Bare bash invocations must export vars themselves.
PROXY_URL="${CHINA_OFFICIAL_PROXY_URL:-http://127.0.0.1:18080}"
TIMEOUT_SEC="${CHINA_PROXY_CHECK_TIMEOUT_SEC:-25}"
HOSTS=(
  "https://data.stats.gov.cn/"
  "https://gks.mof.gov.cn/tongjishuju/"
  "https://www.pbc.gov.cn/"
  "https://data.mofcom.gov.cn/"
)

fail() {
  echo "[china-official-proxy] FAIL: $*" >&2
  local webhook="${CHINA_PROXY_SLACK_WEBHOOK_URL:-${DATA_LAG_SLACK_WEBHOOK_URL:-}}"
  if [[ -n "$webhook" ]]; then
    curl -sS -m 10 -X POST -H 'Content-type: application/json' \
      --data "{\"text\":\"中国官方代理探活失败：$*\"}" \
      "$webhook" >/dev/null || true
  fi
  exit 1
}

echo "[china-official-proxy] proxy=$PROXY_URL timeout=${TIMEOUT_SEC}s"
if ! curl -sS -m "$TIMEOUT_SEC" -o /dev/null -x "$PROXY_URL" -I "https://example.com" 2>/dev/null; then
  # example.com may be blocked by tinyproxy ACL; treat CONNECT refusal to a
  # known host as the real signal below. First ensure the proxy port answers.
  :
fi

proxy_host="${PROXY_URL#*://}"
proxy_host="${proxy_host%%/*}"
proxy_port="${proxy_host##*:}"
proxy_host="${proxy_host%:*}"
if ! (echo >/dev/tcp/"$proxy_host"/"$proxy_port") 2>/dev/null; then
  fail "代理端口不可达 ${proxy_host}:${proxy_port}"
fi

for url in "${HOSTS[@]}"; do
  code="$(curl -sS -m "$TIMEOUT_SEC" -o /dev/null -w '%{http_code}' -x "$PROXY_URL" -I -L "$url" || true)"
  case "$code" in
    2*|3*) echo "[china-official-proxy] OK $code $url" ;;
    *) fail "$url 经代理返回 HTTP ${code:-000}" ;;
  esac
done

echo "[china-official-proxy] 全部探针通过"
