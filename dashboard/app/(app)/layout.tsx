import type { ReactNode } from 'react';
import { LiveProvider } from '@/components/live.tsx';
import { Shell } from '@/components/Shell.tsx';

export default function AppLayout({ children }: { children: ReactNode }) {
  return <LiveProvider><Shell>{children}</Shell></LiveProvider>;
}
