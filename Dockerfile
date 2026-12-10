# Multi-stage build (SPEC §15): compile TypeScript, then a slim runtime image as a non-root user.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# Test image for `./run.sh --test`: dev dependencies plus the test suite. Never shipped.
FROM build AS test
COPY vitest.config.ts ./
COPY tests ./tests
CMD ["npm", "test"]

FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
# The server runs migrations at startup, then listens.
CMD ["node", "dist/server.js"]
