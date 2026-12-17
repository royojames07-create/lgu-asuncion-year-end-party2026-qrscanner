# LGU Asuncion Year-End Party 2026: Gate Pass Scanner

QR gate passes for the Year-End Party (Friday, December 18, 2026, 5:00 PM, Asuncion Cultural and Sports Center).
It runs on **Vercel**, and a **Neon Postgres** database holds the guest list and every scan.

- **Scan** (gate marshals): a phone camera or a USB/Bluetooth handheld scanner reads the pass. The screen turns
  **green "Welcome!"** for a first entry, **yellow "Already scanned"** (with the time and gate of the first entry) for a reused code,
  or **red "Invalid pass"** for a fake, altered or unknown code. Each result also gives a sound and a vibration.
- **Gate log**: shows live totals and every scan from all gates. You can download it as a CSV file.
- **Guests & passes** (MHRMO / admin): add guests one at a time or paste/import a CSV, then save each pass as an image
  (to send by Messenger or email) or print them, 4 passes per page (A4 or short bond; print at 100% scale and cut along the grey lines).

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
3. A green result closes on its own after 1.8 seconds. Yellow and red results stay on screen until the marshal taps **Scan next**.
4. The MHRMO can watch every gate live on the **Gate log** page and download it as CSV.

### If the internet drops

Each phone keeps a copy of the guest list, so scanning goes on without a signal. The pill next to the gate name shows **Offline · N to sync**, and the result screen says it was checked on the phone.

- Before the gates open, sign in on every phone **while online** so it saves the list. Add or delete guests before that, or let the phones sit online for 2 minutes afterwards to pick up the changes.
- While offline, a phone knows only its own scans. If the same pass is shown at two gates that are both offline, both may let it in.
- When the signal is back, the phone sends its scans with their real times. If a pass it let in had already been used at another gate, the entry turns into **Used at another gate** and a notice appears.
- A phone that reloads the page while offline still opens the scanner.

A pocket Wi-Fi at the venue is still the best setup.

## Preparing the passes

- **Add many at once** shows a review before anything is created. Names already on the list, or repeated in the file, are listed; **Create N passes, skip duplicates** leaves them out. Name checks ignore capitals, accents (Ñ = N), punctuation, word order and titles such as HON., ATTY. and DR.
- **Find duplicates** filters the guest list to names that appear more than once, so the extra passes can be deleted.
- **Pass images (.zip)** saves one PNG per guest, in one folder per office (for example `SB MEMBERS/0002 - ALMEDA, HON. ALVIN.png`), ready to send to each office. It saves the selected guests, or everyone if none are selected. Each image is about 250 KB, so a full list of 1000 is about 250 MB: do that one on a computer, not a phone.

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
api/guests.js    GET/POST/PATCH/DELETE  guest list (admin PIN)
api/log.js       GET   totals and recent scans
api/session.js   GET   open a gate session (admin PIN optional)
api/roster.js    GET   offline copy of the list (hashed codes only)
lib/core.js      signing, duplicate detection, summaries
lib/db.js        Neon Postgres access and table setup
public/          scanner app (HRMO logo, QR and zip libraries are bundled)
public/sw.js     keeps the app usable offline
```

## Install on iPhone or Android

The scanner installs from the browser; no App Store is needed.

- **iPhone / iPad:** open the site in **Safari**, tap **Share**, then **Add to Home Screen**, then **Add**.
- **Android:** open the site in **Chrome**, tap **⋮**, then **Add to Home screen** (or **Install app**).

It opens full screen from the **YEP Gate Pass** icon, keeps the gate name, and still opens without a signal once it has been opened online.

## Wristbands

**Guests & passes → Wristbands** opens a printable wristband sheet (`/wristband.html`): the standard 254 × 25.4 mm (10 × 1 in) size, 7 per A4 or short bond sheet in landscape, numbered 0001 upwards so you can count how many were given out. Set the first number and how many, then **Print** (landscape, 100% scale, background graphics on). **Download design (.svg)** gives an unnumbered band for a print shop (Tyvek).
