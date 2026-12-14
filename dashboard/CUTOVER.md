# Cutover to the new tabs, admin panel and bot (go live)

One ordered checklist, run on one day. **WhatsApp stays in dry run throughout**; going live is a separate later step
(see the end). Steps marked **[you]** need you; the rest I run, each only after you say go.

**The live site is a holding page** (since 14 Dec). The old deploys were deleted, so there is no old dashboard to roll back to:
if step 7 goes wrong, publish the holding page again and fix.

What is there today (checked 14 Dec):
- Live bot project (script ID `1Mcg9C23pDFVq0Tu6gbcCrcR51semmAvFZb6blxsN5pYZLWOrdYr3NG1t`) is **blank**: there is no live bot code.
- No triggers run against the live sheet (the only three seen are the copy's).
- The live sheet holds **sample data only**: 6 employees `E001`–`E006` (old `Employees` tab), sample rows in `Submissions`, `Messages` and
  `Responses`, and 3 test logins in `Users`. No real staff.
- Real staff and checklists are in `KMOULD Activity Bot Setup Data (1).xlsx` (Downloads); they go in at step 6.

**Nothing on the live sheet is deleted at any step.**

| # | Step | Who | How to undo |
|---|---|---|---|
| 0 | **Backup.** Done 14 Dec: the live sheet is copied as "KCL live backup 2026-12-14". There is no bot code to back up. | done | This copy is the restore point for the sheet. |
| 1 | **Triggers.** Nothing to delete. Just before step 4, open the live bot project → Triggers and confirm it is still empty. | [you] | — |
| 2 | **SQL.** Supabase → SQL editor → run `dashboard/supabase/whatsapp.sql`. It is safe to run again. | [you] | `drop table public.wa_config;` Nothing else uses it. |
| 3 | **Secrets.** In Netlify → Site configuration → Environment variables, add two secrets: `WA_ENC_KEY` (from `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) and `BOT_SECRET` (any random value of 32+ characters, e.g. the same command). Check that `SHEET_ID` is the live sheet, and add `ALLOW_LIVE_SHEET` = `yes` (the dashboard refuses the live sheet without it). | [you] | Delete the two variables. They do nothing until the deploy in step 7. If `WA_ENC_KEY` is ever changed, the saved token can no longer be read: paste it again in the panel. |
| 4 | **Bot push.** Into the live bot project: `kcl_bot.gs` and `Structure.gs`. Pull it first and push back its own `appsscript.json` and blank `Code.js` unchanged. This runs nothing. | me | Push the pulled blank project back (`clasp push --force` from that folder). |
| 4a | **Set the sample rows aside.** In the live sheet rename (don't delete) `Submissions`, `Messages` and `Responses` to `Submissions (sample)`, `Messages (sample)`, `Responses (sample)`, then hide them. `structure()` makes fresh empty tabs. The old `Employees`, `AdminLog` and backup tabs are hidden by `structure()` itself. | me, after your OK | Delete nothing: move the new empty tabs' names aside, then rename the sample tabs back and Show them. |
| 5 | **`structure()`**, first run. Live bot project → run `structure()`, and approve the permissions it asks for. It adds the new tabs and hides the old ones, deleting nothing. An old-layout `Checklists` tab (one list per designation) is renamed `Checklists (old, by designation)`, hidden, and converted: each designation becomes a role and a checklist with the same name; existing forms are reused. With no checklists yet it builds no forms. It can take a few minutes, and may set a one-time trigger to finish. | [you] | New tabs: hide or delete them. Old tabs: right-click → Show. Nothing was deleted. |
| 6 | **Import.** First a preview against the live sheet (it writes nothing), which I send you. After you approve it: `--write --sheet=<live id>`. It only appends rows whose keys aren't there yet, and adds one Audit log row. Then **you run `structure()` again**: this builds the 7 forms and the person tabs from the imported checklists. | me, then [you] | The import adds rows at the bottom of People, Checklists and Managers: delete those rows (the Audit log row gives the counts). Forms the second run created are listed in the Forms tab: delete them in Drive if you're rolling back. |
| 7 | **Rename and deploy**, all in one go, so logins are broken only for the minutes between a and c. **a.** Netlify: rename the site `kcl-checklist` → `kcl-administration`. **b.** Netlify variable `APP_URL` (production) = `https://kcl-administration.netlify.app`. **c.** Stop any local `npm run dev`, then `node scripts/deploy.mjs https://kcl-administration.netlify.app` (never plain `netlify deploy`: it uploads the wrong folder). It fails loudly if styles don't load, server files are public or data needs no login. Sign-in is checked in step 9b. **d.** In `Structure.gs` set `DASHBOARD_URL` to the new address, push it to the live bot project and run `structure()`, so the Home tab link is right. From here on, `<site>` is `kcl-administration.netlify.app`; the old address stops working. | me, after you say go; [you] for `structure()` | Rename the site back, set `APP_URL` to `https://kcl-checklist.netlify.app`, then Netlify → Deploys → the previous deploy → **Publish deploy**, and check you can log in (if not, redeploy: a changed variable needs a new deploy). Revert the `Structure.gs` line. The deploy to go back to is the holding page. |
| 8 | **Script properties.** Live bot project → Project Settings → Script properties: `BOT_URL` = `https://<site>/api/bot/send`, `BOT_SECRET` = the same value as on Netlify. `OWNER_EMAIL` is optional; it's where the "bot can't reach the dashboard" email goes, and defaults to the script's owner. | [you] | Delete the properties. In dry run nothing changes, except the bot stops reporting in to the panel. |
| 9 | **`setup()`.** Live bot project → run `setup()`, and approve the new permissions (sending email, reaching the dashboard). It deletes the project's triggers, installs three (form submit, hourly `plan`, and `quickBuild` every 5 minutes, which rebuilds forms and person tabs after panel edits), and runs `plan()` once. | [you] | Triggers page → delete both triggers. The bot stops; nothing else changes. |
| 9a | **Your login.** **[you]** In the live sheet's `Users` tab add your row: your email, `owner`, `active` = Y. Then Supabase → Authentication → Users → Add user: the same email, and a password you type there (never in chat). | [you] | Delete the row and the Supabase user. |
| 9b | **Sign in** at the new address. Then Admin → Logins: add the MD and managers, typing each password yourself. Set the test logins (`owner@kcl.test`, `md@kcl.test`, `manager@kcl.test`) to inactive if the live `Users` tab has them, and delete those three users in Supabase (they are shared with the copy, so the copy view stops accepting them too). | [you] | Re-create the test users with `scripts/seed-users.ts`; set the rows active. |
| 10 | **Check**, the same day: Admin → WhatsApp shows "Bot last reached the dashboard" within the hour. Needs attention lists the known gaps. Messages gets "dry run" rows at the next reminder times. Home counts look right. | [you] + me | — |
| 11 | **Copy's triggers off.** Copy bot project (`1INsdQ…`) → Triggers: write them down, delete all. | [you] | Run `setup()` on the copy. |
| 12 | **Final check.** The new address loads with styles; sign-in works; every dashboard and Admin page opens; the old address is gone; Admin → Excel downloads a file. Any failure: stop and undo from that step up. | me + [you] | — |

If something goes wrong part-way, undo from the failed step back up the table, and restore the step 0 backups.

## WhatsApp in the Admin Panel (after the deploy)
1. Run `supabase/whatsapp.sql` again (safe): it adds the WABA ID, app secret and verify token columns and the `wa_status` table.
2. Admin Panel → WhatsApp: enter phone number ID, WABA ID, API version, language, access token, app secret, and a verify
   token (Generate). Save, then Check connection.
3. Meta app → WhatsApp → Configuration → Webhook → Edit: Callback URL `https://<site>/api/whatsapp/webhook`, Verify token =
   the one saved. Verify and save, then subscribe to the `messages` field. Delivered/read/failed then appear in the Send log.

## Going live later (not part of the cutover)
1. Meta approves the 5 templates below, all in the same language.
2. You enter the settings in Admin → WhatsApp: phone number ID, token, `kcl_connection_test` and the language. Save.
3. Send test to your own number; Meta must accept it.
4. **Go live** unlocks once the bot has reached the dashboard in the last 2 hours. Confirm it only after KCL has accepted Meta's per-message charges.

Undo: **Back to dry run** on the same card takes effect at the bot's next run.

## WhatsApp templates (submit in Meta as category Utility, language English)
Variables are `{{n}}`. Meta needs a sample for each, so the samples are given. No body starts or ends with a variable.

**1. `checklist_reminder`** (to the employee, before the deadline)
> Hi {{1}}, a reminder that your activity checklist for this shift is due by {{2}}. Please fill it in here: {{3}}
>
> KCL Activity Checklist

Samples: `Ravi Kumar`, `17:30`, `https://docs.google.com/forms/d/e/1FAIpQLSc.../viewform?entry.1=70159`

**2. `checklist_followup`** (to the employee, after the deadline)
> Hi {{1}}, your activity checklist for this shift was due at {{2}} and has not been received. Please fill it in now: {{3}}
>
> KCL Activity Checklist

Samples: `Ravi Kumar`, `17:30`, `https://docs.google.com/forms/d/e/1FAIpQLSc.../viewform?entry.1=70159`

**3. `checklist_manager_alert`** (to the reporting manager, after the deadline)
> Checklist not received: {{1}} (employee ID {{2}}) has not submitted the activity checklist due at {{3}}.
>
> KCL Activity Checklist

Samples: `Ravi Kumar`, `70159`, `17:30`

**4. `checklist_shift_summary`** (to each manager, once per shift)
> Activity checklist summary for the {{1}} shift on {{2}}.
>
> Submitted ({{3}}): {{4}}
> Not submitted ({{5}}): {{6}}
>
> Late submissions are marked "late". Full details are on the KCL dashboard.

Samples: `General`, `2026-12-14`, `2`, `Ravi Kumar (70159), Arun S (70193, late)`, `1`, `Priya M (70265)`

**5. `kcl_connection_test`** (the panel's Send test; no variables)
> This is a test message from the KCL Activity Checklist. If you received it, WhatsApp messages from the checklist system are working. No reply is needed.

Meta sometimes moves a message with no transactional content into the Marketing category. If it does that to #5, the test still works, but Meta charges the marketing rate for it.
