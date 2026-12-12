# Ringan: image alpine + tanpa build step, tanpa dependensi npm.
FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production \
    STORE=file \
    DB_FILE=/app/database/database.json \
    PORT=3000 \
    HOST=0.0.0.0

COPY package.json ./
COPY src ./src
COPY api ./api
COPY worker.js index.js ./

RUN mkdir -p /app/database && chown -R node:node /app/database
USER node
VOLUME ["/app/database"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "src/server.js"]
