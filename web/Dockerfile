# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /workspace

ARG VITE_API_BASE_URL=/api/v1
ARG VITE_FIREBASE_API_KEY=
ARG VITE_FIREBASE_AUTH_DOMAIN=
ARG VITE_FIREBASE_PROJECT_ID=
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_FIREBASE_API_KEY=$VITE_FIREBASE_API_KEY
ENV VITE_FIREBASE_AUTH_DOMAIN=$VITE_FIREBASE_AUTH_DOMAIN
ENV VITE_FIREBASE_PROJECT_ID=$VITE_FIREBASE_PROJECT_ID

WORKDIR /workspace/web
COPY web/package.json ./
RUN npm install

COPY shared /workspace/shared
RUN ln -s /workspace/web/node_modules /workspace/node_modules
COPY web/index.html web/tsconfig.json web/vite.config.ts web/vitest.config.ts web/components.json web/eslint.config.js ./
COPY web/public ./public
COPY web/src ./src

RUN npm run build

FROM nginx:1.27-alpine AS runner

COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /workspace/web/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1
