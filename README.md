# LGU Asuncion Year-End Party 2026: Gate Pass Scanner

QR gate passes for the Year-End Party (Friday, December 18, 2026, 5:00 PM, Asuncion Cultural and Sports Center).
It runs on **Vercel**, and a **Google Sheet** holds the guest list and every scan.

- **Scan** (gate marshals): a phone camera or a USB/Bluetooth handheld scanner reads the pass. The screen turns
  **green "Welcome!"** for a first entry, **yellow "Already scanned"** (with the time and gate of the first entry) for a reused code,
  or **red "Invalid pass"** for a fake, altered or unknown code. Each result also gives a sound and a vibration.
- **Gate log**: shows live totals and every scan from all gates. You can download it as a CSV file.
- **Guests & passes** (MHRMO / admin): add guests one at a time or paste/import a CSV, then save each pass as an image
  (to send by Messenger or email) or print them on A4.

Each QR code holds a pass number and a signature, for example `ASN26-0007-K3J9XQ2M7P`. The signature is made on the server with
`PASS_SECRET`, so nobody can create a working code by hand. Duplicates are checked against the **Scans** tab, so all gates
share one record.

## 1. Create the Google Sheet

1. Create a blank Google Sheet, for example *YEP 2026 Gate Passes*.
2. Copy its id from the URL: `https://docs.google.com/spreadsheets/d/`**`THIS_PART`**`/edit`.
3. The app creates the **Guests** and **Scans** tabs and their header rows the first time it runs.

## 2. Create a Google service account

1. Go to <https://console.cloud.google.com/> and create or select a project.
2. Under **APIs & Services → Library**, enable the **Google Sheets API**.
3. Under **APIs & Services → Credentials → Create credentials → Service account**, create the account. It needs no roles.
4. Open the service account, go to **Keys → Add key → JSON**, and download the file.
5. In the Google Sheet, click **Share**, add the service account email (`…@….iam.gserviceaccount.com`) as **Editor**, and uncheck "Notify".

## 3. Deploy to Vercel

Push this folder to a GitHub repository, then in Vercel choose **Add New → Project** and import it. Leave **Framework preset** set to *Other*.
You can also deploy from a terminal:

```bash
npm i -g vercel
```

```bash
vercel --prod
```

In **Project → Settings → Environment Variables**, add the following (see `.env.example`):

| Variable | Value |
|---|---|
| `GOOGLE_SHEET_ID` | the id from step 1 |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | `client_email` from the JSON key |
| `GOOGLE_PRIVATE_KEY` | `private_key` from the JSON key, including the BEGIN/END lines |
| `PASS_SECRET` | a long random string. **Do not change it after passes are sent**, or every pass becomes invalid. |
| `GATE_PIN` | PIN for gate marshals (scan and log only) |
| `ADMIN_PIN` | PIN for MHRMO and admins (adds the Guests & passes tab) |

Redeploy after you save the variables. The site must open over **https** (Vercel does this by default) for phone cameras to work.

## 4. On the event day

1. Each marshal opens the site on a phone, enters the gate name (*Main Gate*, *VIP Gate* and so on) and the gate PIN, then taps **Start camera**.
2. A handheld scanner works as a keyboard: click into the *Handheld scanner or typed code* box and scan.
3. A green result closes on its own after 3.5 seconds. Yellow and red results stay on screen until the marshal taps **Scan next**.
4. The Google Sheet fills in live, so the MHRMO can watch the **Scans** tab or the **Gate log** page.

The site needs internet access to check each code. If the signal at the venue is weak, use a pocket Wi-Fi.

## Local preview

```bash
npm install
```

```bash
npm run dev
```

The preview opens at <http://localhost:3000>. Without Google variables it uses a temporary in-memory sheet, and any PIN works.

`npm test` checks the scan logic: first entry, repeat scan, tampered code, foreign QR and a pass that is not on the list.

## Files

```
api/scan.js      POST  verify a code and record the scan
api/guests.js    GET/POST  guest list (admin PIN)
api/log.js       GET   totals and recent scans
api/session.js   GET   check a PIN
lib/core.js      signing, duplicate detection, summaries
lib/sheets.js    Google Sheets access (service account)
public/          scanner app (seal, letterhead, QR libraries are bundled)
```
