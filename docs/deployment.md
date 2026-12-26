# Deployment

Syncboard needs one long-running process and PostgreSQL (tested with version 18). It cannot run on serverless
functions, and there must be exactly one server per database.

## Docker Compose

```sh
cp .env.example .env    # set PUBLIC_ORIGIN and POSTGRES_PASSWORD
docker compose up --build --detach
```

To run the browser tests against a running server, set `GUEST_LIMIT_PER_HOUR` to 1000 on it, because
they sign in many guests, and then:

```sh
BASE_URL=http://localhost:8787 pnpm --filter @syncboard/e2e run test:e2e
```

Put a proxy that handles TLS in front of port 8787, and set `TRUST_PROXY=true`. It has to forward
WebSocket upgrades on `/sync`. `PUBLIC_ORIGIN` must be exactly what the browser shows, for example
`https://syncboard.example.com`: requests from any other origin are refused. Offline support needs
HTTPS.

## GitHub sign-in

Create an OAuth app in GitHub's developer settings with the callback URL
`<PUBLIC_ORIGIN>/api/auth/github/callback`, and set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
Without them, everybody is a guest and workspaces are deleted after 7 days.

## Updates

On `SIGTERM` the server stores everything it has received and exits. A new one waits up to 30 seconds
for the old one to let go of the database. Clients reconnect by themselves, and nobody loses work.

Raise `SCHEMA_VERSION` in `packages/domain` whenever the editor's node types change. Older clients
are then refused until they reload, because they would delete content they do not know.

## Backups

Back up PostgreSQL. After restoring an older backup, clients that still have newer changes send them
again when they reconnect.

## The demo page

`pnpm build:demo` writes a static site to `apps/web/dist-demo`. It needs no server and works in any
folder. CI publishes it to GitHub Pages from `main`, once all tests pass.
