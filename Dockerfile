# syntax=docker/dockerfile:1
# ALO AI Gateway — multi-stage production image.
# Build:  docker build -t alo-ai-gateway .
# Run:    docker run --rm -p 3000:3000 --env-file .env -v alo-data:/app/data alo-ai-gateway

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 ALO_GATEWAY_DATA_DIR=/app/data
# Tini-like init not required: Node is PID 1 and handles SIGTERM gracefully
# (graceful shutdown implemented in server.ts).
RUN apk add --no-cache wget \
 && addgroup -S alo && adduser -S alo -G alo \
 && mkdir -p /app/data && chown -R alo:alo /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/ALO_AI_GATEWAY_*.md ./
COPY --from=build /app/README.md ./
USER alo
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1 || exit 1
CMD ["node", "dist/server.cjs"]
