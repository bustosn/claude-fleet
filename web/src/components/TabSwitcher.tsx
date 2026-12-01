import { shortPath } from '../lib/format';
import { useSwitcher } from '../lib/nav';
import { tabKey, useStore } from '../lib/store';
import { iconFor, tabLabel } from './TabStrip';

/** The Ctrl+Tab popup: recently used views, the next one highlighted. Shown while Ctrl is held; releasing it switches. */
export function TabSwitcher() {
  const sw = useSwitcher();
  const snap = useStore(s => s.snapshot);
  if (!sw) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-start justify-center pt-[16vh]">
      <div className="panel w-[380px] max-w-[94vw] overflow-hidden p-1 shadow-[var(--shadow)]" role="listbox" aria-label="Recent tabs">
        {sw.items.slice(0, 12).map((v, i) => {
          const label = tabLabel(v, snap), Icon = iconFor(v, label.state);
          return (
            <div key={v.kind === 'overview' ? 'overview' : tabKey(v)} role="option" aria-selected={i === sw.index} className="row h-8" aria-current={i === sw.index ? 'true' : undefined}>
              {label.state ? <span className="dot" data-s={label.state} aria-hidden="true" /> : <Icon size={13} className="shrink-0 text-fg-faint" aria-hidden="true" />}
              <span className="grow">{label.text}</span>
              <span className="truncate text-[11px] text-fg-faint max-w-[45%]">{v.kind === 'chat' || v.kind === 'resume' ? '' : shortPath(label.hint.split('\n')[0])}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
