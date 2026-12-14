FROM --platform=$BUILDPLATFORM node:26.14.0-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY ui/ ui/
COPY static/lib/ static/lib/
COPY src/ src/
RUN npm run build

FROM node:26.14.0-slim

WORKDIR /app

RUN apt-get update && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends alsa-utils mpv python3 python3-venv \
    && rm -rf /var/lib/apt/lists/*

COPY --from=fastpath requirements.txt /opt/fastpath/requirements.txt
RUN python3 -m venv /opt/fastpath/venv \
    && /opt/fastpath/venv/bin/pip install --no-cache-dir --require-hashes -r /opt/fastpath/requirements.txt
COPY --from=fastpath parse.py majel_ja.yaml /opt/fastpath/

ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
        /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY src/ src/
COPY static/ static/
COPY --from=builder /app/dist/ dist/

USER node
EXPOSE 3000

CMD ["node", "src/main.ts"]
