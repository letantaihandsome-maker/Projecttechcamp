FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/admin/package.json apps/admin/
RUN npm install --workspace=packages/shared --workspace=apps/admin --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/admin apps/admin
RUN npm run build --workspace=packages/shared && npm run build --workspace=apps/admin

FROM nginx:alpine
COPY --from=builder /app/apps/admin/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
