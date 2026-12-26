FROM node:24-slim AS base
RUN npm install --global pnpm@12.29.0
WORKDIR /app

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm run build

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY packages/domain/package.json packages/domain/
COPY packages/sync/package.json packages/sync/
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter @syncboard/server...

# Starts from Node again, to leave pnpm and its cache behind.
FROM node:24-slim
WORKDIR /app
COPY --from=dependencies /app ./
# Node runs the TypeScript sources directly: there is no server build.
COPY apps/server/src apps/server/src
COPY packages/domain/src packages/domain/src
COPY packages/sync/src packages/sync/src
COPY --from=build /app/apps/web/dist web

ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 WEB_DIR=/app/web
EXPOSE 8787
USER node
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/server/src/main.ts"]
