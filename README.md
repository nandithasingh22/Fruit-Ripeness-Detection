# Verdant · Fruit Quality Transparency & Tracking System

Follows fruit from farm to shelf.

- **Retailers** record batches (quality, Brix readings, prices) and generate a **unique QR label for every batch**.
- **Customers** scan a label with the camera (or from a QR image) to see the batch's quality report, leave reviews, and upload a **mango or banana photo** to get an image-based **ripeness and sweetness estimate** from a trained model.
- **Farmers** see retail price and profit for the batches supplied under their name.

```
friend-frontend/         FINAL frontend (plain HTML/CSS/JS), served by the backend
backend/                 Node.js + Express API, SQLite database, tests, API checker
```

There is **one server to run**: the backend also serves the frontend.

---

## 1. Run it on Windows (VS Code)

**One-time: install Node.js 22.13 or newer** (the current LTS from <https://nodejs.org> works). In VS Code's terminal:

```
node -v
```

It must print `v22.13.0` or higher.

**Steps**

1. In VS Code: **File → Open Folder…** and choose the `Fruit-Quality-Transparency-System` folder.
2. Open a terminal: **Terminal → New Terminal** (PowerShell is fine), then:
   ```
   cd backend
   ```
3. Install the packages (once):
   ```
   npm install
   ```
4. Create your private settings file and open it:
   ```
   copy .env.example .env
   notepad .env
   ```
5. In Notepad, replace the placeholder on the `FRUIT_RIPENESS_API_URL=` line with your friend's current API address, for example:
   ```
   FRUIT_RIPENESS_API_URL=https://your-friends-address.trycloudflare.com
   ```
   Use the **base address only**, nothing after `.com` (no `/predict`, no `/health`). Save and close Notepad.
6. **Check that the real model API answers** (see section 2). Do this before starting the app.
7. Start the app:
   ```
   npm start
   ```
8. Open **<http://localhost:3000>**. Keep that terminal open; press **Ctrl + C** to stop.

There is no separate frontend command. Do **not** use "Live Server": it bypasses the backend, so login and data would not work.

> **If PowerShell says "running scripts is disabled"** when you type `npm`: open a **Command Prompt** terminal instead (the **+ ▾** menu next to the terminal tab), or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once and answer `Y`.

### Demo accounts (created on the first run, on an empty database)

Password for all: `Verdant@123`

| Role     | Login ID                 | Notes |
|----------|--------------------------|-------|
| Customer | `demo`                   | Ripeness predictions, QR scanning, reviews |
| Retailer | `harvest`, `dailybasket` | `harvest` owns FR-1001 (Banana), `dailybasket` owns FR-1002 (Mango) |
| Farmer   | `greenvalley`, `sunrise` | Green Valley sees FR-1001, Sunrise sees FR-1002 |

You can also use **Sign up**. To start again from scratch, stop the server and delete the `backend\data` folder.

> If you ran an earlier version, your database is kept. The old demo "Apple" batch (FR-1001) is converted to Banana automatically on startup, only if you never edited it. Nothing else is touched.

---

## 2. Test the real AI API (Mango and Banana)

The model runs on your friend's Google Colab. **It was never reachable from the environment where this project was built, so it has not been verified there. You must check it on your own machine.**

**Step A: is it online?**

```
cd backend
npm run check-api
```

Expected: `GET /health -> HTTP 200 {"status":"up"}` and `✓ API is reachable.`

**Step B: a real prediction.** Use any clear photo of one mango or one banana:

```
node scripts\check-api.js mango  C:\Users\You\Pictures\mango.jpg
node scripts\check-api.js banana C:\Users\You\Pictures\banana.jpg
```

The script uses the same address and request format as the app and prints exactly what the model answered. Nothing is invented.

**Step C: through the app.** Start the app, sign in as `demo`, and in the **Customer portal → Ripeness** card choose *Mango* or *Banana*, upload the photo and press **Analyse**. The status line above the card should say the service is online.

If a check fails, see Troubleshooting (section 9).

### When your friend restarts Colab (the URL changes)

The Colab/Cloudflare address is temporary. Whenever it changes:

1. Open `backend\.env`.
2. Replace the address on the `FRUIT_RIPENESS_API_URL=` line and **save**.
3. That's it. The backend notices the saved file, so no restart is needed.

The address lives in **one place only: `backend/.env`**. It is never in the web page's code. The browser talks only to your backend (`/api/ripeness`), which forwards the request. That keeps the URL private, avoids CORS problems, lets only signed-in customers use the model, and lets results be saved. `.env` is listed in `.gitignore` and is **not** in the project ZIP; `.env.example` holds only a placeholder. (The older name `RIPENESS_API_URL` still works if you already used it.)

---

## 3. How the ripeness prediction works

1. The customer picks **Mango** or **Banana**, chooses a JPG/PNG (max 8 MB) and sees a preview. Other file types and empty/corrupt files are rejected.
2. The browser resizes it (longest side at most 800 px, never enlarged), fills transparent PNG areas with white, and converts it to JPEG (quality 0.9), named `photo.jpg`.
3. The backend validates it again (really a JPG/PNG; fruit is `mango`/`banana`) and calls `POST {API}/predict` with fields `image` and lowercase `fruit`, waiting up to 55 s.
4. The result is shown by the JSON `status` field (not the HTTP code):

| status | What the user sees |
|---|---|
| `ok` | Fruit, ripeness stage, **"About X °Brix"**, the model's sweetness label and message exactly as written, plus a note that this is a photo estimate, not a lab measurement. |
| `possibly_spoiled` | Warning style, the message exactly as written, **no Brix**. |
| `not_sure` | The message exactly as written and **Try another image**. |
| `error` | The message exactly as written and **Choose another image**. |
| service unreachable | "The service is unavailable right now. Please try again later." with **Try again**. |

- Sweetness labels are **not hardcoded**; whatever the model returns is shown. The model's `confidence` is stored but **never shown** (it is not accuracy).
- The UI repeats the developers' reported **test-set** accuracy (about 91% mango, about 70% banana) as test results, not a guarantee, and warns that the service does not check the fruit matches the photo.
- Saved in the table `ripeness_predictions` (**photos are not stored**): user, fruit, status, stage, Brix, sweetness label, confidence, message, optional batch, a hash of the image, timestamp. `error` answers are not saved, and an identical photo with the identical result is not saved twice.
- A `possibly_spoiled` answer from the model also shows a warning banner above the result. There is **no simulated or random AI** anywhere.

---

## 4. QR labels: retailer and customer

### Retailer: make a label
1. Sign in as a retailer (`harvest`). In the batch table, press **QR** on a batch row (or **View → QR**).
2. The label shows the batch's Fruit ID and the exact link inside the QR. Press **Download QR** (a PNG with a white margin, named like `FR-1001-QR.png`) or **Print label**.
3. Every batch has its own Fruit ID, so every batch gets a different QR.

### Customer: scan a label
Customer portal → **Scan a quality label**:
- **Open camera scanner**: allow the camera when the browser asks. The report opens automatically; the customer never types an ID. Press **Stop camera** to close it.
- **Scan from a QR image**: choose a saved or photographed QR picture (PNG/JPG). Useful if there is no camera or permission was denied.
- Typing a Fruit ID is still possible as a fallback.
- A QR that is not a Verdant label shows "This QR code is not a Verdant batch label." An unknown or deleted batch shows "We could not find a batch with that ID."

Opening a label's link without signing in (for example with a phone's normal camera) shows the **public report** in a pop-up, with an option to sign in as a customer to leave a review.

### What the report shows
Fruit, variety, Fruit ID, batch number, farmer/supplier, retailer, grade, freshness, packaging date, shelf life, storage temperature, average Brix with the individual inspection readings, and customer reviews for that batch. It **never** shows prices, profit, or account data. A photo-based ripeness estimate is **not** part of a batch report (customers' own predictions are private to them and are not attached to batches publicly).

### Scanning with a phone
The QR contains a web address. If it says `localhost`, only that computer can open it. For phones:

1. Put the computer and phone on the same Wi-Fi. Find the computer's IPv4 address: run `ipconfig` and read **IPv4 Address** (e.g. `192.168.1.20`).
2. In `backend\.env` set `PUBLIC_BASE_URL=http://192.168.1.20:3000` and restart the server (`Ctrl + C`, then `npm start`). If Windows Firewall asks, allow Node.js on private networks.
3. Generate the QR again (old ones still contain the old address).
4. Scan with the phone's normal camera app. Note: the **in-app camera scanner** needs `https://` or `localhost`, so on a phone over plain `http://` use the phone's own camera app, or open the page on the computer.

---

## 5. The rest of the app

- **Retailer** creates/edits/deletes batches; Fruit IDs (`FR-1003`, …) are assigned by the server; average Brix is computed on the server. A retailer only sees their own batches.
- **Farmer** sees batches whose *Supplier / Farmer name* matches their registered name (case-insensitive), with price, profit/kg, margin and total profit. Register with your exact farm name.
- Passwords are bcrypt-hashed; sessions use an httpOnly cookie; input is validated on the server; roles and ownership are enforced on the server; a strict Content-Security-Policy is set. QR libraries are bundled locally in `friend-frontend/vendor/`.
- If two retailers use the same batch number, typing just the batch number is ambiguous, and the app asks for the Fruit ID. QR labels always use the Fruit ID, so they are never ambiguous.

**Not implemented** (they never existed in this project, so none were faked): expiry-date or remaining-shelf-life prediction (shelf life is a text field the retailer types), automatic quality grading (the retailer chooses the grade), and showing AI ripeness on a batch report.

---

## 6. API overview

All routes are under `/api` and return JSON.

| Method & path | Who | What |
|---|---|---|
| `POST /auth/register`, `/auth/login`, `/auth/logout`; `GET /auth/me` | anyone | Accounts and session |
| `GET/POST /batches`, `PUT/DELETE /batches/:id` | retailer (own) / farmer (read) | Batches |
| `GET /public/batches/:idOrBatchNo` | anyone | Public quality report (no prices) |
| `GET /config` | anyone | Public QR base address only (never the model URL) |
| `GET /reviews`, `POST /reviews` | anyone / customer | Reviews |
| `GET /farmers` | retailer | Farmer name suggestions |
| `POST /ripeness` | customer | Mango/banana prediction (fields `image`, `fruit`, optional `batch`) |
| `GET /ripeness/health` | customer | Is the model API reachable? |
| `GET /ripeness` | customer | Your saved predictions |

## 7. Tests

```
cd backend
npm test
```

28 automated tests (accounts, roles, batches, privacy, reviews, public report, QR/duplicate/deleted-batch cases, and the whole ripeness proxy). **The ripeness tests talk to a local stand-in that imitates the documented API; they check this project's code, not your friend's model.** Real-model checking is `npm run check-api` (section 2). Other helper commands: `npm run backup-db` (safe database copy).

## 8. Settings (`backend/.env`)

See `backend/.env.example` (every line explained). Main ones: `FRUIT_RIPENESS_API_URL`, `PUBLIC_BASE_URL`, `PORT`, `JWT_SECRET`, `SEED_DEMO`, `DB_PATH`/`DATA_DIR`, `TRUST_PROXY`.

## 9. Troubleshooting

| Problem | What to do |
|---|---|
| `npm` is not recognised | Install Node.js 22.13+ and reopen VS Code. |
| "running scripts is disabled" | Use Command Prompt, or `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |
| `npm install` fails | Check `node -v` is 22.13+. Delete `node_modules` and retry. |
| Port 3000 already in use | Set `PORT=3001` in `.env` and open `http://localhost:3001`. |
| Customer card says the service is not set up | `FRUIT_RIPENESS_API_URL` is missing or still the placeholder in `backend\.env`. |
| `check-api` says it could not reach the API (ENOTFOUND, timeout) | Colab is stopped or the address changed. Ask your friend for the new address, put it in `.env`. |
| "The service is unavailable right now" | Same as above, or the notebook is busy. Run `npm run check-api`. |
| "The prediction took too long" | The model may be starting up. Wait a minute and try again. |
| Camera does not open | Allow camera access (lock icon in the address bar) and open the app as `http://localhost:3000`. Otherwise use **Scan from a QR image**. |
| Phone cannot open the QR | Set `PUBLIC_BASE_URL` (section 4) and generate the QR again. |
| "This QR code is not a Verdant batch label" | The code was made by something else. Print a new one from the retailer page. |
| "We could not find a batch with that ID" | The batch was deleted or the ID is wrong. |
| Changed `.env` but nothing happens | The URL reloads on its own; other settings (like `PORT`) need a restart. |

## 10. Deployment

See **DEPLOYMENT.md** for the full guide (architecture, persistent SQLite disk and backups, environment variables, updating the Cloudflare address on a deployed site, QR codes after deployment, a post-deploy checklist). **The site has not been deployed yet**; that needs your hosting account and your decisions, listed at the end of that file. Short version: one service serves frontend and backend; SQLite needs a persistent disk (otherwise data is lost on restart); AI predictions work only while your friend's Colab and tunnel are running, but everything else keeps working without them.

---

## 11. Known limitations

- Image-based estimates only; the banana model is weaker (≈70% reported test accuracy).
- No password reset or email verification; no admin role.
- Node's built-in `node:sqlite` is still marked experimental in Node 22 (the app hides that one warning).
- Google Fonts and the login background photo load from the internet (cosmetic only).
