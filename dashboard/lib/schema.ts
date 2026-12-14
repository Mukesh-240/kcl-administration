// Tabs and columns in the MAIN sheet. Must match TABS in apps-script/Structure.gs, which creates and styles them
// (a test checks the two agree). ensureSchema() adds any that are missing; it never removes.
export const TABS = {
  People: ['employee_id', 'name', 'phone', 'designation', 'department', 'shift_type', 'current_shift',
    'weekly_off', 'night_eligible', 'reporting_manager', 'active', 'tab', 'updated_at', 'role_id'],
  // Roles hold checklists through Assignments (many to many). IDs are permanent: rename or reorder freely.
  Roles: ['role_id', 'name', 'active'],
  Checklists: ['checklist_id', 'name', 'active'],
  Tasks: ['task_id', 'checklist_id', 'order', 'task', 'frequency', 'shifts', 'mandatory', 'active'],
  Assignments: ['checklist_id', 'role_id', 'active'],
  Shifts: ['shift', 'start', 'end', 'deadline', 'working_days', 'active'],
  Holidays: ['date', 'name', 'active'], // switched off (active = N) instead of deleted
  // send_to: Employee, Manager and/or MD joined by +. template: blank = the one chosen for its kind (Settings template_*).
  Reminders: ['minutes', 'when', 'send_to', 'active', 'rule_id', 'template'],
  Managers: ['title', 'login_email', 'phone', 'gets_summary', 'summary_shifts', 'active'],
  Submissions: ['employee_id', 'date', 'shift', 'tasks_done', 'tasks_total', 'submitted_at', 'source', 'status'],
  // tasks_ticked: task IDs ticked, so a Weekly/Monthly task done earlier in its period is not counted missed later.
  Responses: ['timestamp', 'employee_id', 'designation', 'shift_date', 'tasks_done', 'tasks_total', 'tasks_missed', 'reason', 'form', 'tasks_ticked'],
  // to/template/params let the panel retry a failed message; wamid joins Meta's delivery statuses (Supabase wa_status).
  Messages: ['timestamp', 'employee_id', 'type', 'message', 'delivery_status', 'to', 'template', 'params', 'wamid', 'rule_id'],
  Users: ['email', 'role', 'manager_id', 'failed_logins', 'locked_until', 'active'],
  Settings: ['key', 'value'],
  'Audit log': ['timestamp', 'email', 'action', 'target', 'field', 'old_value', 'new_value', 'reason'],
  // shift: blank = the role's only form (all its tasks are for every shift); else the form for that shift.
  Forms: ['role_id', 'role', 'form_id', 'fill_url', 'edit_url', 'prefill_url', 'tasks_hash', 'built_at', 'shift'],
} as const;

// Form tabs in the SEPARATE feedback sheet (FEEDBACK_SHEET_ID). Read-only; created by apps-script/Setup.gs.
// Column names are the form's question titles.
export const FEEDBACK_TABS = {
  KCL_Review: ['Timestamp', 'Name', 'Role', 'Rating', 'What works', 'What to change', 'Missing feature'],
  Employee_Feedback: ['Timestamp', 'Employee ID', 'Other work', 'Rating', 'Suggestion'],
} as const;

export type TabName = keyof typeof TABS;
export const TAB_NAMES = Object.keys(TABS) as TabName[];

/** One sheet row keyed by header. `_row` is the 1-based sheet row number. */
export type Row = Record<string, string>;
/**
 * Main-sheet tabs, plus views built on read:
 * Employees (one row per person with shift, deadline and task count resolved; see lib/people.ts),
 * OtherWork and Feedback (from the feedback sheet's Employee_Feedback) and Review (KCL_Review as is).
 */
export type Snapshot = Record<TabName | 'Employees' | 'OtherWork' | 'Feedback' | 'Review', Row[]>;

export const ROLES = ['owner', 'md', 'manager'] as const;
export type Role = (typeof ROLES)[number];
export type User = { email: string; role: Role; manager_id: string };

/** Columns holding a date/time; Sheets serial numbers there are turned into "yyyy-MM-dd HH:mm:ss". */
export const DATE_COLS = new Set(['Timestamp', 'date', 'submitted_at', 'timestamp', 'locked_until', 'shift_date', 'updated_at', 'built_at']);
/**
 * Columns the sheet keeps as numbers, or as real dates. Writes are RAW, which stores a string as text ('23), so these are
 * sent as numbers (a date as its Sheets serial number). Every other column stays text on purpose (IDs, phones, times).
 */
export const NUMBER_COLS: Partial<Record<TabName, readonly string[]>> = {
  Tasks: ['order'], Reminders: ['minutes'], Users: ['failed_logins'],
  Submissions: ['tasks_done', 'tasks_total'], Responses: ['tasks_done', 'tasks_total'],
};
export const SERIAL_DATE_COLS: Partial<Record<TabName, readonly string[]>> = { Holidays: ['date'] };

/** Columns holding a time of day; normalised to "HH:mm". */
export const TIME_COLS = new Set(['deadline', 'start', 'end']);
