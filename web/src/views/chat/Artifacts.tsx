import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { chatArtifacts } from '../../lib/artifacts';

/** Header button: one artifact opens it in the browser, several drop down a list to pick from. Hidden until the chat has published one. */
export function ArtifactsButton({ entries }: { entries: Parameters<typeof chatArtifacts>[0] }) {
  const links = useMemo(() => chatArtifacts(entries), [entries]);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  if (links.length === 0) return null;
  if (links.length === 1) {
    return <a className="btn sm ghost" href={links[0].url} target="_blank" rel="noreferrer" title={`Open "${links[0].title}" in the browser`}><ExternalLink size={13} aria-hidden="true" /> Artifact</a>;
  }
  return (
    <span ref={box} className="relative inline-flex shrink-0">
      <button className="btn sm ghost" aria-expanded={open} aria-haspopup="menu" title="Open one of this chat's artifacts in the browser" onClick={() => setOpen(o => !o)}>
        <ExternalLink size={13} aria-hidden="true" /> Artifacts ({links.length}) <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" aria-label="Artifacts in this chat" className="panel absolute right-0 top-full z-30 mt-1 w-[320px] py-1 text-[12px] text-fg shadow-[var(--shadow)]">
          {[...links].reverse().map(l => (
            <a key={l.url} role="menuitem" className="block truncate px-3 py-1.5 hover:bg-hover" href={l.url} target="_blank" rel="noreferrer" title={l.url} onClick={() => setOpen(false)}>{l.title}</a>
          ))}
        </div>
      )}
    </span>
  );
}
