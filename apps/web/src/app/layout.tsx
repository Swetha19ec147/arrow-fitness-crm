import type { Metadata, Viewport } from 'next';
import { body, display } from '@/lib/fonts';
import { SessionProvider } from '@/lib/session';
import './gym.css';

export const metadata: Metadata = { title: 'Arrow Fitness', description: 'Arrow Fitness member management.', robots: { index: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0a0a09' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
