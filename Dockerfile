FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY evals/package.json evals/
RUN pnpm install --frozen-lockfile

COPY apps apps
COPY packages packages
RUN pnpm --filter "@twiggy/server..." --filter "@twiggy/web..." build
RUN pnpm --filter @twiggy/server deploy --legacy --prod /out
RUN cp -r apps/web/dist /out/public
# The Evals page shows the report, once one has been written.
COPY evals/results /out/evals/results
COPY data /out/data

FROM node:22-alpine
# The server applies migrations and seeds an empty database as it starts.
ENV NODE_ENV=production PORT=3000 AUTO_SETUP_DB=true DATA_DIR=/app/data/twiggy_genie_v1
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
