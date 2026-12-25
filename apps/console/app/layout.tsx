import type { ReactNode } from 'react';
export const metadata = { title: 'Lyriq Core Console' };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body style={{ fontFamily: 'system-ui', background: '#111', color: '#eee', margin: '3rem' }}>{children}</body></html>;
}
