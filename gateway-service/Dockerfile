# Build from the repository root: docker build -f gateway-service/Dockerfile .
FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY gateway-service/package.json gateway-service/
COPY user-service/package.json user-service/
COPY order-service/package.json order-service/
# The cache survives a failed build, so a retry on a bad connection does not start from nothing.
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --workspace gateway-service --workspace @mikro/shared --ignore-scripts --no-audit --no-fund --fetch-retries=5

FROM node:22-alpine
ENV NODE_ENV=production PORT=4800
WORKDIR /app
COPY --from=dependencies /app ./
COPY proto proto
COPY shared/src shared/src
COPY scripts/healthcheck.js scripts/
COPY gateway-service/src gateway-service/src
WORKDIR /app/gateway-service
USER node
HEALTHCHECK --interval=5s --timeout=4s --start-period=20s --retries=5 CMD ["node", "/app/scripts/healthcheck.js"]
CMD ["node", "src/index.js"]
