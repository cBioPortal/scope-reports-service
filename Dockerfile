# Build from the repo root: docker build -f scope-reports/Dockerfile .
# The service imports the report path rules shared with the portal's service worker
# (public/report-sw-lib.js via scripts/lib/load-report-sw-lib.mjs), so those files keep
# their repo-relative paths inside the image.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY scope-reports/package.json scope-reports/package-lock.json scope-reports/
RUN npm ci --omit=dev --prefix scope-reports && npm cache clean --force

COPY scope-reports/src scope-reports/src
COPY scripts/lib/load-report-sw-lib.mjs scripts/lib/load-report-sw-lib.mjs
COPY public/report-sw-lib.js public/report-sw-lib.js

USER node
EXPOSE 8080
CMD ["node", "scope-reports/src/server.mjs"]
