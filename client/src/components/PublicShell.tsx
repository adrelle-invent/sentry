import type { ReactNode } from "react";
import AppLogo from "./AppLogo";

export default function PublicShell({
  children,
  navigation,
}: {
  children: ReactNode;
  navigation?: ReactNode;
}) {
  return (
    <div className="min-h-dvh flex flex-col">
      <a
        className="sr-only focus:not-sr-only button button-primary"
        href="#main-content"
      >
        Skip to content
      </a>
      <header className="bg-card border-b">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 sm:px-8 h-17">
          <AppLogo />
          {navigation && (
            <nav aria-label="Site" className="flex items-center gap-2 sm:gap-4">
              {navigation}
            </nav>
          )}
        </div>
      </header>
      <main id="main-content" className="flex flex-1 flex-col">
        {children}
      </main>
    </div>
  );
}
