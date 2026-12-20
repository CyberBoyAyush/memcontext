# Build from the monorepo root.
FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@9.15.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/types/package.json packages/types/
RUN pnpm install --frozen-lockfile --filter @memcontext/dashboard...
COPY packages/types packages/types
COPY apps/dashboard apps/dashboard
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY
RUN test -n "$NEXT_PUBLIC_API_URL" && test -n "$NEXT_PUBLIC_APP_URL" && test -n "$NEXT_PUBLIC_TURNSTILE_SITE_KEY" \
  && COOLIFY_STANDALONE=1 pnpm --filter @memcontext/dashboard... build

FROM node:24.24.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3020 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app/apps/dashboard/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/dashboard/.next/static ./apps/dashboard/.next/static
COPY --from=build --chown=node:node /app/apps/dashboard/public ./apps/dashboard/public
USER node
EXPOSE 3020
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/login').then(r=>process.exit(r.ok?0:1))"
CMD ["node", "apps/dashboard/server.js"]
