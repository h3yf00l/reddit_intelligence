import './globals.css';
import type { ReactNode } from 'react';
export const metadata = { title: 'Reddit Intelligence', description: 'Subreddit analytics and eligibility research' };
export default function RootLayout({ children }: { children: ReactNode }) { return <html lang="en"><body>{children}</body></html>; }
