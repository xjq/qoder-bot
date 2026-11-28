FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 QODERBOT_CACHE_DIR=/data/cache/pats
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /data/cache/pats && chown -R node:node /app /data/cache
COPY --chown=node:node *.mjs ./
COPY --chown=node:node routes/ ./routes/
USER node
EXPOSE 4000
CMD ["node", "server.mjs"]
