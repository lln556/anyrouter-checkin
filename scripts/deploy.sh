#!/usr/bin/env bash
# 构建并部署 AnyRouter 签到台（Docker Compose）

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

require_cmd docker
require_cmd curl
ensure_env_file
wait_for_docker

log_info "开始构建并部署 ${SERVICE_NAME}"
log_info "数据目录: ${DATA_DIR}"
log_info "日志目录: ${LOG_DIR}"

compose up -d --build 2>&1 | tee -a "${LOG_DIR}/deploy.log"
log_info "容器已启动，等待健康检查..."

if health_check 45; then
  compose ps 2>&1 | tee -a "${LOG_DIR}/deploy.log"
  log_info "部署成功"
  log_info "访问地址: ${APP_URL}"
  log_info "首次使用请打开页面注册平台账号"
  exit 0
fi

log_error "部署后健康检查失败，最近容器日志："
compose logs --tail=80 "${SERVICE_NAME}" 2>&1 | tee -a "${LOG_DIR}/deploy.log" || true
exit 1
