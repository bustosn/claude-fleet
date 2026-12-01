import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { settingsApi } from '../lib/api';
import { useStore } from '../lib/store';

/** "Fleet was updated — Reload": the web build the server serves now is not the one this page loaded. Checked every minute and whenever the live feed reconnects
 *  (a restart for `npm run ship` drops it). The first answer is the baseline, so it only appears after a change. */
export function UpdateNotice() {
  const live = useStore(s => s.live);
  const loaded = useRef<string | null>(null);
  const [stale, setStale] = useState(false);
  const check = () => settingsApi.build().then(b => { if (loaded.current == null) loaded.current = b.id; else if (b.id !== loaded.current) setStale(true); }).catch(() => {});
  useEffect(() => { check(); const t = setInterval(check, 60000); return () => clearInterval(t); }, []);
  useEffect(() => { if (live) check(); }, [live]);
  if (!stale) return null;
  return (
    <button className="chip warn fixed bottom-10 right-4 z-50 h-7 px-3 text-[12px] shadow-[var(--shadow)]" onClick={() => location.reload()} title="Load the new version. Chats keep running.">
      <RefreshCw size={12} aria-hidden="true" /> Fleet was updated — Reload
    </button>
  );
}
