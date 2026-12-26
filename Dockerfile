# syntax=docker/dockerfile:1
# Production image for the Next.js app (waslaeuft.in), deployed by Komodo from niklasarnitz/ops.
# Runtime mirrors the former Coolify/Nixpacks build: Node 22 + Bun, `next start` on port 3000.
# The .ipa/.apk under apps/nextjs/public are Git LFS objects; the build context must contain the real files
# (the Image workflow checks them out with `git lfs pull`).

ARG BUN_VERSION=1.4.4
ARG NODE_VERSION=22.21.0

FROM oven/bun:${BUN_VERSION} AS bun

FROM node:${NODE_VERSION}-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS build
# next.config.js derives the allowed next/image host from this at build time, so changing the
# storage host requires a rebuild. The Image workflow passes it from the S3_PUBLIC_BASE_URL repo variable.
ARG S3_PUBLIC_BASE_URL
# Public ingest key, not an administrative API credential. Next.js inlines it.
ARG NEXT_PUBLIC_BUGSINK_DSN
ARG NEXT_PUBLIC_BUGSINK_RELEASE
COPY . .
# Fail early instead of shipping LFS pointer files as download links.
RUN apt-get update && apt-get install -y --no-install-recommends unzip \
  && rm -rf /var/lib/apt/lists/* \
  && sh tooling/github/check-downloads.sh
RUN bun install --frozen-lockfile
# Build with the non-secret placeholder env from .env.example; real values are only provided at runtime.
# UMAMI_* are left out: the Umami client contacts its host at module load.
RUN test -n "${S3_PUBLIC_BASE_URL}" || { echo "S3_PUBLIC_BASE_URL build arg is required" >&2; exit 1; }
RUN grep -v '^UMAMI_' .env.example > .env \
  && S3_PUBLIC_BASE_URL="${S3_PUBLIC_BASE_URL}" NEXT_PUBLIC_BUGSINK_DSN="${NEXT_PUBLIC_BUGSINK_DSN}" NEXT_PUBLIC_BUGSINK_RELEASE="${NEXT_PUBLIC_BUGSINK_RELEASE}" NODE_ENV=production bunx turbo run build --filter=@waslaeuftin/web... \
  && rm -rf .env apps/nextjs/.next/cache
# Prune the workspace graph, not dependency build scripts: native packages must
# still install for the target architecture (the release runner is native arm64).
RUN bunx --no-install turbo prune @waslaeuftin/web --docker --out-dir=/pruned

FROM base AS production-dependencies
COPY --from=build /pruned/json/ ./
COPY --from=build /pruned/bun.lock ./bun.lock
# Only omit this repository's development lifecycle hooks. Dependency install
# scripts retain Bun's normal trust policy; do not use --ignore-scripts here.
RUN bun -e 'const fs = require("node:fs"); const p = require("./package.json"); delete p.scripts.postinstall; delete p.scripts.prepare; fs.writeFileSync("package.json", JSON.stringify(p));' \
  && bun install --production --frozen-lockfile --filter @waslaeuftin/web
# Prisma generation already ran with the build tools installed. Preserve its
# generated runtime next to the production @prisma/client.
COPY --from=build /app/node_modules/.bun/@prisma+client@*/node_modules/.prisma/ /generated-prisma/
RUN client="$(bun -e 'console.log(require.resolve("@prisma/client/package.json", { paths: ["/app/packages/db"] }))')" \
  && modules="$(dirname "$(dirname "$(dirname "$client")")")" \
  && mkdir -p "$modules/.prisma" \
  && cp -a /generated-prisma/. "$modules/.prisma/" \
  && rm -rf /generated-prisma

FROM base AS runtime
ARG NEXT_PUBLIC_BUGSINK_RELEASE
ENV NODE_ENV=production \
  HOSTNAME=0.0.0.0 \
  PORT=3000 \
  BUGSINK_RELEASE=${NEXT_PUBLIC_BUGSINK_RELEASE}
COPY --from=production-dependencies --chown=node:node /app/ /app/
COPY --from=build --chown=node:node /pruned/full/ /app/
COPY --from=build --chown=node:node /app/apps/nextjs/.next/ /app/apps/nextjs/.next/
# Package exports use dist for types and src for server runtime imports. Keep
# both, plus updater scripts and tsconfigs from the pruned workspace above.
COPY --from=build --chown=node:node /app/packages/api/dist/ /app/packages/api/dist/
COPY --from=build --chown=node:node /app/packages/db/dist/ /app/packages/db/dist/
COPY --from=build --chown=node:node /app/packages/validators/dist/ /app/packages/validators/dist/
COPY --from=build --chown=node:node /app/packages/cinema-providers/dist/ /app/packages/cinema-providers/dist/
USER node
EXPOSE 3000
WORKDIR /app/apps/nextjs
# Environment is supplied by the deployment, not a bundled dotenv CLI/.env.
CMD ["node", "node_modules/next/dist/bin/next", "start"]
