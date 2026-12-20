# Build from the monorepo root.
FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@9.15.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps/api/package.json apps/api/
COPY packages/types/package.json packages/types/
RUN pnpm install --frozen-lockfile --filter @memcontext/api...
COPY packages/types packages/types
COPY apps/api apps/api
RUN pnpm --filter @memcontext/api... build \
  && pnpm --filter @memcontext/api deploy --prod /out

FROM node:24.24.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build /out ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1))"
CMD ["node", "dist/index.js"]
