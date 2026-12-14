# WhatsApp templates — paste into Meta WhatsApp Manager

For all four: **Category: Utility**, **Language: English (`en`)**, body text only:
no header, footer or buttons. The `{{n}}` positions must stay in this order. The
code fills them in this order (see the `*Params_` builders in `Messaging.gs`).

Keep the wording as it is. Plain, factual wording keeps them in the Utility category.
Anything that reads as promotional gets re-categorised as Marketing, at about 7× the price.

If you change the language code in Meta (for example to `en_US`), change the
`language` value in the Config tab to match.

**The checklist link is the same for everyone.** It is fixed text in the template, not a variable.
Before submitting templates 1 and 2, replace `WEBAPP_URL` with the Web App `/exec` URL from Config →
`webapp_url`. Alternatively, put the URL in a static **URL button** labelled "Open checklist" and
drop the sentence containing it.

To update the code, use Deploy → Manage deployments → Edit → New version. This keeps the same URL.
A brand-new deployment gets a new URL, and the templates would then need editing and re-approval.

---

## 1. `activity_sheet_reminder`

```
Hello {{1}}, this is a reminder to submit your activity checklist for {{2}} shift on {{3}}. The submission deadline is {{4}}. Open the checklist at WEBAPP_URL and enter your employee ID. Thank you.
```

| Var | Meaning | Sample for Meta review |
|---|---|---|
| {{1}} | Employee name | K. VELU |
| {{2}} | Shift | A |
| {{3}} | Shift date | 14 Dec 2026 |
| {{4}} | Deadline (HH:mm) | 14:30 |

## 2. `activity_sheet_overdue`

The employee and their reporting manager both get this message, so it is worded to work for either reader.

```
Activity checklist not received. Employee: {{1}}. Shift: {{2}}, date {{3}}. The deadline of {{4}} has passed and no checklist was submitted. It can still be submitted at WEBAPP_URL and will be recorded as late.
```

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | Employee name | K. VELU |
| {{2}} | Shift | A |
| {{3}} | Shift date | 14 Dec 2026 |
| {{4}} | Deadline that passed | 14:30 |

## 3. `activity_sheet_received`

The `send_confirmation` key in the Config tab turns this message on or off. It is on by default.

```
Hello {{1}}, your activity checklist for {{2}} shift has been received. Tasks done: {{3}} of {{4}}. Status: {{5}}. No reply is needed.
```

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | Employee name | K. VELU |
| {{2}} | Shift | A |
| {{3}} | Tasks done | 7 |
| {{4}} | Tasks total | 9 |
| {{5}} | On time / Late | On time |

## 4. `activity_shift_summary`

```
Activity checklist summary for {{1}} shift on {{2}}. On time: {{3}}. Late: {{4}}. Not submitted: {{5}}. Average completion: {{6}}. Names and details are in the Submissions tab: {{7}} (shared sheet).
```

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | Shift | General |
| {{2}} | Shift date | 14 Dec 2026 |
| {{3}} | On-time count | 41 |
| {{4}} | Late count | 6 |
| {{5}} | Not-submitted count | 12 |
| {{6}} | Average completion of submitted checklists | 88% |
| {{7}} | Sheet link | https://docs.google.com/spreadsheets/d/EXAMPLE |

Names of late and missing employees are deliberately left out of this message.
Meta limits the length of a template variable and does not allow line breaks inside one.
