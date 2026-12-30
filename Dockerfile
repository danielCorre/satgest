# syntax=docker/dockerfile:1
# SATGest · imagen única: API + aplicación web compilada.
ARG NODE_IMAGE=node:22-bookworm-slim

# ── 1. Compilación de la API y de la web ─────────────────────────────────────
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY apps/api apps/api
COPY apps/web apps/web
# prisma generate no conecta con la base de datos, pero la configuración exige DATABASE_URL.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npm run build

# ── 2. Dependencias de producción de la API ──────────────────────────────────
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# Motor de migraciones de Prisma para la imagen final (Ubuntu 24.04, OpenSSL 3).
ENV PRISMA_CLI_BINARY_TARGETS=debian-openssl-3.0.x
RUN npm ci --omit=dev --workspace apps/api --no-audit --no-fund && npm cache clean --force

# ── 3. Imagen final ──────────────────────────────────────────────────────────
# Ubuntu 24.04 incluye el cliente de PostgreSQL 16 (pg_dump) para las copias de seguridad.
FROM ubuntu:24.04
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-16 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/node /usr/local/bin/node

COPY --from=prod-deps /app /app
WORKDIR /app/apps/api
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/api/src/generated ./src/generated
# El seed (tsx) usa los textos predeterminados de las plantillas de mensajes.
COPY --from=build /app/apps/api/src/modules/notifications/default-templates.ts ./src/modules/notifications/
COPY --from=build /app/apps/api/prisma ./prisma
COPY --from=build /app/apps/api/prisma.config.ts ./
COPY --from=build /app/apps/web/dist /app/apps/web/dist
COPY docker/entrypoint.sh /usr/local/bin/satgest-entrypoint

RUN useradd --uid 10001 --no-create-home --home-dir /data --shell /usr/sbin/nologin satgest \
 && mkdir -p /data/storage /data/backups \
 && chown -R satgest:satgest /data
USER satgest

ENV NODE_ENV=production \
    PORT=4000 \
    SERVE_WEB=true \
    WEB_DIST_DIR=/app/apps/web/dist \
    STORAGE_DIR=/data/storage \
    BACKUP_DIR=/data/backups \
    PG_DUMP_PATH=/usr/lib/postgresql/16/bin/pg_dump \
    CHECKPOINT_DISABLE=1 \
    PRISMA_SCHEMA_ENGINE_BINARY=/app/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x

VOLUME ["/data"]
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["satgest-entrypoint"]
CMD ["node", "dist/index.js"]
