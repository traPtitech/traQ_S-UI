FROM --platform=$BUILDPLATFORM docker.io/oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS build
WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
COPY patches ./patches/
COPY tools/typecheck/package.json ./tools/typecheck/
COPY scripts/dependency-scanner.ts ./scripts/
COPY build/deepmerge ./build/deepmerge/
RUN GIT_ALLOW_PROTOCOL=none bun ci --ignore-scripts
COPY . .
RUN mkdir -p /app/.retained-release/assets
ARG COMMIT_HASH=""
ARG IS_RELEASE="false"
RUN NODE_ENV=production COMMIT_HASH=${COMMIT_HASH} IS_RELEASE=${IS_RELEASE} bun run build:with-font


FROM docker.io/library/caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
EXPOSE 80

RUN apk add --no-cache jq

COPY build/docker/Caddyfile /etc/caddy/Caddyfile
COPY build/docker/startup.sh /startup.sh
RUN chmod 755 /startup.sh

COPY --from=build /app/dist /usr/share/caddy
COPY --from=build /app/.retained-release /app/retained-release

ENV THEME_COLOR=#0D67EA

# 設定上書き処理用に、.brを消して、元の設定を別のディレクトリに保存しておく
RUN cd /usr/share/caddy && \
  mkdir -p /app/default && \
  mkdir -p /app/default/img && \
  rm index.html.br && \
  cp config.js defaultTheme.js index.html manifest.webmanifest /app/default && \
  cp -r img/icons img/services /app/default/img

RUN mkdir -p /app/override
VOLUME ["/app/override"]

CMD ["/startup.sh"]
