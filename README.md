# Smart Shoe Care — Antigravity + Supabase + Vercel

Starter project based on the three uploaded source files:
- `legacy/index.html`: original Smart Shoe Care interface and browser logic.
- `legacy/code.gs`: current Google Apps Script data model, commands, token flow and chart logging.
- `legacy/kopian_bener2.ino`: current ESP32 firmware and HTTP payload contract.

A Next.js + Supabase server-side starter is included. The dashboard is a functional migration baseline; ask Antigravity to bring the original HTML's complete UI/UX and all existing interactions across rather than dropping features.

## 1. Open in Antigravity
1. Extract this ZIP.
2. In Antigravity choose **Open Folder** and select the extracted `smart-shoe-care-vercel` folder.
3. Give Antigravity the full task in `ANTIGRAVITY_TASK.md` (included in this folder).
4. Do not paste credentials into chat or commit `.env.local`.

## 2. Create Supabase database
1. Create a Supabase project.
2. Open **SQL Editor** and run all of `supabase/schema.sql`.
3. In Project Settings → API, copy Project URL, anon/public key, and service_role/secret key.
4. Copy `.env.example` to `.env.local`, then fill:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `DEVICE_TOKEN` (create a long random secret; use same value in ESP32 firmware).
5. Keep service role key server-only. Never expose it in client code, HTML, or public environment variables.

## 3. Run locally
```bash
npm install
npm run dev
```
Open http://localhost:3000. Deploy only after Antigravity finishes the requested migration and tests.

## 4. Deploy to Vercel
1. Push the project to a private GitHub repository.
2. In Vercel → Add New → Project → import the repository.
3. Framework should be detected as Next.js.
4. Add all four environment variables from `.env.local` in Vercel Project Settings → Environment Variables (Production, Preview as needed).
5. Deploy. After every environment-variable change, redeploy.
6. Copy the deployed domain, e.g. `https://your-project.vercel.app`.

## 5. ESP32 endpoint migration
The current `.ino` still points at Google Apps Script. Replace:
```cpp
const char* SCRIPT_URL = "https://script.google.com/macros/s/.../exec";
const char* TOKEN = "SMARTSHOE2026";
```
with your Vercel endpoint and the exact same `DEVICE_TOKEN` value:
```cpp
const char* SCRIPT_URL = "https://YOUR-VERCEL-DOMAIN.vercel.app/api/device";
const char* TOKEN = "YOUR_DEVICE_TOKEN";
```
The existing firmware GET state request and POST status/ack JSON shapes are deliberately supported by `app/api/device/route.ts`. Test with one ESP32 / RAK-01 first. Do not register RAK-02/03 as live until separate ESP32 devices are configured with unique rack IDs.

## 6. Important security and hardware notes
- `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS. It is used only in server routes; never prefix it with `NEXT_PUBLIC_`.
- This starter's dashboard routes are not yet protected by user login. Add Supabase Auth before making the dashboard public or using it for real access control. Device endpoint uses a separate shared secret.
- CORS is not required for same-origin dashboard requests. ESP32 calls the Vercel API over HTTPS.
- Vercel serverless routes should not be treated as a permanent WebSocket connection. The current ESP32 polling model is compatible.
- UV-C is hazardous. Keep the firmware's fail-safe interlock and hardware-level independent door cut-off. Do not rely on a website or a software flag as the only UV-C safety mechanism.
- Validate door/servo behavior and relay polarity with loads disconnected before any mains/UV-C testing.
- `heater_elapsed` is supported in the database, but current uploaded firmware sends it as zero/not included. Ask Antigravity to calculate and transmit actual heater runtime only if the device logic can measure it correctly.

## API routes
- `POST /api/device`: ESP32 status or ACK; requires `token` in body or `x-device-token` header.
- `GET /api/device?action=state&token=...&rackId=RAK-01`: ESP32 command polling.
- `GET /api/dashboard/RAK-01`: dashboard status + humidity history + active token metadata.
- `POST /api/token`: create one-time token.
- `POST /api/command`: queue UNLOCK / LOCK / MODE command.

## Scope / known next tasks
- Original HTML uses `google.script.run`, which does not exist on Vercel. It must be converted to fetch the Next.js API routes.
- The initial Next.js dashboard is a working foundation, not a pixel-perfect port of the original page. The included Antigravity task asks it to preserve the original design and behavior, including welcome/rack selection, voice, charts, token access, and monitoring.
- Before public deployment, implement Supabase Auth + authorization policies for dashboard users and rate limits on token/command endpoints.
