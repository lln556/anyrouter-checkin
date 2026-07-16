FROM node:22-bookworm-slim AS builder

ARG DEBIAN_MIRROR=deb.debian.org
RUN if [ "$DEBIAN_MIRROR" != "deb.debian.org" ]; then \
    sed -i "s/deb.debian.org/$DEBIAN_MIRROR/g" /etc/apt/sources.list.d/debian.sources; \
  fi \
  && apt-get update \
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

WORKDIR /app

# Install Playwright CLI (restores .bin/playwright that standalone output stripped)
# and use it to install system deps + real Chromium browser.
# Debian chromium-headless-shell has a different JS fingerprint than Playwright's
# own Chromium; the latter is what Mac uses and passes AnyRouter bot detection.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN mkdir -p /ms-playwright /data/mihomo \
  && chown node:node /data /data/mihomo /ms-playwright \
  && npm install --no-save playwright@1.61.1 \
  && ./node_modules/.bin/playwright install-deps chromium \
  && ./node_modules/.bin/playwright install chromium \
  && rm -rf /var/lib/apt/lists/* /root/.npm \
  && chown -R node:node /ms-playwright

# Copy standalone output after the expensive Playwright/Chromium layer so app
# source changes do not force browser dependencies to reinstall.
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

ENV NODE_ENV=production \
  HOSTNAME=0.0.0.0 \
  PORT=3000 \
  TZ=Asia/Shanghai \
  DATABASE_PATH=/data/anyrouter.db \
  PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

USER node
EXPOSE 3000
CMD ["node", "server.js"]
