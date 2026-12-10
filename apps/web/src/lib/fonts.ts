import { Big_Shoulders, Public_Sans } from 'next/font/google';

/** Arrow Fitness type: Big Shoulders for headlines, Public Sans for text. Shared by the home page and the sign-in screens. */
export const display = Big_Shoulders({ subsets: ['latin'], weight: ['800'], display: 'swap', variable: '--font-display' });
export const body = Public_Sans({ subsets: ['latin'], weight: ['400', '600', '700'], display: 'swap', variable: '--font-body' });
