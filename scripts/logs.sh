#!/usr/bin/env bash
# 查看 AnyRouter 容器日志

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

require_cmd docker
ensure_env_file
wait_for_docker

TAIL_LINES="${1:-100}"
FOLLOW="${2:-}"

log_info "查看 ${SERVICE_NAME} 日志（tail=${TAIL_LINES}）"
if [[ "$FOLLOW" == "-f" || "$FOLLOW" == "--follow" ]]; then
  compose logs --tail="$TAIL_LINES" -f "${SERVICE_NAME}"
else
  compose logs --tail="$TAIL_LINES" "${SERVICE_NAME}" 2>&1 | tee -a "${LOG_DIR}/deploy.log"
fi
