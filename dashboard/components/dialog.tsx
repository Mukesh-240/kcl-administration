'use client';
// In-page Yes/No and text questions. Replace window.confirm / window.prompt, which some embedded browsers (the Claude
// desktop browser among them) answer "No" without showing anything. One <DialogHost /> per page (in AdminShell).
import { useEffect, useRef, useState } from 'react';
import { btn, btnPrimary, input } from '@/components/ui.tsx';

type Req = { text: string; ok: string; value?: string; resolve: (v: string | null) => void };
let show: ((r: Req) => void) | null = null;
const open = (r: Req) => (show ? show(r) : r.resolve(null)); // no host on the page: the answer is No, the safe side

/** Asks in the page. Resolves true on the OK button, false on Cancel, Esc or a click outside. */
export const ask = (text: string, ok = 'Yes'): Promise<boolean> =>
  new Promise(res => open({ text, ok, resolve: v => res(v !== null) }));

/** Asks for one line of text. Resolves the trimmed text, or null when cancelled or left empty. */
export const askText = (text: string, value = '', ok = 'OK'): Promise<string | null> =>
  new Promise(res => open({ text, ok, value, resolve: v => res(v?.trim() || null) }));

export function DialogHost() {
  const [req, setReq] = useState<Req | null>(null);
  const [val, setVal] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    show = r => { setVal(r.value ?? ''); setReq(r); };
    return () => { show = null; };
  }, []);
  useEffect(() => { if (req && !ref.current?.open) ref.current?.showModal(); }, [req]);
  const done = (v: string | null) => { ref.current?.close(); req?.resolve(v); setReq(null); };

  return (
    <dialog ref={ref} aria-label={req?.text} onCancel={e => { e.preventDefault(); done(null); }}
      onClick={e => { if (e.target === ref.current) done(null); }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg bg-card p-0 text-ink shadow-xl ring-1 ring-line backdrop:bg-black/40">
      {req && (
        <form className="space-y-4 p-5" onSubmit={e => { e.preventDefault(); done(req.value === undefined ? '' : val); }}>
          <p className="text-sm leading-relaxed">{req.text}</p>
          {req.value !== undefined && <input className={input} autoFocus value={val} maxLength={80} aria-label={req.text} onChange={e => setVal(e.target.value)} />}
          <div className="flex justify-end gap-2">
            <button type="button" className={btn} onClick={() => done(null)}>Cancel</button>
            <button className={btnPrimary} autoFocus={req.value === undefined}>{req.ok}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
