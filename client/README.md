# AD. Sentry frontend

The public site, sign-in flow and authenticated console use the same React application. The incident walkthrough on the landing page uses sample data. The console requires a verified workspace account in live mode.

## Local development

Use Node 22.12 or newer and pnpm. Run these commands from the client directory.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

For a standalone dev server, copy `.env.example` to `.env` and point `VITE_API_BASE_URL` at the FastAPI service. For a same-origin reverse proxy, use `/api/v1`. Restart Vite after changing environment variables. Set `VITE_APP_ENV=demo` locally to explore sample data.

## Account access

Administrators create accounts. Use `/verify-email` with the link from the API log. Sign in again to generate a fresh link if it expires.

Use `/forgot-password` to request a 30-minute reset link. With `APP_ENV=local`, find the `password_reset` entry in the API log. Staging and production use SMTP. Configure `FRONTEND_URL` on the API to point to this site. Keep logs private because links grant access.

Members can edit their names and password in Settings. Administrators select My account in Settings. Changing or resetting a password signs the user out of all sessions.

## Release checks

```sh
pnpm lint
pnpm test run
pnpm exec playwright install chromium
pnpm test:browser
pnpm build
```

The browser suite builds into `dist-browser/` and runs Chromium against local API fixtures. It checks navigation, account flows, keyboard access, themes, responsive layouts and automated accessibility rules. Set `CHROMIUM_PATH` to use an existing Chromium executable. Live API and email checks are separate.

Serve the contents of `dist/` at the site root over HTTPS. The repository’s Compose client runs the development server. Use a static host for a release.

- Route `/api/` to FastAPI before applying any frontend fallback. Preserve the request path and authorization header.
- Return `index.html` for browser routes such as `/issues` and `/verify-email`. Return 404 for missing assets. Revalidate HTML on each visit and cache fingerprinted files under `/assets/` as immutable.
- Production defaults to the same-origin `/api/v1` and live authentication. To use a separate API host, set `VITE_API_BASE_URL` in the build environment and allow the site origin on the API. All Vite client variables are public. Keep credentials out of them.
- Before releasing, sign in as a member and an administrator, reload a direct issue link, check reports against known service data, and verify that sign-out blocks protected routes. Test email verification with a disposable account. The development verification link is logged by the backend.
