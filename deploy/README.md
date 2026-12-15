# Hinthar Education SuperApp — Production Deployment Guide (Non-Docker)

> **Authoritative Deployment Policy (2026-12-14):** Docker / Docker Compose is **not used** for this project.
> **Primary Target:** **Option A (Managed Cloud — Vercel + Railway + Neon Postgres)** for lowest operational overhead and built-in HTTPS/backups.
> **Alternative:** **Option B (Single Linux VPS — Node 22 + PostgreSQL 16 + `systemd` + Nginx)**.

---

## Mandatory Security & Reliability Rules (Both Options)

1. **Two Separate JWT Secrets (Never Identical):** Generate **two different** 48-byte random secrets (`API_JWT_SECRET` for `apps/core-backend` and `WEB_JWT_SECRET` for `apps/internal-admin`):
   ```bash
   node -e "console.log('API:', require('crypto').randomBytes(48).toString('base64')); console.log('WEB:', require('crypto').randomBytes(48).toString('base64'));"
   ```
2. **Never Reuse Burned Dev Passwords:** Always set a brand-new `SUPER_ADMIN_PASSWORD` (`>= 12` characters) in production; never commit real credentials to `.env.example`.
3. **Production Origins:** Set `ALLOWED_ORIGINS` on `apps/core-backend` to your exact HTTPS admin origin (e.g., `https://<your-admin-domain>`) — remove all `localhost` and LAN IPs.
4. **Migrations Only:** Always run `npx prisma migrate deploy` in production — **never** `prisma db push`.
5. **Pilot Recovery Targets (Explicit):**
   - **Option A (Managed Cloud / Neon):** Target **RTO <= 1 hour**, **RPO <= 15 minutes** (Neon point-in-time restore).
   - **Option B (Single Linux VPS):** Target **RTO <= 4 hours**, **RPO <= 24 hours** (nightly encrypted `pg_dump`).
6. **Break-Glass Password Recovery:** If an admin is locked out, run on the backend host:
   ```bash
   npm run staff:reset-password -w hinthar-core-backend -- <email> "<new-12+-char-password>"
   ```

---

## Option A — Managed Cloud (Primary Recommended: Vercel + Railway + Neon)

Best fit when you want automatic HTTPS, zero Linux server maintenance, and managed PostgreSQL backups.

### 1. Database — Neon PostgreSQL 16
1. Create a **Neon** project (`PostgreSQL 16`) in the Singapore (`ap-southeast-1`) region for lowest Myanmar latency.
2. Copy the pooled/direct TLS connection string as `DATABASE_URL`.
3. Enable Neon's built-in automatic backup / point-in-time recovery.

### 2. Core Backend — Railway (`apps/core-backend`)
1. Connect your private GitHub repo `KbeforeT/hinthar-education-superapp` to **Railway** (root directory = repo root so npm workspaces resolve cleanly).
2. Configure commands:
   - **Build Command:** `npm ci && npx prisma generate --schema apps/core-backend/prisma/schema.prisma && npm run build:backend`
   - **Pre-Deploy Command:** `npx prisma migrate deploy --schema apps/core-backend/prisma/schema.prisma`
   - **Start Command:** `node apps/core-backend/dist/main`
3. Set Railway environment variables:
   - `NODE_ENV=production`
   - `DATABASE_URL=<Neon PostgreSQL TLS URI>`
   - `JWT_SECRET=<generated API secret>`
   - `ALLOWED_ORIGINS=https://<your-vercel-or-custom-domain>`
   - `GOOGLE_CLIENT_ID=<your Google Web Client ID>`
   - `OTP_ENABLED=true`
   - `SMTP_HOST`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
   - **First-boot seed only:** `SUPER_ADMIN_EMAIL=<your real email>`, `SUPER_ADMIN_PASSWORD=<brand-new strong password>`
4. **First-Boot Database Seed (Empty DB → Initial `SUPER_ADMIN`):**
   Run once via Railway Shell / one-off command so your initial `SUPER_ADMIN` account and Shwe Padauk campus (`CMP-SP`) are created:
   ```bash
   npm run prisma:seed -w hinthar-core-backend
   ```
   *(After seeding succeeds, remove `SUPER_ADMIN_PASSWORD` from Railway env vars so it isn't stored in plain config. You can then import students/data cleanly from the admin console.)*
5. Point a free uptime monitor (e.g., UptimeRobot) at `https://<your-railway-api-host>/api/v1/health`.

### 3. Internal Admin Web — Vercel (`apps/internal-admin`)
1. Import `KbeforeT/hinthar-education-superapp` in **Vercel** (keep Root Directory at repo root so `@hinthar/sdk` workspace dependency resolves, or set Build Command from root: `npm run build:admin`).
2. Set Vercel environment variables:
   - `JWT_SECRET=<generated WEB secret — DIFFERENT from Railway API secret>`
   - `BACKEND_API_URL=https://<your-railway-api-host>/api/v1`
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID=<same Google Web Client ID>`
3. Add `https://<your-vercel-or-custom-domain>` to **Google Cloud Console → Authorized JavaScript origins**.

---

## Option B — Single Linux VPS (`Ubuntu 22.04/24.04` + `Node 22` + `PostgreSQL 16` + `systemd` + `Nginx`)

### 1. Minimum Server Sizing & Hardening
- **Minimum Specs:** **2 GB RAM** (Next.js 16 + Turbopack will OOM on 1 GB) + **2 GB swap**:
  ```bash
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```
- Enable SSH key-only login, `unattended-upgrades`, `fail2ban`, and `ufw` (allow only `22`, `80`, `443`).
- Create the dedicated service user and app directory:
  ```bash
  sudo useradd --system --create-home --shell /bin/bash hinthar
  sudo mkdir -p /opt/hinthar /var/www/certbot /var/backups/hinthar
  sudo chown -R hinthar:hinthar /opt/hinthar
  ```

### 2. Install Node 22, PostgreSQL 16, Nginx & Provision Database
- Install Node.js 22, PostgreSQL 16, Nginx, Certbot, and `age` (for encrypted backups).
- Create the PostgreSQL role and database (matches `deploy/backup-db.sh` defaults):
  ```bash
  sudo -u postgres psql -c "CREATE ROLE hinthar_app WITH LOGIN PASSWORD '<strong-db-password>';"
  sudo -u postgres psql -c "CREATE DATABASE hinthar_core OWNER hinthar_app;"
  ```

### 3. Clone, Configure `.env` Files, Migrate, Seed & Build
```bash
sudo -u hinthar git clone https://github.com/KbeforeT/hinthar-education-superapp.git /opt/hinthar
cd /opt/hinthar
sudo -u hinthar npm ci
```
Create both env files with **two different `JWT_SECRET` values** and lock permissions (`chmod 600`):
- `/opt/hinthar/apps/core-backend/.env` (from `.env.example`, with `DATABASE_URL`, `JWT_SECRET`, `ALLOWED_ORIGINS`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`, `GOOGLE_CLIENT_ID`, `SMTP_*`)
- `/opt/hinthar/apps/internal-admin/.env.local` (different `JWT_SECRET`, `BACKEND_API_URL=http://127.0.0.1:8000/api/v1`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`)
```bash
sudo chmod 600 /opt/hinthar/apps/core-backend/.env /opt/hinthar/apps/internal-admin/.env.local
sudo chown hinthar:hinthar /opt/hinthar/apps/core-backend/.env /opt/hinthar/apps/internal-admin/.env.local
```
Run migrations, seed initial `SUPER_ADMIN`, and build:
```bash
cd /opt/hinthar
sudo -u hinthar npx prisma generate --schema apps/core-backend/prisma/schema.prisma
sudo -u hinthar npx prisma migrate deploy --schema apps/core-backend/prisma/schema.prisma
sudo -u hinthar npm run prisma:seed -w hinthar-core-backend
sudo -u hinthar npm run build:backend
sudo -u hinthar npm run build:admin
```
*(After seeding, remove `SUPER_ADMIN_PASSWORD` from `/opt/hinthar/apps/core-backend/.env`.)*

### 4. Enable `systemd`, `Nginx`, TLS (`--webroot`) & Uptime Probe
```bash
sudo cp deploy/systemd/hinthar-api.service deploy/systemd/hinthar-web.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hinthar-api hinthar-web
```
- Render `deploy/nginx/hinthar.conf.template` to `/etc/nginx/sites-available/hinthar` (replace `${DOMAIN}`), link into `sites-enabled/`, verify with `sudo nginx -t`, and reload Nginx.
- Issue and auto-renew TLS certificates with reload hook:
  ```bash
  sudo certbot certonly --webroot -w /var/www/certbot -d <your-domain> \
    --deploy-hook "systemctl reload nginx"
  ```
- Point UptimeRobot at `https://<your-domain>/healthz` (proxied to `127.0.0.1:8000/api/v1/health`).

### 5. Automated Encrypted Backups & Restore Drill
- Test nightly backup once manually: `sudo bash -x /opt/hinthar/deploy/backup-db.sh` (with `AGE_RECIPIENT` and `BACKUP_REMOTE` configured in cron).
- Perform one restore drill into a scratch DB and verify student row count before go-live.
