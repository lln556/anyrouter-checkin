#!/usr/bin/env bash
# 停止 AnyRouter 服务

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

require_cmd docker
ensure_env_file
wait_for_docker

log_info "停止 ${SERVICE_NAME}"
compose down 2>&1 | tee -a "${LOG_DIR}/deploy.log"
log_info "服务已停止（数据保留在 ${DATA_DIR}）"
