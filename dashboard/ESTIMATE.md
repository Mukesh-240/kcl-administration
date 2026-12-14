# Effort estimate

Updated 2026-12-13. Hours are for one developer, including tests and review.
Out of scope (decision 2026-12-13): the weekly shift board and the Excel upload in the panel.

## Built (in code, tested with fake sheets; not yet run on a real sheet)

| # | Work | Estimate |
|---|---|---|
| 0 | Dashboard and `kcl_bot.gs` moved to People, Shifts, Checklists, Forms, Holidays, Managers and Audit log | 8–12 |
| 1 | Workbook import with a preview (`scripts/import-workbook.ts`); writes only with `--write --sheet=<id>` | 3–5 |

## Admin panel, re-scoped (owner only, checked on the server)

| Item | Already there? | Remaining work | Hours |
|---|---|---|---|
| People | **Yes**, as of step 0: add, edit, activate/deactivate on `People`, server-side checks, 91 added to phones, confirm before deactivating | none | 0 |
| Audit log: who, what, old → new | **Yes**, as of step 0: one `Audit log` row per changed field | none | 0 |
| Access: create, reset, disable logins; no passwords in the sheet | **Partly.** Create and reset exist (passwords live in Supabase only). "Remove" deletes the `Users` row, which breaks "no deletes" | Disable instead of delete (the login is blocked and the row kept), with a confirm step | 2–3 |
| Shared tab editor | No | One owner-only editor for setup tabs. Each tab has a column spec checked on the server; it never deletes (deactivate only), asks before deactivating, and logs every change. The four items below use it | 5–7 |
| Checklists: reorder, frequency, mandatory, shifts | No | Checklists on the editor, plus reorder (renumbers `task_no`). Forms rebuild on the next hourly run | 2–3 |
| Shifts and holidays | No | Both on the editor. `Holidays` gains an `active` column in `Structure.gs`, so a holiday is switched off rather than deleted | 2–3 |
| Reminders | No; the bot ignores the `Reminders` tab today | Reminders on the editor (1–2 h), and the bot reads the tab (3–4 h), including copies to managers. **Today the follow-up goes 1 minute after the deadline; KCL's workbook and the tab both say 10.** | 4–6 |
| Managers (who gets summaries, for which shifts) | No | Managers on the editor | 1 |
| Records: search, filter, correct, export the log and feedback | **Partly.** Every table already has search, filters and Excel export, including the audit log and feedback | Correct a submission (status or tasks, with a reason), logged old → new | 3–4 |
| Input checks, confirm before disabling, no deletes | Partly (People only) | Part of the shared editor and the Access item | 0 |
| WhatsApp and dry-run controls | No | Save token, test message, go-live confirm, and one dry-run switch in the panel | 4–6 |
| **Admin panel total** | | | **23–33** |

## Everything else still to do

| Work | Hours |
|---|---|
| Needs attention screen | 4–6 |
| Manager summary (port v1's `sendSummary` into `kcl_bot.gs`) | 3–4 |
| Server send path on Netlify (Meta token encrypted in Supabase, key in a Netlify variable, portable to Cloud Run) | 6–8 |
| Email fallback from Apps Script when the server can't be reached | 3–4 |
| `structure()` and the import on a copy of the sheet, then on the live sheet with the deploy | 1–2 |
| End-to-end test, review, deploy notes | 3–5 |

## Totals

| | Hours |
|---|---|
| Built (steps 0 and 1) | 11–17 |
| Admin panel | 23–33 |
| Everything else | 20–29 |
| **Full total** | **54–79** (was 37–55; the difference is the re-scoped admin panel, which had been 6–9) |

## Risks

- **WhatsApp stays in dry run** until KCL accepts Meta's per-message charges for utility templates. Everything else is free.
- **Supabase free tier pauses** a project after a week with no activity. Dashboard sign-ins keep it awake.
- **`kcl_bot.gs` now needs `Structure.gs` in the same script project** (shared helpers). Paste or update both together.
- **Copy-sheet run:** `structure()` creates real Google Forms in the copy. Delete them after the check. Don't run `setup()` there.
