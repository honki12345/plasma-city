import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Header } from './Header';

interface LayoutProps {
  children: ReactNode;
}

// Vertical shell. The Header is page furniture; the main column is
// constrained to a comfortable reading measure and breathes in the
// gutters either side. A pack tab (/pack-tab/:id) is the exception: its
// document fills the whole width and every pixel below the header, and
// scrolls inside its own frame.
export function Layout({ children }: LayoutProps) {
  const { pathname } = useLocation();
  if (pathname.startsWith('/pack-tab/')) {
    return (
      <div className="h-screen flex flex-col bg-surface text-fg antialiased">
        <Header />
        <main className="flex-1 min-h-0 flex flex-col">{children}</main>
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-surface text-fg antialiased">
      <Header />
      <main className="max-w-dashboard mx-auto px-4 sm:px-6 lg:px-8 2xl:px-12 py-12">
        {children}
      </main>
    </div>
  );
}
