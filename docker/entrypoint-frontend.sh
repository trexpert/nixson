#!/bin/sh
set -eu

node <<'NODE'
  const { writeFileSync } = require("node:fs");
  const config = {
    VITE_OIDC_AUTHORITY: process.env.VITE_OIDC_AUTHORITY || "",
    VITE_OIDC_CLIENT_ID: process.env.VITE_OIDC_CLIENT_ID || "",
  };
  writeFileSync(
    "/app/apps/frontend/dist/config.js",
    `window.__NIXSON_CONFIG__ = ${JSON.stringify(config)};\n`,
  );
NODE

exec "$@"
