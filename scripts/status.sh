#!/usr/bin/env bash
# 查看 AnyRouter 服务状态与健康检查

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

require_cmd docker
require_cmd curl
ensure_env_file
wait_for_docker

log_info "容器状态"
compose ps 2>&1 | tee -a "${LOG_DIR}/deploy.log"

echo
log_info "健康检查: ${APP_URL}/api/health"
if response="$(curl -fsS "${APP_URL}/api/health" 2>&1)"; then
  echo "$response" | tee -a "${LOG_DIR}/deploy.log"
  log_info "服务健康"
  exit 0
fi

log_error "健康检查失败: ${response}"
exit 1
