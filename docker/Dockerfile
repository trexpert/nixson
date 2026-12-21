ARG VERSION_NIXOS=2.36.1
ARG VERSION_NODE=26.15.1-alpine3.25

FROM node:${VERSION_NODE} AS frontend-build

WORKDIR /app

RUN apk add --no-cache --virtual .gyp \
    python3 \
    py-setuptools \
    make \
    g++

RUN npm install --global corepack@0.37.0 && corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/frontend/package.json apps/frontend/package.json
RUN pnpm install --frozen-lockfile --filter ./apps/frontend

COPY apps/frontend apps/frontend

WORKDIR /app/apps/frontend

RUN pnpm run build

FROM frontend-build AS frontend

COPY docker/entrypoint-frontend.sh /usr/local/bin/entrypoint-frontend
RUN chmod +x /usr/local/bin/entrypoint-frontend

EXPOSE 4173

ENTRYPOINT ["/usr/local/bin/entrypoint-frontend"]
CMD ["pnpm", "run", "preview", "--host", "0.0.0.0"]

FROM nixos/nix:${VERSION_NIXOS} AS backend-dependencies

WORKDIR /app

RUN nix-env -iA \
    nixpkgs.nodejs_26 \
    nixpkgs.pnpm \
    nixpkgs.python3 \
    nixpkgs.gcc \
    nixpkgs.gnumake \
    nixpkgs.gnused

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/backend/package.json apps/backend/package.json
RUN pnpm install --frozen-lockfile --filter nixson-backend --prod

FROM nixos/nix:${VERSION_NIXOS} AS backend

WORKDIR /app

RUN nix-env -iA \
    nixpkgs.nodejs_26 \
    nixpkgs.gitMinimal \
    nixpkgs.openssh \
    nixpkgs.nixos-rebuild-ng \
    nixpkgs.nixos-anywhere \
    nixpkgs.nixos-install-tools \
    nixpkgs.wireguard-tools \
    nixpkgs.iproute2 \
    nixpkgs.rsync && \
    mkdir -p /etc/nix && \
    echo 'experimental-features = nix-command flakes' >> /etc/nix/nix.conf

COPY --from=backend-dependencies /app/node_modules node_modules
COPY --from=backend-dependencies /app/apps/backend/node_modules apps/backend/node_modules
COPY apps/backend/src apps/backend/src
COPY --chmod=755 docker/entrypoint-backend.sh /usr/local/bin/entrypoint-backend
# Docker copies this directory into an empty standalone inventory volume.
COPY nix/inventory /inventory
COPY nix/modules /modules

ENV HOST=0.0.0.0 \
    PORT=8787 \
    INVENTORY_ROOT=/inventory \
    REPOSITORY_ROOT=/repo

EXPOSE 8787

ENTRYPOINT ["/usr/local/bin/entrypoint-backend"]
CMD ["node", "apps/backend/src/server.js"]
