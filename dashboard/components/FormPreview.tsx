'use client';
// What an employee sees on a role's Google Form: Employee ID, one question per checklist, Reason. Read-only.
import type { ReactNode } from 'react';
import type { RoleList } from '@/lib/checklists.ts';
import type { Row } from '@/lib/schema.ts';

export function FormPreview({ list, form }: { list: RoleList; form?: Row }) {
  return (
    <div className="mx-auto max-w-xl space-y-3">
      <div className="rounded-lg border-t-8 border-accent bg-card p-5 shadow-[0_1px_2px_rgb(0_0_0/0.06)] ring-1 ring-line">
        <h3 className="text-xl font-semibold">KCL checklist: {list.role.name}</h3>
        <p className="mt-1 text-sm text-mute">Tick every task you finished this shift. Tasks marked * are mandatory.</p>
        {form?.fill_url
          ? <p className="mt-2 text-xs text-mute">Live form built {form.built_at || '–'} · <a className="text-accent underline" href={form.fill_url} target="_blank" rel="noreferrer">Open the real form</a></p>
          : <p className="mt-2 text-xs text-mute">Not built yet: the form is created within 5 minutes of saving.</p>}
      </div>
      <Question title="Employee ID" required><div className="h-9 w-2/3 border-b border-line text-sm leading-9 text-mute">Filled in from the reminder link</div></Question>
      {list.sections.length === 0 && <p className="rounded-md bg-card p-4 text-sm text-mute ring-1 ring-line">This role has no checklist with tasks, so it has no form and gets no reminders.</p>}
      {list.sections.map(sec => (
        <Question key={sec.checklist.checklist_id} title={sec.checklist.name} hint="Tick every task you finished. * = mandatory.">
          <ul className="space-y-2">
            {sec.tasks.map(t => (
              <li key={t.task_id} className="flex gap-3 text-sm">
                <span className="mt-0.5 h-4 w-4 shrink-0 rounded-sm border-2 border-[#5f6368]" aria-hidden />
                <span>{t.no}. {t.task}{/^y/i.test(t.mandatory ?? '') ? ' *' : ''}</span>
              </li>
            ))}
          </ul>
        </Question>
      ))}
      <Question title="Reason" hint="If a task is not done, why?"><div className="h-9 w-full border-b border-line" /></Question>
    </div>
  );
}

function Question({ title, hint, required, children }: { title: string; hint?: string; required?: boolean; children: ReactNode }) {
  return (
    <section className="rounded-lg bg-card p-5 shadow-[0_1px_2px_rgb(0_0_0/0.06)] ring-1 ring-line">
      <h4 className="font-medium">{title}{required && <span className="text-bad"> *</span>}</h4>
      {hint && <p className="mb-3 mt-0.5 text-xs text-mute">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </section>
  );
}
