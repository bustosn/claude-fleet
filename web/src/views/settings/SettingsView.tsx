import { useEffect, useState } from 'react';
import { SECTIONS } from './sections';
import { settingsApi } from '../../lib/api';
import { useServerSettings } from './fields';
import { actions } from '../../lib/store';

/** The desktop shell's own version (it puts FleetDesktop/x.y.z in the user agent) when this page runs inside it. */
const shellVersion = /FleetDesktop\/([\w.+-]+)/.exec(navigator.userAgent)?.[1];

/** Settings: a section list on the left, the chosen section on the right. Sections live in sections.tsx. */
export function SettingsView({ section }: { section?: string }) {
  const server = useServerSettings();
  // The shell is built from desktop/ and does not update with the server, so a checkout newer than the installed app says so here.
  const [desktopVersion, setDesktopVersion] = useState('');
  useEffect(() => { if (shellVersion) settingsApi.build().then(b => setDesktopVersion(b.desktopVersion)).catch(() => {}); }, []);
  const outdated = !!shellVersion && !!desktopVersion && desktopVersion !== shellVersion;
  const sections = SECTIONS.filter(s => !s.show || s.show());
  const current = sections.find(s => s.id === section) || sections[0];
  return (
    <div className="grid min-h-0 grid-cols-[200px_1fr] overflow-hidden">
      <nav className="overflow-y-auto border-r border-line p-3" aria-label="Settings sections">
        <h1 className="m-0 mb-2 px-2 font-[var(--font-display)] text-[15px] font-semibold">Settings</h1>
        {sections.map(s => (
          <button key={s.id} className="row" aria-current={s.id === current.id ? 'true' : undefined} onClick={() => actions.go({ kind: 'settings', section: s.id })}>
            <s.icon size={14} className="text-fg-faint" aria-hidden="true" /><span className="grow">{s.label}</span>
          </button>
        ))}
      </nav>
      <div className="overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-[680px]">
          <h2 className="m-0 mb-1 font-[var(--font-display)] text-[16px] font-semibold">{current.label}</h2>
          {outdated && <div className="my-2 rounded-md border border-warn bg-warn-soft px-3 py-2 text-[12px]">Desktop shell is outdated — run <code className="mono">npm run desktop</code>. This app is {shellVersion}; the checkout has {desktopVersion}.</div>}
          {server.error && <p className="text-[12px] text-serious">Could not read the server's settings: {server.error}</p>}
          <current.component key={current.id} server={server} />
        </div>
      </div>
    </div>
  );
}
