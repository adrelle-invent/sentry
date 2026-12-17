# AD. Sentry frontend

The public site, sign-in flow and authenticated console use the same React application. The incident walkthrough on the landing page uses sample data. The console requires a verified workspace account in live mode.

## Local development

Use Node 22.12 or newer and pnpm. Run these commands from the client directory.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

For a standalone dev server, copy `.env.example` to `.env` and point `VITE_API_BASE_URL` at the FastAPI service. For a same-origin reverse proxy, use `/api/v1`. Restart Vite after changing environment variables. Set `VITE_APP_ENV=demo` locally to explore sample data.

## Account requests

The registration and forgot-password links prepare requests for an administrator. Users send the request through their email app or team chat. Set the optional public build variable `VITE_WORKSPACE_CONTACT` to a support mailbox to prefill the recipient. Without it, users supply the recipient. Account creation and password resets still require administrator access in Settings.

## Release checks

```sh
pnpm lint
pnpm test run
pnpm build
```

Serve the contents of `dist/` at the site root over HTTPS. The repository’s Compose client runs the development server. Use a static host for a release.

- Route `/api/` to FastAPI before applying any frontend fallback. Preserve the request path and authorization header.
- Return `index.html` for browser routes such as `/issues` and `/verify-email`. Return 404 for missing assets. Revalidate HTML on each visit and cache fingerprinted files under `/assets/` as immutable.
- Production defaults to the same-origin `/api/v1` and live authentication. To use a separate API host, set `VITE_API_BASE_URL` in the build environment and allow the site origin on the API. All Vite client variables are public. Keep credentials out of them.
- Before releasing, sign in as a member and an administrator, reload a direct issue link, check reports against known service data, and verify that sign-out blocks protected routes. Test email verification with a disposable account. The development verification link is logged by the backend.
