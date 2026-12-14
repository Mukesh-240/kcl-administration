import { DEMO } from '@/lib/store.ts';
import { DemoButtons } from './DemoButtons.tsx';
import { LoginForm } from './LoginForm.tsx';
import { Logo } from '@/components/ui.tsx';

export default async function Login({ searchParams }: PageProps<'/login'>) {
  const { error } = await searchParams;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <div className="w-full max-w-sm space-y-4 glass animate-rise p-8">
        <div className="flex items-center gap-3"><Logo size={40} /><div><h1 className="text-lg font-semibold tracking-[-0.01em]">KCL Management</h1><p className="text-xs text-mute">Sign in to continue</p></div></div>
        {typeof error === 'string' && <p role="alert" className="rounded-md border-l-4 border-bad bg-[#ffeceb] px-3 py-2 text-sm text-[#5d1f1a]">{error}</p>}
        {DEMO ? (
          <><p className="text-sm text-mute">Demo mode: pick a role to explore dummy data.</p><DemoButtons /></>
        ) : (
          <LoginForm />
        )}
      </div>
    </main>
  );
}
