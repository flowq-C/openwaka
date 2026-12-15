# Local evaluation image: production build, started with `next start` (see docs/deploy/docker-compose.md).
FROM node:26-slim
ENV CI=1 NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.25.1 && mkdir /app && chown node:node /app
USER node
WORKDIR /app
COPY --chown=node:node . .
# `next start` also runs the agent, which needs its own build. Without a Docker daemon the build cannot prepare the sandbox, so it skips that step.
# The last folder is where the agent's workflow data volume is mounted.
RUN pnpm install --frozen-lockfile && pnpm --filter @waka/web build && pnpm --filter @waka/web exec eve build --skip-sandbox-prewarm && mkdir -p apps/web/.eve/.workflow-data
