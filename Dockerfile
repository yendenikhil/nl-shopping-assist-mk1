# NL Shopping Assist in Docker (#49). Node runs the TypeScript directly: nothing to compile.
#   docker build --target check .   # typecheck + tests (deploy/docker-install.sh runs this first)
#   docker compose up -d --build     # the app and the daily jobs, see compose.yaml
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS check
COPY . .
RUN npm run check

FROM node:24-slim
LABEL app=nl-shopping-assist
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/app/data/shopping.db
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY migrations ./migrations
COPY public ./public
COPY src ./src
# The database lives in a volume mounted here; the image's empty folder gives it the right owner.
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/api/list').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "src/server.ts"]
