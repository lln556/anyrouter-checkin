# AnyRouter 签到台

用于集中管理 AnyRouter 账号、余额、每日签到与收益统计的自托管 Web 服务。已完整适配新版 AnyRouter（基于 `new-api` `v1.0.0+`），采用 Scoped PAT（`nap_` 访问令牌）与标准 `/api/user/checkin` 接口，免抓 `session` Cookie、免填 `New-Api-User`、免 Cookie 轮换，直接兼容 LinuxDO 与 GitHub 等 OAuth 账号。

## 新版 AnyRouter 适配特性

- **Scoped PAT 鉴权。** 通过 `Authorization: Bearer nap_...` 请求控制台接口，无需复制易过期的 `session` Cookie 或 `New-Api-User`，也不会与日常浏览器登录态冲突。创建令牌时可选 1 年或永不过期，OAuth 账号无需设置站内密码。
- **标准签到协议。** 执行签到前先查询 `GET /api/user/checkin?month=YYYY-MM`，当日已签到则直接跳过 `POST` 避免重复请求与重复计入收益；未签到时调用 `POST /api/user/checkin` 并按服务端返回的 `quota_awarded` 准确入账。
- **故障精准分流。** 区分令牌失效（401）、令牌权限不足（403 `ACCESS_TOKEN_SCOPE_DENIED`）、Turnstile 人机验证与 WAF 风控，仅对明确风控及瞬态传输或网关错误触发 Mihomo 换节点重试。
- **多账号与运维能力。** 支持多平台用户注册审批、AES-256-GCM 凭证加密、自定义每日或间隔定时调度、账号签到日历统计，以及企业微信、Server 酱和通用 JSON Webhook 回调通知。

## 获取 AnyRouter 访问令牌（PAT）

1. 浏览器登录 `https://anyrouter.top`，进入控制台「安全」页的「访问令牌（Access tokens）」。
2. 新建令牌并勾选 3 项最小权限：`profile:read`、`wallet:read`、`wallet:write`。
3. 有效期建议选择 **1 年** 或 **永不过期**，按提示完成一次身份验证（密码、2FA、Passkey 或已绑定的 LinuxDO / GitHub OAuth 弹窗均可）。
4. 复制生成的 `nap_` 令牌，粘贴到本服务「添加账号」或「更新凭证」弹窗中即可自动识别用户名、用户 ID 与余额。

## 从旧版升级

AnyRouter 升级新版 `new-api` 后，原有 `session` Cookie 与 `/api/user/sign_in` 已失效。从本仓库旧版本升级只需三步：

1. 拉取最新代码并执行 `./scripts/deploy.sh` 重建容器（沿用现有 SQLite 表结构，无需手动迁移数据库）。
2. 打开「账号」页面，为原有账号依次点击「更新凭证」，填入各自生成的 `nap_` 访问令牌。
3. 点击「立即签到」确认令牌权限与代理链路正常。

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

数据库持久化到 `./data/anyrouter.db`。默认通过 `host.docker.internal:7897` 访问宿主机代理，如代理端口不同请修改 `PROXY_URL`。Compose 同时启动仅在容器网络开放的 Mihomo sidecar，管理员可在「平台账号」中保存加密订阅链接并配置风控重试次数；未启用 Mihomo 时继续使用 `PROXY_URL`。容器内置 Playwright Chromium，不包含桌面浏览器或操作系统内核。

内置调度器默认按 `Asia/Shanghai` 时区每天 `00:05` 执行；若当日仍有启用账号未签到成功，默认会在 30 到 120 分钟内随机等待并仅重试未成功账号，直到全部成功或当日结束（可在「平台账号」页关闭或调整等待范围）。管理员可在「平台账号」页改为每日固定时间或自然间隔执行（例如每 6 小时在 00:00、06:00、12:00、18:00 执行），后台设置会覆盖 `.env` 中的 `CRON_SCHEDULE`。也可携带 `Authorization: Bearer <CRON_API_KEY>` 调用 `POST /api/cron/checkin` 手动触发全局签到。

运维脚本：

```bash
./scripts/status.sh
./scripts/logs.sh
./scripts/restart.sh
./scripts/stop.sh
```

更完整的部署说明见 [docs/deploy.md](docs/deploy.md)。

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

访问 `http://localhost:3000` 注册平台账号并粘贴 `nap_` 访问令牌添加 AnyRouter 账号。访问令牌使用 AES-256-GCM 加密写入 SQLite，平台登录使用 7 天有效的 HttpOnly JWT Cookie。管理员账号由 `.env` 中的 `ADMIN_USERNAME` 和 `ADMIN_PASSWORD` 在启动时创建或更新。

## 回调通知与管理员

登录后打开「通知」页面，可为当前用户配置签到回调地址并发送一次不保存的测试通知。系统自动识别企业微信机器人、Server 酱和通用 JSON Webhook，仅允许公开 HTTP/HTTPS 地址以防范 SSRF，Webhook URL 使用 `ENCRYPTION_KEY` 加密保存且不回填明文。

手动签到与定时签到均会在结果写入后发送通知，成功与失败结果都会回调。普通用户只收到自己账号的结果，管理员收到全平台汇总，并可在「平台账号」页只读查看所有用户登记的账号及其归属。通知发送失败不会改写已持久化的签到状态。

## 常用命令

```bash
npm test
npm run lint
npm run build
npm run db:generate
npm run db:init
```

交付前建议运行 TypeScript、ESLint、单元测试与 Next.js production build；AnyRouter 真实签到需在配有有效 `nap_` 令牌与可用代理的环境中联调。
