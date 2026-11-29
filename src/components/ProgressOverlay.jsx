import React from 'react';
import { LoaderCircle, FileSpreadsheet } from 'lucide-react';

/**
 * Blurred-backdrop progress overlay for bulk operations (move, trash, restore, import, export).
 * Expects `progress` = { title, fileName?, totalRows?, done, total, detail? } or null.
 */
export default function ProgressOverlay({ progress }) {
  if (!progress) return null;

  const total = Math.max(0, Number(progress.total) || 0);
  const done = Math.min(total || 0, Math.max(0, Number(progress.done) || 0));
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const remainingPct = Math.max(0, 100 - pct);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/25 backdrop-blur-md p-4"
      role="status"
      aria-live="polite"
      aria-label={progress.title || 'Processing'}
    >
      <div
        className="w-full max-w-md rounded border p-5 shadow-xl space-y-3"
        style={{ backgroundColor: 'var(--eval-bg)', borderColor: 'var(--eval-border-strong)' }}
      >
        <div className="flex items-center gap-2.5">
          <LoaderCircle className="h-4 w-4 animate-spin shrink-0" style={{ color: 'var(--eval-accent)' }} />
          <h3 className="text-sm font-semibold truncate" style={{ color: 'var(--eval-ink)' }}>
            {progress.title || 'Processing…'}
          </h3>
          <span className="ml-auto text-xs font-mono font-semibold shrink-0" style={{ color: 'var(--eval-accent)' }}>
            {pct}%
          </span>
        </div>

        {(progress.fileName || progress.totalRows > 0) && (
          <div
            className="flex flex-wrap items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px]"
            style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-surface)', color: 'var(--eval-muted)' }}
          >
            <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
            {progress.fileName && (
              <span className="font-medium truncate max-w-[200px]" style={{ color: 'var(--eval-ink)' }}>
                {progress.fileName}
              </span>
            )}
            {progress.totalRows > 0 && (
              <span>
                {progress.fileName ? '· ' : ''}
                {progress.totalRows} row{progress.totalRows === 1 ? '' : 's'} found
              </span>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--eval-surface-muted)' }}>
            <div
              className="h-full transition-all duration-150"
              style={{ width: `${total > 0 ? pct : 35}%`, backgroundColor: 'var(--eval-accent)' }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono" style={{ color: 'var(--eval-muted)' }}>
            <span>
              {done} / {total} completed
            </span>
            <span>{remainingPct}% remaining</span>
          </div>
        </div>

        {progress.detail && (
          <p className="text-[11px] truncate" style={{ color: 'var(--eval-muted)' }}>
            {progress.detail}
          </p>
        )}
      </div>
    </div>
  );
}
