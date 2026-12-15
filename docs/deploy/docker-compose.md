# Run with Docker Compose

This starts OpenWaka on your machine in one command, to try the console. It is not a production deployment: production runs on Vercel ([Why Vercel only?](../../README.md#why-vercel-only-can-i-run-it-with-docker-or-on-a-vps), [Self-host on Vercel](self-host-on-vercel.md)). It also does not run the agent, see [Limits](#limits).

You need Docker with a current Compose v2 (tested with v5.8.1) and a clone of this repository. The first start builds the image from the repository, which takes several minutes, and the app needs a few GB of memory.

## Start

```bash
docker compose up
```

Compose builds the image, starts Postgres and S3-compatible storage, applies the Drizzle migrations, then starts the app on <http://localhost:3000>. Open <http://localhost:3000/login>, choose **Create an account** and sign up with an email and a password. No email setup is needed. The first account becomes admin of the deployment's one team.

After you change the code, run `docker compose up --build` to rebuild the image. Add `-d` to run in the background.

## Add a model key

The stack runs without any `.env`. To pass settings to the app, create a `.env` in the repository root, for example `AI_GATEWAY_API_KEY=...`, and run `docker compose up -d` again. Every variable in [Environment variables](env.md) can go there, and Compose passes the whole file to the app. The compose file always sets the database URL, the storage settings and `BETTER_AUTH_URL`, so a copy of [`.env.example`](../../.env.example) works unchanged and cannot point the app at another database or bucket.

## Where the data lives

| Data | Where |
| --- | --- |
| Accounts, teams, settings | Postgres, volume `openwaka_postgres` |
| Workspace files, uploads | Bucket `openwaka` in the storage service, volume `openwaka_minio` |
| Generated passwords | Volume `openwaka_secrets` |
| Eve workflow data | Volume `openwaka_eve` |

The first start generates the Postgres and storage passwords into the `secrets` volume. Services read them from files and never print them. Nothing secret is in the repository or the image.

Open Postgres, or read the generated database password:

```bash
docker compose exec postgres psql -U openwaka openwaka
docker compose exec postgres cat /secrets/postgres
```

List the bucket:

```bash
docker compose exec minio sh -c 'mcli alias set local http://localhost:9000 openwaka "$(cat /secrets/minio)" && mcli ls -r local/openwaka'
```

A file attached in web chat shows up there under `<team>/member/<member>/workspace/inbox/`. The app's own disk holds none of it. The compose file lists no published port for Postgres and storage, so they are reachable only through `docker compose exec` or from inside the Compose network.

## Storage

Workspace files use the app's S3 path with `WAKA_S3_ENDPOINT` and `WAKA_S3_FORCE_PATH_STYLE`, which [`.env.example`](../../.env.example) describes. The storage service is `pgsty/minio`, a maintained fork, because the official MinIO project is archived and its images could not be pulled.

## Telemetry

With no OTLP endpoint set, the app exports nothing. To see what it exports ([Observability](../observability.md)), add this to the root `.env` and start the optional collector, which prints what it receives:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
```

```bash
docker compose --profile otel up -d
docker compose logs -f otel-collector
```

## Port, stop and reset

The app listens on `127.0.0.1:3000` only. Set `OPENWAKA_PORT` in the root `.env` to use another host port, for example `OPENWAKA_PORT=3100`, then run `docker compose up -d`. It also sets `BETTER_AUTH_URL` to match.

```bash
docker compose stop      # stop, keep everything
docker compose down      # remove containers, keep the volumes: accounts and files survive the next up
docker compose down -v   # remove the volumes too: a clean start with new passwords
```

`down -v` leaves the built image. Remove it with `docker image rm openwaka-web`.

## Limits

- **No agent runs.** On this stack Waka cannot answer a message. The agent's `bash` and file tools run in a sandbox, and outside Vercel [`sandbox.ts`](../../apps/web/agent/sandbox.ts) selects Eve's `DockerSandbox`, which needs a Docker daemon ([Files and sandbox](../agent.md#files-and-sandbox)). This stack deliberately provides none: the image has no `docker` CLI and the compose file mounts no Docker socket, because that would give the app control of the host's Docker. The image build also skips preparing the sandbox. With no model key, `/chat` shows "This session could not recover from an error", and the app log names the missing Docker CLI, the unprepared sandbox and the missing `AI_GATEWAY_API_KEY`. A key alone does not change the sandbox.
- **Scheduled tasks** run the agent, so they do not complete either.
- **Production.** Eve's durable sessions and schedules, S3 access without OIDC and the sandbox that mounts team and member files are not provided ([Why Vercel only?](../../README.md#why-vercel-only-can-i-run-it-with-docker-or-on-a-vps)).
- **Resources.** The image holds a production build started with `next start`, and it is large. The stack applies no memory or CPU limits.

What works without a model key: sign-up and sign-in, the console pages, and attaching files in web chat, which land in the bucket.
