# AnyRouter 签到台部署说明

本文说明如何在本机通过 Docker Compose 部署并运维该服务。

## 架构概览

```mermaid
flowchart LR
  User[浏览器] --> Web[anyrouter-web:3000]
  Web --> DB[(SQLite /data/anyrouter.db)]
  Web --> Browser[Chromium headless]
  Browser -->|管理员启用| Mihomo[Mihomo sidecar]
  Browser -->|未启用| Proxy[宿主机代理]
  Mihomo --> AnyRouter[anyrouter.top]
  Proxy --> AnyRouter[anyrouter.top]
  Web --> Callback[公开 HTTP/HTTPS Webhook]
  Cron[内置 cron 00:05 Asia/Shanghai] --> Web
```

## 前置条件

- Docker Desktop 已安装并运行
- 本机可访问 Docker Hub / Debian 源（必要时开启代理）
- 若需真实签到，需可访问 AnyRouter 的网络或 Clash 代理

## 快速部署

```bash
# 1. 准备环境变量（首次）
cp .env.example .env
# 生成密钥
# openssl rand -hex 32   -> ENCRYPTION_KEY
# openssl rand -base64 48 -> JWT_SECRET / CRON_API_KEY
# 设置管理员
# ADMIN_USERNAME=admin
# openssl rand -base64 24 -> ADMIN_PASSWORD

# 2. 确认代理端口与本机 Clash 一致
# 本仓库默认示例为 7897，经典 Clash 常见为 7890
# PROXY_URL=http://host.docker.internal:7897

# 3. 一键构建并启动
./scripts/deploy.sh
```

访问 `http://127.0.0.1:3000`。  
首次打开后注册平台账号，再粘贴 AnyRouter 控制台「安全」页「访问令牌（Access tokens）」生成的 `nap_` 访问令牌（需勾选 `profile:read`、`wallet:read`、`wallet:write`）添加账号。

## 运维脚本

所有启停操作统一走 `scripts/`：

| 脚本 | 作用 |
|------|------|
| `./scripts/deploy.sh` | 构建镜像并启动，完成后做健康检查 |
| `./scripts/start.sh` | 启动已有镜像/容器 |
| `./scripts/stop.sh` | 停止服务（保留 `data/`） |
| `./scripts/restart.sh` | 重启服务 |
| `./scripts/status.sh` | 查看容器状态与 `/api/health` |
| `./scripts/logs.sh [行数] [-f]` | 查看容器日志 |

运行日志会追加写入 `logs/deploy.log`。

## 环境变量要点

| 变量 | 说明 |
|------|------|
| `ENCRYPTION_KEY` | AES-256-GCM 密钥，`openssl rand -hex 32` |
| `JWT_SECRET` | 平台登录 JWT，至少 32 字符 |
| `CRON_API_KEY` | 手动触发全局签到的 Bearer Token |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 启动时创建或更新管理员账号，二者必须同时配置 |
| `PROXY_URL` | Playwright 浏览器代理，默认走宿主机 |
| `MIHOMO_SECRET` | 内部 Mihomo 控制器密钥，建议使用 `openssl rand -hex 24` |
| `MIHOMO_IMAGE` | Mihomo 镜像地址，可替换为私有仓库或镜像源 |
| `WEBHOOK_PROXY_URL` | 企业微信/Server 酱回调代理，Compose 默认使用内部 Mihomo |
| `CRON_SCHEDULE` / `CRON_TIMEZONE` | 内置签到调度，默认每天 00:05（上海时区） |
| `DISABLE_CRON` | 临时关闭内置定时签到；设为 `true` 后不会自动触发通知 |
| `AUTH_COOKIE_SECURE` | 仅 HTTP 访问时保持 `false`；HTTPS 后改为 `true` |

数据库持久化在 `./data/anyrouter.db`。修改 `ADMIN_PASSWORD` 后重启服务，会更新数据库中的
管理员密码哈希。管理员按 `ADMIN_USERNAME` 匹配更新；如果改用新的用户名，旧管理员不会自动删除。
用户配置的 Webhook URL 使用 `ENCRYPTION_KEY` 加密保存。

## 回调通知

普通用户登录后进入「通知」页面配置回调。支持自动识别：

- 企业微信机器人：`qyapi.weixin.qq.com/cgi-bin/webhook/send`
- Server 酱：`sctapi.ftqq.com`
- 其他公开 HTTP/HTTPS 地址：按通用 JSON Webhook 发送

测试通知只使用本次输入的地址，不会保存配置，也不会抄送管理员。手动签到、用户批量签到和内置
定时签到会在签到结果写入数据库后发送通知；手动与定时签到的成功、失败结果都会回调，发送失败不会改变签到结果。普通用户只收到自己账号的
结果，管理员会收到全平台汇总。管理员如果也拥有本次签到账号，定时任务中只会收到一份管理员视角
汇总，避免重复通知。

为降低 SSRF 风险，回调地址必须是无用户名密码的 HTTP/HTTPS URL。系统会拒绝本机、私有网段、
链路本地、多播和其他特殊用途地址，并在真实连接时固定到校验过的 IP。

## 管理员页面

管理员登录后会看到「平台账号」入口，可只读查看全平台 AnyRouter 账号、余额、自动签到状态、
最近签到时间和所属平台用户。该页面也可配置容器内 Mihomo 的订阅链接、启用状态和风控重试次数，
并查看每次签到尝试使用的节点、出口 IP、HTTP 状态与耗时。明确的风控响应及连接关闭、重置等瞬态传输错误会切换健康节点重试。订阅链接使用 `ENCRYPTION_KEY` 加密
写入 SQLite，页面只回显脱敏地址；Mihomo 运行配置保存在 Docker 命名卷中。普通用户不会看到该
入口，直接访问管理员 API 会返回 403。

Mihomo 的 7890/9090 端口只通过 Compose 网络暴露，不映射到宿主机。禁用 Mihomo 后签到会继续
使用 `PROXY_URL`。只有 WAF 403、`http_ratelimit` 等明确风控结果及瞬态网络或网关错误会换节点；令牌失效、PAT 权限不足（403 `ACCESS_TOKEN_SCOPE_DENIED`）、Turnstile 人机验证和普通业务错误不会触发节点轮换。Compose 中的 `mihomo-init` 是一次性权限初始化任务，正常完成后显示为
`Exited (0)`，不需要保持运行。

## 手动触发签到

```bash
curl -X POST http://127.0.0.1:3000/api/cron/checkin \
  -H "Authorization: Bearer <CRON_API_KEY>"
```

## 健康检查

```bash
./scripts/status.sh
# 或
curl -fsS http://127.0.0.1:3000/api/health
```

正常返回示例：

```json
{"status":"ok","timestamp":"2026-07-14T11:17:22.151Z"}
```

## 常见问题

### 1. 构建时连不上 Docker Hub（`127.0.0.1:7897 connection refused`）

Docker Desktop 若配置了手动代理，请先启动 Clash，或临时关闭 Docker 代理后再构建。

### 2. 代理端口不一致

Clash Verge 默认 `mixed-port` 可能是 `7897`，而示例配置常写 `7890`。请以本机实际监听端口为准，修改 `.env` 中的 `PROXY_URL` 后执行：

```bash
./scripts/restart.sh
# 若环境变量未生效，使用
./scripts/deploy.sh
```

### 3. 停止服务

```bash
./scripts/stop.sh
```

数据目录 `data/` 与密钥文件 `.env` 会保留。
