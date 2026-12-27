#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../client"

if [[ $# -gt 1 || ( $# -eq 1 && $1 != --dry-run ) ]]; then
  echo "Usage: $0 [--dry-run]" >&2
  exit 2
fi

credentials=${GOOGLE_APPLICATION_CREDENTIALS:-$HOME/.config/publish/firebase-admin.json}
if [[ $# == 0 && ! -r "$credentials" ]]; then
  echo "Cannot read Firebase credentials at $credentials" >&2
  exit 1
fi

pnpm install --frozen-lockfile
node --input-type=module <<'JS'
import { loadEnv } from "vite";
const { VITE_API_BASE_URL: base } = loadEnv("production", process.cwd());
const url = URL.parse(base);
if (!url || url.protocol !== "https:" || !url.pathname.endsWith("/api/v1") ||
    url.username || url.password || url.search || url.hash) {
  console.error("Set VITE_API_BASE_URL in client/.env.production.local to an HTTPS URL ending in /api/v1.");
  process.exit(1);
}
JS
pnpm build
if [[ ${1:-} == --dry-run ]]; then
  echo "Build complete. Skipping Firebase upload."
  exit 0
fi

export GOOGLE_APPLICATION_CREDENTIALS="$credentials"
npx --yes firebase-tools@16.0.1 deploy --non-interactive \
  --project porfolio-website-fa94b --only hosting:adrelle-sentry
