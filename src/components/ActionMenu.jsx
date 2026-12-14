import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';

/** A small action menu rendered at the document layer so table/card overflow cannot clip it. */
export default function ActionMenu({ label = 'More actions', items = [], trigger = null, triggerClassName = '' }) {
  const buttonRef = useRef(null);
  const [position, setPosition] = useState(null);

  useEffect(() => {
    if (!position) return undefined;
    const close = (event) => {
      if (event.type === 'keydown' && event.key === 'Escape') setPosition(null);
      if (event.type === 'resize' || event.type === 'scroll') setPosition(null);
    };
    window.addEventListener('keydown', close);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('keydown', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [position]);

  const openMenu = () => {
    if (position) { setPosition(null); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(300, window.innerWidth - 24);
    const height = Math.min(items.length * 40 + 4, window.innerHeight - 24);
    const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
    const top = rect.bottom + height + 8 <= window.innerHeight
      ? rect.bottom + 6
      : Math.max(12, rect.top - height - 6);
    setPosition({ left, top });
  };

  return <>
    <button ref={buttonRef} type="button" onClick={openMenu} aria-label={label} aria-haspopup="menu" aria-expanded={Boolean(position)} className={`inline-flex items-center justify-center gap-2 rounded-lg p-2 hover:text-[var(--eval-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--eval-accent)] ${triggerClassName}`}>{trigger || <MoreHorizontal className="h-4 w-4"/>}</button>
    {position && createPortal(<>
      <button type="button" aria-label="Close menu" className="fixed inset-0 z-[99] cursor-default" onClick={()=>setPosition(null)}/>
      <div role="menu" className="eval-action-menu fixed z-[100] divide-y" style={{ ...position, borderColor: 'var(--eval-border)' }}>
        {items.map((item) => {
          const Icon = item.icon;
          return <button key={item.label} type="button" role="menuitem" disabled={item.disabled} onClick={()=>{setPosition(null);item.onSelect?.()}} className={`flex min-h-10 w-full items-center gap-2 px-3 py-2.5 text-left text-sm transition-colors hover:bg-[var(--eval-surface-muted)] disabled:cursor-wait disabled:opacity-60 ${item.danger?'text-red-700':''}`} style={{ borderColor: 'var(--eval-border)' }}>
            {Icon && <Icon className={`h-4 w-4 shrink-0 ${item.loading?'animate-spin':''}`}/>}<span className="whitespace-nowrap">{item.label}</span>
          </button>;
        })}
      </div>
    </>, document.body)}
  </>;
}
