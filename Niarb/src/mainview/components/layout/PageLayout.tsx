interface PageLayoutProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export function PageLayout({ title, subtitle, actions, children }: PageLayoutProps) {
  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden">
      {/* Page Header */}
      <header className="flex items-center justify-between px-6 py-4 bg-surface-2 border-b border-line">
        <div>
          <h2 className="text-2xl font-bold text-ink">{title}</h2>
          {subtitle && <p className="text-sm text-ink-muted mt-1">{subtitle}</p>}
        </div>
        {actions && <div className="flex items-center gap-3">{actions}</div>}
      </header>

      {/* Page Content */}
      <main className="flex-1 overflow-auto p-6 bg-surface">{children}</main>
    </div>
  );
}
