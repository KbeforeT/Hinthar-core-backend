# Deploying Hinthar (Docker Compose)

Topology: Internet :443 -> nginx -> web (Next.js BFF) -> api (NestJS) -> db (Postgres).
Only nginx publishes ports. The API and DB are never reachable from outside.

## First deploy
1. Server: Ubuntu 22.04+, Docker + compose plugin, `ufw allow 22,80,443/tcp && ufw enable`.
2. Copy both repos and this `deploy/` folder to `/opt/hinthar/`.
3. `cp deploy/.env.example deploy/.env && chmod 600 deploy/.env`, then fill every value.
   Generate each secret with `openssl rand -base64 48` (API and WEB secrets must differ).
4. Get a TLS certificate: `certbot certonly --standalone -d $DOMAIN` (stop anything on :80 first).
5. `cd deploy && docker compose up -d --build`
   The API container runs `prisma migrate deploy` on start.
6. Seed ONCE (creates staff accounts): `docker compose exec api npx ts-node prisma/seed.ts`
   with `ADMIN_PASSWORD` set to a strong value. Never run demo seeds in production.
7. Check: `curl https://$DOMAIN/api/auth/me` -> 401, and the API health at
   `docker compose exec api wget -qO- http://127.0.0.1:8000/api/v1/health`.

## Update
`git pull` in both repos, then `docker compose up -d --build`.
Note: restarting the API logs everyone out (SERVER_BOOT_ID). Do it outside school hours.

## Backups
`chmod +x backup-db.sh`, add the cron line from its header, set `BACKUP_REMOTE` for an offsite copy,
and test a restore monthly.

## Without Docker
Use `systemd/*.service` (env files in /etc/hinthar/, chmod 600) behind your own nginx.
