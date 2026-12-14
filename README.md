# KCL Activity Checklist WhatsApp Bot — v1

This is a Google Apps Script project bound to a single Google Sheet. It reminds employees on
WhatsApp before each shift deadline. Everyone fills their checklist on one shared mobile web page:
they type their employee ID and confirm their name, and their own checklist loads. Each
submission is scored on time, late or not submitted, and the managers get a summary after every
shift. There is no AI, no server and no polling.

## Files

| File | What it does |
|---|---|
| `appsscript.json` | Manifest: Asia/Kolkata, V8, web app open to anyone (no Google login) |
| `Config.gs` | Constants, Config tab reader, Script Property helpers, sheet read/write by header name |
| `Seed.gs` | `seedFromCsv()`, `createAllTabs()`, `buildSetupGaps()` |
| `Schedule.gs` | `installTriggers()`, `scheduleToday()`, `safetyNet()`, `removeAllTriggers()` |
| `Messaging.gs` | `sendWhatsApp_()`, the meta / aisensy / wati adapters, template parameter builders |
| `Handlers.gs` | `sendReminders`, `sendFollowups`, `sendSummary` |
| `WebApp.gs` | `doGet`, `doPost`, ID lookup, `verifyUser_` auth hook, rate guard, the submission upsert |
| `Scoring.gs` | Pure functions: dates, shift resolution, task resolution, scoring |
| `Page.html` / `Confirm.html` | The mobile checklist page and the confirmation page |
| `Tests.gs` | `runAllTests()` |
| `TEMPLATES.md` | The four Meta template bodies |
| `data/*.csv` | The client seed data (upload these to Drive; see below) |

## Script Properties

Set these under Project Settings → Script Properties. Never put the values in code, comments or this file.

| Property | Required | Example value | Notes |
|---|---|---|---|
| `SEED_FOLDER_ID` | for seeding | `1AbCdEfGhIjKlMnOpQrStUvWxYz012345` | Drive folder holding the four CSVs (the id from the folder's URL) |
| `WA_TOKEN` | to send for real | *(Meta permanent system-user token)* | Not needed while `dry_run` is TRUE |
| `WA_PHONE_NUMBER_ID` | to send for real | `123456789012345` | From Meta WhatsApp Manager → API setup |
| `WA_PROVIDER` | optional | `meta` | Overrides Config `wa_provider` |
| `WA_API_BASE` | wati only | `https://live-server-XXXX.wati.io` | |

## Setup, in order

1. Create a new Google Sheet. Open **Extensions → Apps Script**.
2. Create each `.gs` and `.html` file with the same name, and paste the contents in. Under
   Project Settings, tick *Show "appsscript.json"* and paste that file too.
3. Upload `data/employees.csv`, `checklists.csv`, `managers.csv` and `shifts.csv` to one Drive
   folder. Set `SEED_FOLDER_ID` to that folder's id.
4. Run `seedFromCsv` and accept the permission prompts. This creates every tab, loads the data
   and writes **Setup Gaps**.
5. **Deploy → New deployment → Web app**. Set *Execute as* to **Me** and *Who has access* to
   **Anyone**. Paste the one `/exec` URL into Config → `webapp_url`. This is the link you share
   with all staff and put in the templates (TEMPLATES.md). `<url>?e=<employee_id>` pre-fills the ID.
6. Check that Config → `dry_run` is `TRUE`.
7. Run `runAllTests`. It should log `14 / 14 tests passed`.
8. Do a dry-run day by hand:
   - Run `sendReminders("General", "<today yyyy-MM-dd>")` from the editor.
   - Open the `/exec` URL on a phone, type a General-shift employee ID (for example a Stores
     assistant), confirm the name and submit.
   - Run `sendFollowups("General", "<today>")`, then `sendSummary("General", "<today>")`.
   - Check Submissions, Task Details, Message Log and Trigger Log.
9. Run `installTriggers`. It creates the ~00:30 and ~01:00 daily triggers and plants the rest
   of today. Trigger Log shows what was planted.
10. Go live: get the four templates approved (TEMPLATES.md) and set `WA_TOKEN` and
    `WA_PHONE_NUMBER_ID`. Then set Config `dry_run` to `FALSE`.

Running the handlers by hand: `sendReminders("C")` with no date uses the current shift date.
At 06:15, that is yesterday for C shift.

## How it behaves

- **Schedule.** At ~00:30, `scheduleToday` deletes yesterday's one-off triggers. It then plants
  `.at()` triggers for each shift's `reminder_at`, `followup_at` and `summary_at` that fall
  today: 12 on a full day. Each trigger's `{shift, shiftDate}` is stored as Script Property
  `RUN_<triggerUid>`. C shift's 06:00 events carry the previous day's date. A shift whose
  start date is a holiday, or not in its `days`, is skipped. At ~01:00, `safetyNet` re-runs
  the scheduler only if Trigger Log has no `scheduleToday` row for today.
- **Shift.** Rotating employees use `current_shift` (A/B/C). Everyone else uses General. A
  blank or unknown `current_shift` falls back to General and is listed in Setup Gaps.
  `weekly_off` (day names, comma separated) is honoured as soon as it is filled in.
- **Tasks.** Designations are matched ignoring case and spacing. A task applies when
  `applies_to_shifts` is All or lists the shift, and its `frequency` applies: Daily and
  Per shift always, Weekly on Monday, Monthly on the 1st. A designation without tasks gets
  the 5 generic tasks, and its row is marked `checklist_source = generic`.
- **Score.** `completion_pct = Done / (total − NA)`. It is left blank when every task is NA.
  The status comes from the server clock only. Exactly at the deadline counts as on time,
  and lateness is rounded up to the minute.
- **One row per employee per shift date.** A resubmission, or a submission after the system's
  `Not submitted` row, overwrites that row and adds a line to `notes`. The latest submission
  sets the status, so correcting a checklist after the deadline makes it Late.
- **Page flow.** The employee enters their ID, which is trimmed and matched ignoring case.
  The page shows only "Are you NAME?" and the designation; it never shows a list, phone
  numbers or managers. An unknown or inactive ID gets the same "ID not found, check with your
  supervisor" message. After Yes, the checklist loads.
- **The server decides the shift and shift date** from the employee record and its own clock.
  The shift date is when the shift started, so a C-shift submission at 01:30 belongs to the
  previous date.
- **Auth hook.** Config `require_pin` (FALSE) and the empty Employees `pin_hash` column are
  placeholders. `verifyUser_()` is called on lookup and submit and passes everyone while
  `require_pin` is FALSE. Setting it to TRUE blocks every lookup until a PIN check is written.
- **Abuse guard.** After 30 failed lookups in a minute, across the whole script, lookups
  pause until the next minute with "try again shortly". Trigger Log gets one `rateLimit` row
  per paused minute. The typed IDs are not stored.
- **Numbers** must be `91` + 10 digits. Blank or malformed numbers are skipped and logged
  (`blank_number` / `invalid_number`), and the run continues.
- **Manager copy.** `reporting_manager` is matched against a Managers name or role first,
  then one employee's name or designation (on the same shift if several match). If nothing
  matches, the copy is logged as `manager_not_found` and the run continues.
- **DRY_RUN** is on unless Config `dry_run` is exactly `FALSE`. In dry run, every message is
  logged as `DRY_RUN` and no HTTP call is made.

## Testing

`runAllTests()` runs 14 tests:
- **Scoring:** the deadline boundary, the C-shift date (06:15, and 01:30 end to end), all-NA,
  and Weekly on Monday versus Tuesday.
- **Lookup:** unknown and inactive IDs return the identical generic result; a valid ID returns
  name and designation only.
- **Submissions:** resubmitting after the deadline updates the same row and sets Late, and a
  submission overwrites a Not submitted row.
- **Messaging and the rest:** a blank phone number, the generic list, DRY_RUN making no
  fetch, and the rate limit tripping and recovering against a mocked cache.

Tests force `dry_run` on and delete their `TEST-` rows afterwards.

## Known limits

- Until PINs exist, anyone who knows an employee ID can submit for that person.

## Not built

- A dashboard tab: the summary link opens the Sheet, and the Submissions tab is the report
- Tamil templates (`language` is ready for a second template set)
- `source = photo` (reserved, unused)
- Leave or absence handling: everyone on a shift day is expected unless `weekly_off` says otherwise
- Re-sending a reminder when `current_shift` changes mid-day
- PIN entry, hashing and reset (only the `verifyUser_` hook exists)
- Archiving old Submissions and Task Details rows. Fine for years at 65 staff
- Fuzzy matching of `reporting_manager`: the values are roles ("GM", "Operation head") that need
  real names or Managers rows, so this is listed in Setup Gaps instead
