# SitMap Core API — owner-server image.
#
# Zero runtime dependencies: the API runs on Node 24's built-in TypeScript
# support with no build step and no `node_modules`. The image therefore only
# needs the Node runtime and the source tree.
FROM node:24-slim

# The API binds all interfaces inside the container; the host/port are set by
# the environment (see .env.example).
ENV NODE_ENV=production \
    PORT=8080

WORKDIR /app

# Source only — no install step, because there are no dependencies to install.
COPY package.json ./
COPY src ./src
COPY web ./web
COPY postman/specs ./postman/specs

# Run as the unprivileged built-in user.
USER node

EXPOSE 8080

# Liveness is served unauthenticated; readiness is the same endpoint's status
# field once dependencies are considered.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server/main.ts"]