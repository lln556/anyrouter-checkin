#!/usr/bin/env bash
# 公共工具：路径、日志、依赖检查

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

LOG_DIR="${ROOT_DIR}/logs"
DATA_DIR="${ROOT_DIR}/data"
ENV_FILE="${ROOT_DIR}/.env"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.yml"
SERVICE_NAME="anyrouter-web"
APP_URL="${APP_URL:-http://127.0.0.1:3000}"

mkdir -p "$LOG_DIR" "$DATA_DIR"

timestamp() {
  date '+%Y-%m-%d %H:%M:%S'
}

log() {
  local level="$1"
  shift
  local message="$*"
  local line="[$(timestamp)] [${level}] ${message}"
  echo "$line"
  echo "$line" >> "${LOG_DIR}/deploy.log"
}

log_info() { log "INFO" "$@"; }
log_warn() { log "WARN" "$@"; }
log_error() { log "ERROR" "$@"; }

require_cmd() {
  local cmd="$1"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    log_error "缺少命令: ${cmd}"
    exit 1
  fi
}

ensure_env_file() {
  if [[ ! -f "$ENV_FILE" ]]; then
    log_error "未找到 .env，请先复制 .env.example 并填写密钥"
    exit 1
  fi

  local missing=()
  for key in ENCRYPTION_KEY JWT_SECRET CRON_API_KEY; do
    if ! grep -Eq "^${key}=.+" "$ENV_FILE"; then
      missing+=("$key")
    fi
  done

  if [[ ${#missing[@]} -gt 0 ]]; then
    log_error ".env 缺少必填项: ${missing[*]}"
    exit 1
  fi
}

wait_for_docker() {
  local retries="${1:-60}"
  local i=0
  while ! docker info >/dev/null 2>&1; do
    i=$((i + 1))
    if [[ $i -ge $retries ]]; then
      log_error "Docker 守护进程未就绪，请确认 Docker Desktop 已启动"
      exit 1
    fi
    if [[ $i -eq 1 ]]; then
      log_info "等待 Docker 守护进程就绪..."
    fi
    sleep 2
  done
  log_info "Docker 守护进程已就绪"
}

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

health_check() {
  local retries="${1:-30}"
  local i=0
  while true; do
    if curl -fsS "${APP_URL}/api/health" >/dev/null 2>&1; then
      log_info "健康检查通过: ${APP_URL}/api/health"
      return 0
    fi
    i=$((i + 1))
    if [[ $i -ge $retries ]]; then
      log_error "健康检查失败: ${APP_URL}/api/health"
      return 1
    fi
    sleep 2
  done
}
