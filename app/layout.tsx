import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'Smart Shoe Care', description: 'IoT shoe care monitoring' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="id"><body>{children}</body></html>;
}
