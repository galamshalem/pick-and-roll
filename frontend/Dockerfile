# syntax=docker/dockerfile:1

# Builds the pages with Node, and serves them with Caddy, which also passes /api to the backend.

FROM node:22.24.0-alpine3.25 AS build
WORKDIR /app
# Only the end-to-end test needs a browser, and it doesn't run here.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
# Before the rest, so that a change in the code doesn't install everything again.
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
# Checks the types of the whole folder too, like anywhere else. src/api/schema.d.ts comes with the
# code, so ../openapi.yaml isn't needed.
RUN npm run build

FROM caddy:2.11.9-alpine
# Not root. /data and /config are Caddy's own folders: a new volume there gets this owner.
RUN addgroup -S -g 10001 web \
  && adduser -S -D -H -u 10001 -G web web \
  && mkdir -p /data/caddy /config/caddy \
  && chown -R web:web /data /config
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
USER web
EXPOSE 8080
# Answered by Caddy itself on a port of its own, whatever SITE_ADDRESS is and without the backend.
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8081/healthz"]
