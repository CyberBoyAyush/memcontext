# Build from the monorepo root. The default package entrypoint uses stdio.
FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@9.15.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps/mcp/package.json apps/mcp/
COPY packages/types/package.json packages/types/
RUN pnpm install --frozen-lockfile --filter @memcontext/mcp...
COPY packages/types packages/types
COPY apps/mcp apps/mcp
RUN pnpm --filter @memcontext/mcp... build \
  && pnpm --filter @memcontext/mcp deploy --prod /out

FROM node:24.24.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production MCP_HTTP_PORT=3001
COPY --from=build /out ./
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.MCP_HTTP_PORT+'/health').then(r=>process.exit(r.ok?0:1))"
CMD ["node", "dist/http.js"]
