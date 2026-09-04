export function ParamTable({
  title,
  params,
}: {
  title?: string;
  params: Record<string, string | number | boolean>;
}) {
  const entries = Object.entries(params);
  if (entries.length === 0) return null;
  return (
    <div className="border border-line-soft rounded-token overflow-hidden">
      {title && (
        <div className="bg-surface-3 px-3 py-1.5 text-[10px] uppercase tracking-wider text-ink-muted">
          {title}
        </div>
      )}
      <table className="w-full text-xs">
        <tbody>
          {entries.map(([k, v]) => (
            <tr key={k} className="border-t border-line-soft first:border-t-0">
              <td className="px-3 py-1.5 text-ink-muted">{k}</td>
              <td className="px-3 py-1.5 font-mono text-accent-text text-right">{String(v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
