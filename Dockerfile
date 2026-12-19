# SitMap Core API — owner-server image.
#
# The API uses Node's built-in TypeScript support; runtime dependencies are
# installed from the lockfile without a separate build step.
FROM node:24-slim

# The API binds inside the private container network; only the HTTPS proxy is
# published to the owner-server network.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8081

WORKDIR /app

# Install locked runtime dependencies, including OIDC/JWKS verification.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY web ./web
COPY postman/specs ./postman/specs

# Run as the unprivileged built-in user.
RUN mkdir -p /app/data/logs && chown node:node /app/data/logs && chmod 700 /app/data/logs
RUN mkdir -p /app/data/ai && chown node:node /app/data/ai && chmod 700 /app/data/ai
USER node

EXPOSE 8081

# Liveness is served unauthenticated; readiness is the same endpoint's status
# field once dependencies are considered.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8081)+'/api/v1/health').then(r=>process.exit([200,503].includes(r.status)?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server/main.ts"]
