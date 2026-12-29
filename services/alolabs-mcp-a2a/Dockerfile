FROM node:22-alpine AS build
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run typecheck && npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=8788 HOST=0.0.0.0
RUN apk add --no-cache wget \
 && addgroup -S alo && adduser -S alo -G alo \
 && chown -R alo:alo /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./package.json
USER alo
EXPOSE 8788
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8788/healthz >/dev/null 2>&1 || exit 1
CMD ["node", "dist/serverEntry.js"]
