import { Geist, Geist_Mono, Inter, Instrument_Serif } from 'next/font/google';

/** Arrow Fitness type: Geist for text and headings, Geist Mono for figures. `display` is the mono face (CSS variable --font-display). */
export const body = Geist({ subsets: ['latin'], display: 'swap', variable: '--font-body' });
export const display = Geist_Mono({ subsets: ['latin'], display: 'swap', variable: '--font-display' });
/** Sign-in page only (matches the supplied "Water bubble sign in" design): Instrument Serif title, Inter text. */
export const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], display: 'swap', variable: '--font-serif' });
export const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' });
