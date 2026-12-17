import { useEffect, useState } from 'react';
import { AppWindow, ExternalLink, RefreshCw } from 'lucide-react';
import { api, type FilePreview } from '../../lib/api';
import { registerPane, usePaneArg, type PaneContext } from './Panes';

// The artifacts this chat published, shown beside it. The frame runs the local file each one was published from (the page's sibling files load too),
// in the same sandbox as the file viewer plus the CDNs artifacts may use. What needs claude.ai itself (saved state, asking Claude) only works at the published link.

function ArtifactPane({ ctx }: { ctx: PaneContext }) {
  const links = ctx.artifacts;
  const asked = usePaneArg<string>(ctx.chatId, 'artifact');
  const [pick, setPick] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [file, setFile] = useState<FilePreview | 'missing' | null>(null);

  // A link opened from elsewhere wins once; after that the newest publish, unless the reader chose another.
  const [seenAt, setSeenAt] = useState(0);
  useEffect(() => { if (asked && asked.at !== seenAt) { setSeenAt(asked.at); setPick(asked.arg); } }, [asked, seenAt]);
  const cur = links.find(l => l.url === pick) || links[links.length - 1];

  useEffect(() => {
    if (!cur?.path) { setFile(null); return; }
    let live = true; setFile(null);
    api.file(ctx.chatId, cur.path).then(f => live && setFile(f), () => live && setFile('missing'));
    return () => { live = false; };
  }, [ctx.chatId, cur?.path, cur?.versions]);

  if (!cur) return <div className="p-4 text-[12px] text-fg-faint">Nothing published yet. When Claude publishes an artifact in this chat, it shows here.</div>;
  const abs = file && file !== 'missing' ? file.abs : null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1.5 border-b border-line px-3 py-1.5 text-[12px]">
        {links.length > 1
          ? <select className="input min-w-0 flex-1 py-0.5" value={cur.url} onChange={e => setPick(e.target.value)} aria-label="Artifact">
              {[...links].reverse().map(l => <option key={l.url} value={l.url}>{l.title}</option>)}</select>
          : <span className="min-w-0 flex-1 truncate font-semibold" title={cur.title}>{cur.title}</span>}
        <button className="iconbtn h-6 w-6" onClick={() => setReload(n => n + 1)} title="Reload" aria-label="Reload the artifact"><RefreshCw size={13} aria-hidden="true" /></button>
        <a className="iconbtn h-6 w-6" href={cur.url} target="_blank" rel="noreferrer" title="Open the published page in the browser" aria-label="Open in the browser"><ExternalLink size={13} aria-hidden="true" /></a>
      </div>
      <div className="min-h-0 flex-1">
        {abs
          ? <iframe key={`${cur.url}:${cur.versions}:${reload}`} src={api.filePageUrl(ctx.chatId, abs, cur.versions * 1000 + reload, true)} sandbox="allow-scripts" referrerPolicy="no-referrer"
              title={cur.title} className="h-full w-full border-0 bg-white" />
          : <div className="p-4 text-[12px] text-fg-faint">
              {!cur.path ? 'This artifact was published from more than one file or from a path Fleet cannot see, so there is no local copy to show. '
                : file === 'missing' ? `The source file ${cur.path} no longer exists on this machine. ` : 'Loading… '}
              <a className="text-accent underline" href={cur.url} target="_blank" rel="noreferrer">Open the published page</a>
            </div>}
      </div>
    </div>
  );
}

registerPane({
  id: 'artifact', label: 'Artifacts', icon: AppWindow, shortcut: 'Alt+A', order: 40, render: ctx => <ArtifactPane ctx={ctx} />,
  // Nothing to show until the chat has published something.
  button: (ctx, { open, toggle }) => ctx.artifacts.length === 0 ? null
    : <button className={`iconbtn pane-btn ${open ? 'on' : ''}`} onClick={toggle} aria-pressed={open} title="Artifacts (Alt+A)" aria-label="Artifacts"><AppWindow size={15} aria-hidden="true" /></button>,
});
