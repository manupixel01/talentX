# syntax=docker/dockerfile:1
# Debian trixie ships PostgreSQL 17 client tools, matching the postgres:17 server
# (pg_dump refuses to dump a server newer than itself).
FROM node:24-trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates postgresql-client-17 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
# Dev dependencies stay: the Prisma CLI applies migrations when the container starts.
RUN --mount=type=cache,target=/root/.npm npm ci --include=dev --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build
RUN mkdir -p /data/photos /data/backups && chown -R node:node /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 PG_BIN_DIR=/usr/lib/postgresql/17/bin
USER node
EXPOSE 3001
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/index.js"]
