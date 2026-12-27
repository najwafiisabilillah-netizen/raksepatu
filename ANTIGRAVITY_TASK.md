# TASK FOR ANTIGRAVITY — READ ALL SOURCE FILES FIRST

You are working in this repository. The project is **Smart Shoe Care**. The user already supplied three original files in `legacy/`; these are the source of truth for existing product behavior. Read all three completely before editing:
1. `legacy/index.html`
2. `legacy/code.gs`
3. `legacy/kopian_bener2.ino`

## Goal
Finish migrating the existing Google Apps Script + HTML + ESP32 system into:
- Frontend: Next.js (App Router) hosted on Vercel.
- Database: Supabase PostgreSQL.
- Backend: Next.js Route Handlers; all Supabase service-role operations stay server-side.
- Device: ESP32 continues using HTTPS polling and JSON POST. No Firebase and no Google Apps Script dependency after migration.

## Critical instructions
- Do not redesign the product from scratch or discard existing features.
- Preserve the original Indonesian labels, flow, visual identity, and responsive layout from `legacy/index.html`.
- Preserve and port business rules from `legacy/code.gs`; do not silently change token behavior, rack logic, status freshness, command acknowledgements, logging cadence, or validation.
- `google.script.run` and `HtmlService` do not work on Vercel. Replace every browser call with `fetch()` to Next.js API routes.
- Keep secrets out of browser code. Never expose `SUPABASE_SERVICE_ROLE_KEY`.
- Use the supplied `supabase/schema.sql` as the initial schema, then make additive migrations if required.
- Keep the firmware's safe defaults: all relays OFF at boot, outputs OFF if door is open / sensor invalid / lock is not secure. UV-C must remain fail-closed until a real independent physical interlock is installed and verified. Never weaken safety to make the UI look functional.
- Do not claim that hardware is safe based on dashboard state alone.
- Do not introduce mock/live-looking data. Empty states must be explicit.
- The only initially configured physical device is `RAK-01`. The original welcome page visually displays 50 lockers, but the original backend's active rack allowlist is RAK-01, RAK-02, RAK-03 and only RAK-01 has firmware. Keep unconfigured racks visibly unavailable. Do not imply all 50 racks have ESP32 devices.

## Existing device contract to preserve
The uploaded ESP32 sends POST JSON:
```json
{
  "token":"DEVICE_TOKEN",
  "type":"status",
  "rackId":"RAK-01",
  "temperature":31.2,
  "humidity":65.4,
  "doorClosed":true,
  "locked":true,
  "drying":true,
  "uv":false,
  "uvInterlockReady":false,
  "shoeDry":false,
  "dryElapsed":120,
  "dryEta":12,
  "mode":"DRY"
}
```
It sends ACK JSON with `type:"ack"`, `rackId`, `commandId`, and token. It polls:
`GET /api/device?action=state&token=DEVICE_TOKEN&rackId=RAK-01`
The response must include:
`success`, `unlockRequested`, `lockRequested`, `modeRequested`, `setMode`, `commandId`.
The existing firmware checks for `"success":true`.

## Implement / verify all of these
1. **Welcome / rack selection:** preserve the original welcome screen and rack tiles. Derive online state from recent `rack_status.updated_at` (180-second timeout). Only configured devices can be selectable. Make the configured rack list a single source of truth.
2. **Dashboard:** preserve temperature, humidity, mode, ESP online/offline, drying status, shoe dry status, elapsed time, ETA, door sensor, servo lock, UV status, interlock state, and warning text.
3. **Mode control:** DRY and STORE queue MODE commands and wait for device ACK/state updates.
4. **Door access:** issue one-time 8-character token; validate token server-side; consume token atomically once; queue UNLOCK; LOCK command must be queued; show pending/acknowledged/error state. Prevent duplicate submissions/race conditions.
5. **Humidity graph:** query real history for selected rack, sort chronologically, show empty state; keep one-minute sampling cadence and event-change logging where practical.
6. **Voice/audio:** inspect original `index.html` voice and `getAudioSambutan` behavior. Port browser speech synthesis where possible. If original Apps Script-generated audio has no actual audio asset in source, do not fabricate it; document the limitation and retain speech synthesis as fallback.
7. **Rack selector:** keep RAK-01 as the only physically connected device unless user configures more. RAK-02/03 may be represented as unconfigured/offline. No false green availability.
8. **API validation:** validate rack IDs, sensor ranges, command types, token length, and device secret. Use safe errors; never return secrets.
9. **Security:** add Supabase Auth for dashboard access before production public use. Protect mutation routes with authenticated session/authorization; rate-limit token and command operations. Keep device auth separate. Apply RLS. Do not put service role key in client bundle.
10. **Firmware migration:** update a copy of the `.ino` so `SCRIPT_URL` points to `/api/device` on Vercel and token is a placeholder matching `DEVICE_TOKEN`. Keep the existing payload format and polling. Do not overwrite `legacy/kopian_bener2.ino`; create `firmware/smart_shoe_care_vercel.ino`. Add `heaterElapsed` only if you implement accurate runtime accounting. Ensure JSON encoding and HTTPS redirect behavior are correct for Vercel.
11. **Testing:** add a `TESTING.md` with Supabase setup, local run, device POST/GET test commands, token workflow, command ACK workflow, deployment checklist. Run `npm run build`, fix TypeScript/build errors. Do not say deployment succeeded; user must deploy through their own accounts.
12. **Deliverable:** leave a coherent repository that opens in Antigravity, with README updated and no references to Google Apps Script as a runtime dependency (legacy source may remain for reference).

## Definition of done
- `npm run build` passes.
- All original key dashboard features have been ported.
- No secret is committed.
- Device API contract matches the uploaded ESP32 firmware.
- UV-C safety is not weakened.
- Clearly document what still requires the user's Supabase/Vercel credentials and physical-device testing.
