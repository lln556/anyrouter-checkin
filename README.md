# AnyRouter 签到台

用于集中管理 AnyRouter 账号、余额、每日签到和签到记录的自托管 Web 服务。

## 本地运行

需要 Node.js 22、Chromium 和可访问 AnyRouter 的网络或 Clash 代理。

```bash
git clone https://github.com/lln556/anyrouter-checkin.git
cd anyrouter-checkin
cp .env.example .env
npm ci
npm run db:init
npm run dev
```

访问 `http://localhost:3000` 注册平台账号。添加 AnyRouter 账号时粘贴在 AnyRouter 控制台
「安全 → 访问令牌（Access tokens）」生成的 `nap_` 访问令牌（PAT，需勾选 `profile:read`、
`wallet:read`、`wallet:write`）；访问令牌使用 AES-256-GCM 加密后写入 SQLite，平台登录使用
7 天有效的 HttpOnly JWT Cookie。

管理员账号由 `.env` 中的 `ADMIN_USERNAME` 和 `ADMIN_PASSWORD` 启动时创建或更新。
修改 `ADMIN_PASSWORD` 后重启服务，会刷新数据库中的管理员密码哈希。

## 回调通知与管理员

登录后打开「通知」页面，可以为当前平台用户配置一个签到回调地址，并发送一次不保存的测试通知。
系统会自动识别企业微信机器人、Server 酱和通用 JSON Webhook。回调地址只支持公开可访问的
HTTP/HTTPS 地址，私有网段、本机地址和特殊用途地址会被拒绝。Webhook URL 使用
`ENCRYPTION_KEY` 加密保存，已保存的完整地址不会回填到浏览器。

手动签到和定时签到都会在结果写入后发送通知，成功和失败结果均会回调。普通用户只收到自己账号的结果；管理员会收到全平台
汇总，并可在「平台账号」页面只读查看所有用户登记的 AnyRouter 账号及其归属用户。通知发送失败
只会作为通知结果展示或写入日志，不会改变已持久化的签到成功/失败状态。

## Docker 部署

先生成密钥并写入 `.env`：

```bash
cp .env.example .env
openssl rand -hex 32
openssl rand -base64 48
# 生成管理员密码并写入 ADMIN_PASSWORD
openssl rand -base64 24
./scripts/deploy.sh
```

数据库持久化到 `./data/anyrouter.db`。默认通过
`host.docker.internal:7897` 访问宿主机代理；如代理位于其他地址，修改 `PROXY_URL`。
Compose 同时启动一个只在容器网络开放的 Mihomo sidecar。管理员可在「平台账号」中保存加密的
订阅链接并设置风控重试次数；HTTP 403 等明确风控响应或连接关闭、重置等瞬态传输错误会切换健康节点后重试。每次尝试使用的节点、
出口 IP、HTTP 状态和耗时仅管理员可见。未启用 Mihomo 时继续使用 `PROXY_URL`。
容器只安装 Chromium headless shell，不包含桌面浏览器或操作系统内核。

内置调度器默认按 `Asia/Shanghai` 时区每天 `00:05` 执行。管理员可在「平台账号」页把
签到任务改为每天固定时间，或按自然时间间隔执行（例如每 6 小时会在 00:00、06:00、
12:00、18:00 执行）。后台保存的调度设置会覆盖 `.env` 中的默认 `CRON_SCHEDULE`。
也可使用
`POST /api/cron/checkin` 并传入 `Authorization: Bearer <CRON_API_KEY>` 手动触发全局任务。

运维脚本：

```bash
./scripts/status.sh
./scripts/logs.sh
./scripts/restart.sh
./scripts/stop.sh
```

更完整的部署说明见 [docs/deploy.md](docs/deploy.md)。

## 常用命令

```bash
npm test
npm run lint
npm run build
npm run db:generate
npm run db:init
```

交付前建议运行 TypeScript、ESLint、单元测试、Next.js production build，并在桌面/移动端
检查关键页面；Docker 镜像构建请在目标部署环境验证。AnyRouter 访问令牌验证与签到仍需在有
真实 `nap_` 令牌和可用代理的环境中联调。
