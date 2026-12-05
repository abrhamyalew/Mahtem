import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'University of Gondar Certificate Verification',
  description: 'Academic certificate authenticity verification powered by cryptographic ledger anchoring.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="page-shell">
          <header className="top-nav">
            <Link href="/verify" className="brand">
              UoG Certificate Registry
            </Link>
            <nav className="nav-links">
              <Link href="/verify">Verify Certificate</Link>
              <Link href="/registrar">Registrar</Link>
              <Link href="/analytics">Analytics</Link>
              <Link href="/login">Sign In</Link>
            </nav>
          </header>
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
