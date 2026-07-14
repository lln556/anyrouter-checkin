FROM node:22-bookworm-slim AS builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    DATABASE_PATH=:memory: \
    ENCRYPTION_KEY=1111111111111111111111111111111111111111111111111111111111111111 \
    JWT_SECRET=build-time-jwt-secret-with-at-least-32-characters \
    DISABLE_CRON=true \
    AUTH_COOKIE_SECURE=false
COPY package.json package-lock.json ./
RUN npm install --global npm@11.6.2
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runner

ARG DEBIAN_MIRROR=deb.debian.org
RUN if [ "$DEBIAN_MIRROR" != "deb.debian.org" ]; then \
    sed -i "s/deb.debian.org/$DEBIAN_MIRROR/g" /etc/apt/sources.list.d/debian.sources; \
  fi
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium-headless-shell ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
  HOSTNAME=0.0.0.0 \
  PORT=3000 \
  TZ=Asia/Shanghai \
  DATABASE_PATH=/data/anyrouter.db \
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-headless-shell

WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

USER node
EXPOSE 3000
CMD ["node", "server.js"]
