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

访问 `http://localhost:3000` 注册平台账号。AnyRouter 密码和 session 使用
AES-256-GCM 加密后写入 SQLite，平台登录使用 7 天有效的 HttpOnly JWT Cookie。

## Docker 部署

先生成密钥并写入 `.env`：

```bash
openssl rand -hex 32
openssl rand -base64 48
docker compose up -d --build
```

数据库持久化到 `./data/anyrouter.db`。默认通过
`host.docker.internal:7890` 访问宿主机代理；如代理位于其他地址，修改 `PROXY_URL`。
容器只安装 Chromium headless shell，不包含桌面浏览器或操作系统内核。

内置调度器默认按 `Asia/Shanghai` 时区每天 `00:05` 执行。也可使用
`POST /api/cron/checkin` 并传入 `Authorization: Bearer <CRON_API_KEY>` 手动触发全局任务。

## 常用命令

```bash
npm test
npm run lint
npm run build
npm run db:generate
npm run db:init
```

当前版本已通过 TypeScript、ESLint、单元测试、Next.js production build、桌面/移动端
Playwright 页面检查和 Docker 镜像构建。AnyRouter 登录与签到仍需在有真实账号和可用代理的环境中联调。
