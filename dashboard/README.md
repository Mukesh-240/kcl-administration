# KCL checklist dashboard

A read-and-manage website for the KCL checklist Google Sheet.

The flow is: employees fill in the Google Form, the form saves to the Sheet, and `kcl_bot.gs` (Apps Script)
sends reminders, scores submissions and opens or closes the form. This site only reads the Sheet, plus a few
owner edits. It has no employee login, no submit page and no database of its own.

## Pages

| Page | Who | What |
|---|---|---|
| Overview | all | Today's on time, late, not submitted and pending counts, tasks done %, form status, 30-day trend |
| Daily log | all | Today, yesterday, last 7 days, last 30 days or custom dates, with status, tasks, time, reason and source |
| Employees | all (owner edits) | List, plus each person's full history and messages. The owner can add, edit and activate/deactivate (never delete) |
| Upcoming | all | Active people with no submission today, sorted by deadline, with overdue time |
| Other work | all (managers: own team) | Optional "Other work" answers, filtered by date range and employee. Also shown on each person's profile |
| Feedback | owner, md | Average rating, daily rating trend, 1–5 distribution and every rating and suggestion. Managers get no feedback rows from the server at all |
| Messages | all | Every reminder (`reminder_30`, `reminder_15`, `reminder_5`) and `followup`, with delivery status |
| All data | owner, md | Every tab as a searchable table |
| Admin Panel (`/admin`) | owner only, checked on the server | Its own menu. WhatsApp connection, templates, send log, reminder rules, logins, settings, audit log. All editing moves here |

Every table has search, filters and **Export Excel**. Exports contain exactly the rows the filters show.

**Roles** come from the `Users` tab and are checked on the server on every request:
- **owner:** everything.
- **md:** sees everything, changes nothing.
- **manager:** sees only employees whose `manager_id` equals theirs, and changes nothing.

Removing someone from `Users` locks them out within one cache period (20 s by default).

**Live updates:** each open page re-fetches every 30 s, pausing while the tab is hidden. The server
caches one read of the whole Sheet for `CACHE_SECONDS` (default 20) and shares it across all users.
That is at most about 3 Sheets API calls a minute, however many people are watching.
The header shows the last update time, and a red banner appears if a refresh fails (the last good data stays on screen).

**Dates:** everything is shown in Asia/Kolkata time. Set the Sheet's own time zone to (GMT+05:30) Kolkata
(File, then Settings), because Sheets dates are read relative to it.

**Never invents data:** "Pending" only means an active employee with no `Submissions` row yet *today*.
Past days with no row stay empty. A status other than On time, Late or Not submitted is shown as written
and counted separately.

## Optional answers: other work, rating, suggestion

The Google Form has optional questions after the existing ones (titles must match exactly):
`Other work 1` to `Other work 5` (short answer), `Rating` (linear scale 1 to 5) and `Suggestion` (paragraph).

`kcl_bot.gs` copies them into two tabs, which it creates if missing:

| Tab | Columns | One row per |
|---|---|---|
| `OtherWork` | timestamp, employee_id, date, work | filled "Other work" answer |
| `Feedback` | timestamp, employee_id, date, rating, suggestion | submission with a rating or a suggestion |

Only known, active employees are copied. Empty answers write nothing, so a submission with every optional
field blank leaves both tabs untouched. These answers never count towards `tasks_done`.

**Installing it in `kcl_bot.gs`:** add [apps-script/OptionalAnswers.gs](apps-script/OptionalAnswers.gs) to the script
project, then make one change at the end of `onSubmit(e)`, after scoring:

```js
try { copyOptionalAnswers_(e); } catch (err) { console.error('Optional answers not copied: ' + err); }
```

The `try` means a failure here can never stop scoring. No triggers or reminders change. The file lives in
`dashboard/`, which `.claspignore` excludes, so it is never pushed to the activity-bot project by accident.
Its tests run with `npm test`, against a fake spreadsheet.

## Try it with demo data (no Google setup)

```bash
cd dashboard
npm install
cp .env.example .env.local    # then set DEMO_MODE=true and any 32+ char AUTH_SECRET
npm run dev                   # http://localhost:3000
```

Pick owner, md or manager on the login page (you can switch later in the header). Demo data is
generated in memory, and edits reset when the server restarts.

## Set up for real

### 1. Service account for the Sheet
1. In [Google Cloud Console](https://console.cloud.google.com/), create or choose a project and enable the **Google Sheets API**.
2. Go to IAM & Admin, then Service accounts, and **Create**. No roles are needed. Open the new account, go to **Keys**, **Add key**, and choose **JSON**.
3. Open the Sheet, click **Share**, and add the service account's email as an **Editor**.
   Editor access is required: the site adds missing tabs and columns, and writes owner changes and AdminLog.
4. From the JSON file, put `client_email` in `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `private_key` in `GOOGLE_PRIVATE_KEY`.

### 2. Google sign-in
1. Same project: go to APIs & Services, then **OAuth consent screen**. Choose External (or Internal on Workspace) and add the app name and support email.
2. Go to **Credentials**, **Create credentials**, then **OAuth client ID**, type **Web application**.
   - Authorised redirect URI: `<APP_URL>/api/auth/callback` (for example `http://localhost:3000/api/auth/callback`, and your production URL).
3. Put the client ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
4. While the consent screen is in "Testing", add each person's Gmail as a test user, or publish the app.

### 3. Users tab
Add at least one owner row **by hand** in the Sheet before the first sign-in:

| email | role | manager_id |
|---|---|---|
| you@gmail.com | owner | |

After that, the owner manages users from **Admin**.

### 4. Environment and run
Copy `.env.example` to `.env.local`, fill it in, set `DEMO_MODE=false`, then:

```bash
npm run build && npm start
```

On the first data load, the site creates any missing tab (Employees, Responses, Submissions, Messages,
Users, Settings, AdminLog) and appends any missing header columns on the right. It never deletes or
reorders anything.

### Deploying
Any Node host works (Vercel, Render, a VM). Set the same environment variables there and set `APP_URL` to the
public URL. In multi-line secret fields you can paste the private key with real line breaks instead of `\n`.

## Writes and the audit log

Only the owner can write, and every write appends a row to `AdminLog` (`timestamp, email, action, details`):

| Action | Sheet change |
|---|---|
| `employee.add` / `employee.edit` | Appends a row, or updates only the changed cells. The log records old and new values |
| `employee.activate` / `employee.deactivate` | Sets `active` to yes or no |
| `form.open` / `form.close` | Sets `Settings` `form_open` to yes or no. The bot applies it to the form within 1 hour |
| `user.add` / `user.edit` / `user.enable` / `user.disable` | Changes `Users`. You cannot disable yourself or drop your own owner role |
| `role.add` / `role.rename` / `role.enable` / `role.disable` | `Roles`. A person's role sets their checklists; `People.role_id` links them |
| `checklist.add` / `.rename` / `.copy` / `.enable` / `.disable` | `Checklists` (a copy gets new task IDs; roles are not copied) |
| `task.add` / `task.edit` / `task.move` / `task.enable` / `task.disable` | `Tasks`. Reorder rewrites only the `order` cells that changed |
| `assign.add` / `assign.remove` | `Assignments`: which checklists a role gets. Many to many |
| `build.now` | Sets `Settings` `build_now`; the bot's 5-minute `quickBuild()` then rebuilds forms and person tabs |

Writes use `RAW` input, so text such as `+91…` or `=…` is stored exactly as typed and never turned into a formula.
Cross-site requests are rejected (the Origin must match `APP_URL`).

## Development

```bash
npm test        # unit tests (Node's built-in runner): dates, metrics, role scoping, demo data, sessions, owner actions
npm run lint
npm run build
```

| Path | Purpose |
|---|---|
| `lib/schema.ts` | Tabs and columns |
| `lib/sheets.ts` | Sheets REST client, schema check, cache, writes |
| `lib/demo.ts` | Demo data and in-memory store |
| `lib/metrics.ts` | Counts, trend, upcoming, daily log, manager scoping (pure functions) |
| `lib/auth.ts` | Signed session cookie and Users lookup |
| `lib/admin.ts` | Owner action validation (people, users, form switch) |
| `lib/checklists.ts` | Roles → checklists → tasks, the same rules as `Structure.gs`; old-layout migration |
| `lib/checklistAdmin.ts` | Owner actions on roles, checklists, tasks and assignments |
| `app/api/data` | The single read endpoint |
| `app/api/admin` | Owner writes |
| `app/api/auth/*` | Google sign-in, sign-out, demo role |
| `app/(app)/*` | The pages, which poll `/api/data` through `components/live.tsx` |
