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

WORKDIR /workspace/mobile-user
COPY mobile-user/package.json ./
RUN npm install --no-audit --no-fund --prefer-offline

COPY shared /workspace/shared
RUN ln -s /workspace/mobile-user/node_modules /workspace/node_modules
COPY mobile-user/index.html mobile-user/tsconfig.json mobile-user/vite.config.ts mobile-user/capacitor.config.ts ./
COPY mobile-user/public ./public
COPY mobile-user/src ./src

RUN npm run build

FROM nginx:1.27-alpine AS runner

COPY mobile-user/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /workspace/mobile-user/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1
