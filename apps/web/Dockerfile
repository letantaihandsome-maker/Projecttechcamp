FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/tracker/package.json packages/tracker/
COPY apps/web/package.json apps/web/
RUN npm install --workspace=packages/shared --workspace=packages/tracker --workspace=apps/web --no-audit --no-fund
COPY packages/shared packages/shared
COPY packages/tracker packages/tracker
COPY apps/web apps/web
RUN npm run build --workspace=packages/shared && npm run build --workspace=packages/tracker && npm run build --workspace=apps/web

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared ./packages/shared
COPY --from=builder /app/packages/tracker ./packages/tracker
COPY --from=builder /app/apps/web/.next ./apps/web/.next
COPY --from=builder /app/apps/web/public ./apps/web/public
COPY --from=builder /app/apps/web/package.json ./apps/web/package.json
EXPOSE 3000
CMD ["npm", "run", "start", "--workspace=apps/web"]
