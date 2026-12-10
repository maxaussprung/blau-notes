# ---- 1. Build the web app (platform-independent, so always on the build machine's arch) ----
FROM --platform=$BUILDPLATFORM node:24-slim AS web
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npx expo export --platform web --output-dir dist

# ---- 2. Sync server + static web app ----
FROM node:24-slim
WORKDIR /srv
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data WEB_DIR=/srv/web
# The server has no dependencies: Node's own http and sqlite.
COPY server/package.json server/index.mjs server/app.mjs ./
COPY --from=web /app/dist ./web
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "index.mjs"]
