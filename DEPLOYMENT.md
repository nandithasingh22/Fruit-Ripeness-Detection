# Deploying Verdant (public website)

> **Status: NOT deployed.** I (Claude) have no hosting account, credentials or deployment tool in this environment, and I will not claim a deployment I have not verified. This guide is what you (or I, once you approve a host and give access) follow. Provider prices and plan rules change, so check each provider's current pricing page; I could not check them live.

## 1. Architecture (unchanged)

```
Browser  ->  Verdant server (Node.js + Express, serves the website AND the API)  ->  friend's Colab API (via Cloudflare tunnel)
                     |
                  SQLite file on a persistent disk
```

- **One service** hosts both the frontend and the backend. The website calls `/api/...` on its own address, so there is no CORS setup and no "API address" to configure in the frontend, and cookies stay first-party and secure.
- Splitting the frontend onto a separate host (for example Vercel) is possible but needs code changes (API base address, CORS, cross-site cookies, QR links). That is an architecture change, so I have **not** done it. I recommend not doing it for a demo.
- The AI model stays in your friend's Colab. It is never moved, retrained or replaced.

### What happens when Colab is off
The website, login, batches, QR generation/scanning, public reports and reviews all keep working. Only the "Ripeness & sweetness" card shows "The service is unavailable right now. Please try again later."

### Limits of this arrangement (please tell your audience)
- AI predictions work **only while your friend's Colab session and tunnel are running**. Free Colab sessions stop after inactivity or a time limit.
- A free "quick" Cloudflare tunnel gets a **new address every restart**. Your friend can avoid that with a named Cloudflare tunnel (needs a Cloudflare account and a domain), which is their side and optional.
- Predictions are slower while Colab wakes up; the server waits up to 55 s.

## 2. Database: do not use temporary storage

SQLite is a single file. On many hosts' free tiers the disk is **wiped on every restart or redeploy**, which would delete every account and batch.

| Option | Notes |
|---|---|
| **A. One web service + persistent disk (recommended for a demo)** | Providers such as Render (persistent disk on paid instance types), Fly.io (volumes) and Railway (volumes) let you mount a disk. Set `DATA_DIR` to the mount path. Keeps SQLite, no code change. Cost: a paid instance plus disk, check current prices. |
| **B. Free tier without a disk** | The site works, but **data disappears on restart**. Fine only for a throw-away look. |
| **C. Hosted database (e.g. Supabase / Postgres)** | Most robust and what you mentioned for later. It is a **migration** (SQLite to Postgres, new data layer, new tests). I have not done it and will not without your approval. |

Backups (option A): `npm run backup-db` makes a consistent, integrity-checked copy while the server runs (tested). On a host, run it from the provider's shell or a scheduled job and copy the file somewhere else; a backup on the same disk does not protect against losing the disk. Restore: stop the server, copy a backup over `verdant.db`, start.

## 3. Environment variables (set them in the host's dashboard, never in code)

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `JWT_SECRET` | a long random string (32+ characters). Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `FRUIT_RIPENESS_API_URL` | your friend's current address, e.g. `https://xxxx.trycloudflare.com` (base address only) |
| `PUBLIC_BASE_URL` | your public site address, e.g. `https://verdant-demo.onrender.com`. **Needed so QR codes contain the public address.** |
| `TRUST_PROXY` | `1` (so HTTPS is detected and cookies are marked secure) |
| `DATA_DIR` | the persistent disk's mount path, e.g. `/var/data` |
| `SEED_DEMO` | `true` for a demo (creates the demo accounts once on an empty database), `false` otherwise |
| `REQUEST_LOG` | optional; on by default in production. One line per request (method, path, status, time); no cookies, bodies or query strings |

Build command: `npm install` (root directory `backend`). Start command: `npm start`. Node 22.13+ is required (`engines` is set).

## 4. Step-by-step (Render as the example; other hosts are equivalent)

1. Put the project on GitHub (the `.gitignore` already excludes `.env`, `node_modules` and `data`). **Never commit `.env`.**
2. Render dashboard: **New + > Web Service**, connect the repository, root directory `backend`, runtime Node, build `npm install`, start `npm start`.
3. Choose an instance type that supports a **persistent disk**, add a disk (mount path `/var/data`, a small size is enough).
4. Add the environment variables from section 3.
5. Deploy. Open the public address; the health check is `https://<your-site>/api/health` and should return `{"ok":true}`.
6. Sign in with a demo account (`demo` / `Verdant@123` if `SEED_DEMO=true`). **Change or remove demo accounts before sharing widely.**

## 5. When your friend sends a new Cloudflare address

- **On your Windows PC:** edit `backend\.env`, save. No restart needed (the address is re-read automatically).
- **On the deployed site:** open the host dashboard > Environment > edit `FRUIT_RIPENESS_API_URL` > Save. The host restarts/redeploys the service with the new value (on most hosts saving an environment variable triggers this; if yours does not, press Restart/Redeploy). Nothing in the frontend changes. Wait about a minute, then check the "service online" line in the Customer portal.

## 6. QR codes after deployment

Set `PUBLIC_BASE_URL` to the public address **before** generating labels; the QR then contains `https://<your-site>/#batch=FR-1003` (Fruit ID only: no prices or private data). QR codes generated earlier on localhost keep the old address, so generate them again. The QR dialog shows the exact link, and warns when it still points to localhost.

## 7. After deploying, verify (I will only report these as passed once actually run against the live site)

1. `/api/health` returns ok; the site loads over HTTPS.
2. Sign up and log in as farmer, retailer and customer; roles are separated.
3. Retailer creates two batches, generates two QR codes, downloads them.
4. Open each QR link on a phone: each shows its own public report, with no prices.
5. Customer camera scan (HTTPS is required for the camera) and QR-image upload work.
6. Restart the service and confirm accounts and batches are still there (this proves the disk is persistent).
7. With the real Colab URL: Mango and Banana predictions work. Turn the URL off: everything except AI still works.

## 8. Decisions I need from you before I can deploy

1. Which host, and will you create the account? (I cannot sign in, enter billing details or approve actions for you; you would add me as needed, or follow this guide yourself.)
2. Database: SQLite on a paid persistent disk (A), or migrate to a hosted database (C)? Option C changes the architecture and needs your explicit approval.
3. One service for frontend + backend (recommended), or a separate frontend host (needs code changes)?
