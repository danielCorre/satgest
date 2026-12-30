#!/bin/sh
# Arranque del contenedor de SATGest:
#   1. Aplica las migraciones pendientes de la base de datos (prisma migrate deploy).
#   2. En la primera puesta en marcha carga los datos iniciales (empresa, IVA, plantillas, administrador).
#   3. Inicia la API, que también sirve la aplicación web.
# Comandos alternativos:  migrate | seed | <cualquier otro comando>
set -e
cd /app/apps/api
PRISMA="node /app/node_modules/prisma/build/index.js"
SEED="node /app/node_modules/tsx/dist/cli.mjs prisma/seed.ts"

case "$1" in
  migrate) exec $PRISMA migrate deploy ;;
  seed) exec $SEED ;;
esac

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  $PRISMA migrate deploy
fi

MARK=/data/.seed-done
if [ "${RUN_SEED:-true}" = "true" ] && [ ! -f "$MARK" ]; then
  $SEED
  touch "$MARK"
fi

exec "$@"
