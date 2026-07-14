#!/usr/bin/env bash
# 重启 AnyRouter 服务

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

require_cmd docker
require_cmd curl
ensure_env_file
wait_for_docker

log_info "重启 ${SERVICE_NAME}"
compose restart "${SERVICE_NAME}" 2>&1 | tee -a "${LOG_DIR}/deploy.log"

if health_check 30; then
  compose ps 2>&1 | tee -a "${LOG_DIR}/deploy.log"
  log_info "重启成功: ${APP_URL}"
  exit 0
fi

log_error "重启后健康检查失败"
compose logs --tail=80 "${SERVICE_NAME}" 2>&1 | tee -a "${LOG_DIR}/deploy.log" || true
exit 1
