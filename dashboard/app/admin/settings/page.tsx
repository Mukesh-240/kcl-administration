'use client';
// System settings that are not WhatsApp: the switch that opens or closes every checklist form.
import { useAct, useData } from '@/components/live.tsx';
import { Card, Notice, PageTitle, btnPrimary } from '@/components/ui.tsx';
import { setting } from '@/lib/metrics.ts';
import { ask } from '@/components/dialog.tsx';

export default function Settings() {
  const { data } = useData();
  const { busy, msg, act } = useAct();
  const form = setting(data, 'form_open').toLowerCase(), open = form !== 'no';
  return (
    <>
      <PageTitle>Settings</PageTitle>
      <Notice msg={msg} />
      <Card title="Checklist forms">
        <p className="text-sm">The forms are <b>{open ? 'open' : 'closed'}</b>{form ? '' : ' (not set: open)'}.</p>
        <p className="mt-1 text-xs text-mute">The bot applies this to every Google Form within 1 hour. While the forms are closed, no reminders are sent.</p>
        <button className={`${btnPrimary} mt-3`} disabled={busy} onClick={async () => {
          if (open && !(await ask('Close every checklist form? Staff cannot submit and no reminders go out until you open them again.'))) return;
          void act({ action: 'form.set', open: !open }, `Forms will ${open ? 'close' : 'open'} within 1 hour.`);
        }}>{open ? 'Close the forms' : 'Open the forms'}</button>
      </Card>
    </>
  );
}
