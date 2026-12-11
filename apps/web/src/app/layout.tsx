import type { Metadata, Viewport } from 'next';
import { inter, serif } from '@/lib/fonts';
import { SessionProvider } from '@/lib/session';
import './gym.css';

export const metadata: Metadata = { title: 'Arrow Fitness', description: 'Arrow Fitness member management.', robots: { index: false } };
// Rendered on every request so Next.js can put this request's CSP nonce on its scripts (a pre-built page would carry a stale one).
export const dynamic = 'force-dynamic';
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b0705' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${serif.variable}`}>
      <body>
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
