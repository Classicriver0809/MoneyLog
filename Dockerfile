FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8190 \
    DATA_DIR=/app/data \
    MONEYLOG_DATA_DIR=/app/data \
    MONEYLOG_BACKUP_DIR=/app/backups \
    MONEYLOG_BACKUP_KEY_FILE=/app/keys/backup.key

WORKDIR /app
RUN install -d -m 0700 -o node -g node /app/data /app/backups /app/keys
COPY index.html package.json serve.mjs ./
COPY server/*.mjs ./server/
COPY pwa/manifest.webmanifest pwa/worker.js pwa/*.png ./pwa/
COPY src/*.css src/*.js src/*.svg ./src/

USER node
EXPOSE 8190
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:8190/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "serve.mjs"]
