# LGU Asuncion Year-End Party 2026: Gate Pass Scanner

QR gate passes for the Year-End Party (Friday, December 18, 2026, 5:00 PM, Asuncion Cultural and Sports Center).
It runs on **Vercel**, and a **Neon Postgres** database holds the guest list and every scan.

- **Scan** (gate marshals): a phone camera or a USB/Bluetooth handheld scanner reads the pass. The screen turns
  **green "Welcome!"** for a first entry, **yellow "Already scanned"** (with the time and gate of the first entry) for a reused code,
  or **red "Invalid pass"** for a fake, altered or unknown code. Each result also gives a sound and a vibration.
- **Gate log**: shows live totals and every scan from all gates. You can download it as a CSV file.
- **Guests & passes** (MHRMO / admin): add guests one at a time or paste/import a CSV, then save each pass as an image
  (to send by Messenger or email) or print them on A4.

Each QR code holds a pass number and a signature, for example `ASN26-0007-K3J9XQ2M7P`. The signature is made on the server with
`PASS_SECRET`, so nobody can create a working code by hand. All gates share one database. A unique index allows only one
admission per pass, so even two gates scanning the same pass at the same instant cannot both let it in.

## 1. Deploy to Vercel

Import the GitHub repository in Vercel (**Add New → Project**) and leave **Framework preset** set to *Other*.

## 2. Connect a Neon database

1. In the Vercel project, open the **Storage** tab, choose **Create Database → Neon (Serverless Postgres)**, pick the free plan
   and the **Singapore** region (closest to Davao), and connect it to the project.
   This adds `DATABASE_URL` to the project's environment variables for you.
   - If you already have a Neon account, you can instead copy the connection string from the Neon console
     (**Connect → Connection string**) and add it as `DATABASE_URL` yourself.
2. You don't need to run any SQL. The app creates the `guests` and `scans` tables the first time it runs.

## 3. Add the remaining settings

In **Project → Settings → Environment Variables**, add the following (see `.env.example`):

| Variable | Value |
|---|---|
| `DATABASE_URL` | added by the Neon integration in step 2 |
| `PASS_SECRET` | a long random string. **Do not change it after passes are sent**, or every pass becomes invalid. |
| `ADMIN_PIN` | PIN for MHRMO and admins. It unlocks the Guests & passes tab. Gate marshals need no PIN. |

Then open the latest deployment and click **Redeploy**, because new variables only reach deployments made after they are saved.
The site must open over **https** (Vercel does this by default) for phone cameras to work.

To view the data directly, open the Neon console's **Tables** view, or run SQL there, for example:

```sql
SELECT at AT TIME ZONE 'Asia/Manila' AS time, pass_id, name, gate, result FROM scans ORDER BY id DESC;
```

### Speed

`vercel.json` runs the server functions in Singapore (`sin1`), the Vercel region closest to Davao.
Keep the Neon database in Singapore too (`aws-ap-southeast-1`). The **Gate log** page shows both locations at the bottom,
for example *Server: sin1 · Database: ap-southeast-1*, and every scan result shows how long the check took.
If the database is in another region, create a new Neon database in Singapore before the event and import the guest list again.

## 4. On the event day

1. Each marshal opens the site on a phone, enters the gate name (*Main Gate*, *VIP Gate* and so on), leaves the PIN blank, then taps **Start camera**.
   Anyone with the link can open the scanner and the gate log, so share the link only with the marshals.
2. A handheld scanner works as a keyboard: click into the *Handheld scanner or typed code* box and scan.
3. A green result closes on its own after 3.5 seconds. Yellow and red results stay on screen until the marshal taps **Scan next**.
4. The MHRMO can watch every gate live on the **Gate log** page and download it as CSV.

The site needs internet access to check each code. If the signal at the venue is weak, use a pocket Wi-Fi.

## Local preview

```bash
npm install
```

```bash
npm run dev
```

The preview opens at <http://localhost:3000>. Without `DATABASE_URL` it uses a temporary in-memory Postgres (PGlite), and any admin PIN works.

`npm test` checks the scan logic: first entry, repeat scan, tampered code, foreign QR, a pass that is not on the list, and two gates scanning one pass at once.

## Files

```
api/scan.js      POST  verify a code and record the scan
api/guests.js    GET/POST  guest list (admin PIN)
api/log.js       GET   totals and recent scans
api/session.js   GET   open a gate session (admin PIN optional)
lib/core.js      signing, duplicate detection, summaries
lib/db.js        Neon Postgres access and table setup
public/          scanner app (HRMO logo and QR libraries are bundled)
```
