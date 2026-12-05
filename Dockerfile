# ---------- Bauen ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
# Keine Install-Skripte: better-sqlite3 und sharp bringen fertige Binaries mit.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.base.json vitest.config.ts ./
COPY shared shared
COPY server server
COPY web web
RUN npm run build

# ---------- Nur Laufzeit-Abhängigkeiten des Servers ----------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --ignore-scripts --omit=dev --workspace server --include-workspace-root=false --no-audit --no-fund \
 && npm cache clean --force

# ---------- Laufzeit ----------
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    TZ=Europe/Berlin \
    PORT=8090 \
    DATA_DIR=/data \
    BACKUP_DIR=/backups \
    WEB_DIR=/app/web/dist
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/web/dist ./web/dist
COPY package.json ./
COPY docker-entrypoint.sh /usr/local/bin/
VOLUME ["/data", "/backups"]
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server/dist/main.js"]
