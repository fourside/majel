FROM --platform=$BUILDPLATFORM node:26.14.0-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY ui/ ui/
COPY static/lib/ static/lib/
RUN npm run build

FROM node:26.14.0-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends alsa-utils mpv \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src/ src/
COPY static/ static/
COPY scripts/record.ps1 scripts/record.ps1
COPY --from=builder /app/dist/ dist/

USER node
EXPOSE 3000

CMD ["node", "src/main.ts"]
