import { useEffect, useState, type ComponentType, type KeyboardEvent } from 'react';
import { AppWindow, Bell, GitBranch, GitPullRequest, Keyboard, Palette, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { actions, useStore, type Theme } from '../../lib/store';
import { SCALES, playChime, setAppearance, setNotify, usePrefs } from '../../lib/prefs';
import { settingsApi, type BuildInfo } from '../../lib/api';
import { desktop, hasDesktopSettings, type DesktopInfo, type DesktopPrefs } from '../../lib/desktop';
import { MOD } from '../../lib/platform';
import { DraftInput, Row, Select, Toggle, type useServerSettings } from './fields';

/** To add a Settings section: write a component taking `{ server }` (the config-backed values and `save`) built from Row / Toggle / DraftInput / Select
 *  (client-only prefs come from lib/prefs.ts), then add one entry to SECTIONS. `show` hides it where it does not apply. */
export type ServerSettings = ReturnType<typeof useServerSettings>;
export interface Section { id: string; label: string; icon: LucideIcon; show?: () => boolean; component: ComponentType<{ server: ServerSettings }> }

const MODELS = ['fable', 'opus', 'sonnet', 'haiku', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const num = (min: number, max: number, v: string, fallback: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
const Loading = () => <p className="text-[12px] text-fg-faint">Loading…</p>;

function General({ server: { info, save } }: { server: ServerSettings }) {
  if (!info) return <Loading />;
  const v = info.values;
  return (
    <>
      <Row label="Default model" help="What new chats and board tasks start with. An alias (fable, opus, sonnet, haiku) follows the latest version.">
        <DraftInput value={v['dispatch.defaultModel']} list="fleet-models" onCommit={x => save({ dispatch: { defaultModel: x } })} />
        <datalist id="fleet-models">{MODELS.map(m => <option key={m} value={m} />)}</datalist>
      </Row>
      <Row label="Default permission mode" help="How new chats ask before running tools. Auto decides for itself; Ask prompts for each tool.">
        <Select label="Default permission mode" value={v['dispatch.permissionMode']} onChange={x => save({ dispatch: { permissionMode: x } })}
          options={[{ v: 'auto', label: 'auto' }, { v: 'default', label: 'ask' }, { v: 'acceptEdits', label: 'acceptEdits' }, { v: 'plan', label: 'plan' }]} />
      </Row>
      <Row label="Max concurrent" help="Board tasks that run at once. The rest wait their turn.">
        <DraftInput type="number" width={80} min={1} max={32} value={v['dispatch.maxConcurrent']} onCommit={x => save({ dispatch: { maxConcurrent: num(1, 32, x, v['dispatch.maxConcurrent']) } })} />
      </Row>
      <Row label="Archive conversations after" help="Saved conversations idle this many days move to Archived. 0 turns it off.">
        <DraftInput type="number" width={80} min={0} max={3650} value={v['conversations.archiveAfterDays']} onCommit={x => save({ conversations: { archiveAfterDays: num(0, 3650, x, v['conversations.archiveAfterDays']) } })} />
        <span className="text-[12px] text-fg-faint">days</span>
      </Row>
      <Row label="Claude in Chrome" help="Chats start with --chrome so they can drive your Chrome. Applies to chats started from now on.">
        <Toggle label="Claude in Chrome" on={v.claudeInChrome} onChange={x => save({ claudeInChrome: x })} />
      </Row>
      <Row label="Repos folder" help="Where Fleet looks for git repos. Change it in fleet.config.json and restart.">
        <code className="mono max-w-[320px] truncate text-fg-muted" title={info.reposRoot}>{info.reposRoot}</code>
      </Row>
      <p className="mt-3 text-[11px] text-fg-faint">Saved to <code className="mono">{info.file}</code>; other keys in it are left alone.</p>
    </>
  );
}

function Appearance() {
  const theme = useStore(s => s.theme);
  const { scale, compact } = usePrefs(p => p.appearance);
  return (
    <>
      <Row label="Theme" help="System follows the operating system.">
        <Select<Theme> label="Theme" value={theme} onChange={actions.setTheme} options={[{ v: 'system', label: 'System' }, { v: 'light', label: 'Light' }, { v: 'dark', label: 'Dark' }]} />
      </Row>
      <Row label="Text size" help={`Scales the whole app. In the desktop app, ${MOD}= ${MOD}- and ${MOD}0 zoom the window as well.`}>
        <Select<number> label="Text size" value={scale} onChange={v => setAppearance({ scale: v })} options={SCALES.map(s => ({ v: s.v, label: s.label }))} />
      </Row>
      <Row label="Compact lists" help="Tighter rows in the sidebar and lists.">
        <Toggle label="Compact lists" on={compact} onChange={v => setAppearance({ compact: v })} />
      </Row>
    </>
  );
}

function Notifications() {
  const n = usePrefs(p => p.notify);
  const [perm, setPerm] = useState<string>(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  const T = (kind: 'perm' | 'question' | 'finished' | 'task' | 'herdr', label: string, help: string) => (
    <Row label={label} help={help}><Toggle label={label} on={n[kind]} onChange={v => setNotify({ [kind]: v })} /></Row>
  );
  return (
    <>
      {perm !== 'granted' && (
        <Row label="Desktop notifications" help={perm === 'denied' ? 'Blocked for this site. Allow notifications in the browser or app site settings.' : perm === 'unsupported' ? 'This browser has no notifications; the chime and tab count still work.' : 'The browser has not been allowed to show them yet.'}>
          {perm === 'default' && <button className="btn sm" onClick={() => Notification.requestPermission().then(setPerm)}>Allow</button>}
        </Row>
      )}
      {T('perm', 'Needs permission', 'A chat is waiting for you to approve a tool.')}
      {T('question', 'Question or plan', 'A chat asked a question or has a plan to review.')}
      {T('finished', 'Chat finished', 'A chat finished its turn while you were elsewhere.')}
      {T('task', 'Board tasks', 'A task is ready for review, blocked or failed.')}
      {T('herdr', 'herdr agents', 'A herdr agent needs you or finished.')}
      <Row label="Only when Fleet is not focused" help="No notification or chime while this window is the one you are using.">
        <Toggle label="Only when Fleet is not focused" on={n.onlyUnfocused} onChange={v => setNotify({ onlyUnfocused: v })} />
      </Row>
      <Row label="Chime" help="A short sound with each notification.">
        <button className="btn sm" onClick={() => playChime(n.volume)}>Test</button>
        <input type="range" min={0.05} max={1} step={0.05} value={n.volume} aria-label="Chime volume" style={{ width: 90 }} disabled={!n.sound} onChange={e => setNotify({ volume: Number(e.target.value) })} onPointerUp={() => playChime()} />
        <Toggle label="Chime" on={n.sound} onChange={v => setNotify({ sound: v })} />
      </Row>
      <Row label="Quiet hours" help="No chime or notifications between these times. The taskbar flash is held too.">
        <input className="input" type="time" aria-label="Quiet hours from" value={n.quiet.from} disabled={!n.quiet.on} onChange={e => e.target.value && setNotify({ quiet: { from: e.target.value } })} />
        <span className="text-[12px] text-fg-faint">to</span>
        <input className="input" type="time" aria-label="Quiet hours to" value={n.quiet.to} disabled={!n.quiet.on} onChange={e => e.target.value && setNotify({ quiet: { to: e.target.value } })} />
        <Toggle label="Quiet hours" on={n.quiet.on} onChange={v => setNotify({ quiet: { on: v } })} />
      </Row>
      <p className="mt-3 text-[11px] text-fg-faint">Mute one chat from its right-click menu in Recent conversations, or the bell in its header.</p>
    </>
  );
}

const KEY_NAMES: Record<string, string> = { Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Return', Backquote: '`', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\' };
/** Turns a key press into an Electron accelerator ("Ctrl+Alt+Space"), or null while only modifiers are down or there is no modifier. */
function accelerator(e: KeyboardEvent): string | null {
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return null;
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean) as string[];
  const c = e.code;
  const key = c.startsWith('Key') ? c.slice(3) : c.startsWith('Digit') ? c.slice(5) : /^F\d+$/.test(c) ? c : KEY_NAMES[c];
  return key && mods.length ? [...mods, key].join('+') : null;
}

type Toggles = 'flash' | 'badge' | 'keepAwake' | 'keepAwakeBattery' | 'tray' | 'closeToTray';
function DesktopApp() {
  const [info, setInfo] = useState<DesktopInfo | null>(null);
  const [build, setBuild] = useState<BuildInfo | null>(null);
  useEffect(() => { desktop?.getInfo().then(setInfo).catch(() => {}); settingsApi.build().then(setBuild).catch(() => {}); }, []);
  if (!info) return <Loading />;
  const set = (patch: Partial<DesktopPrefs>) => desktop!.setPrefs(patch).then(setInfo).catch(e => actions.toast(e.message, 'error'));
  const p = info.prefs;
  const outdated = !!build?.desktopVersion && build.desktopVersion !== info.version;
  const T = (k: Toggles, label: string, help: string, disabled = false) => (
    <Row label={label} help={help}><Toggle label={label} on={p[k]} disabled={disabled} onChange={v => set({ [k]: v })} /></Row>
  );
  return (
    <>
      {outdated && <div className="mb-3 rounded-md border border-warn bg-warn-soft px-3 py-2 text-[12px]">Desktop shell is outdated (running {info.version}, this checkout has {build!.desktopVersion}). Run <code className="mono">npm run desktop</code> to rebuild it.</div>}
      {T('flash', 'Flash the taskbar', 'When something needs you and Fleet is not focused.')}
      {T('badge', 'Needs-you badge', info.platform === 'win32' ? 'The count on the taskbar icon.' : 'The count on the dock icon.')}
      {T('keepAwake', 'Keep the computer awake', 'While any chat is running, so it does not sleep mid-task. The screen can still turn off.')}
      {T('keepAwakeBattery', 'Keep awake on battery too', info.onBattery == null ? 'When off, a computer running on battery may sleep.' : info.onBattery ? 'Running on battery right now.' : 'On mains power right now.', !p.keepAwake)}
      {T('tray', 'Tray icon', 'Show Fleet, New chat and Quit from the system tray.')}
      {T('closeToTray', 'Close to tray', 'Closing the window hides it; chats keep going either way. Quit from the tray.', !p.tray)}
      <Row label="Quick Entry shortcut" help={<>A global shortcut that opens a small prompt box over any app. Enter starts a chat, Esc hides it. {info.hotkeyError && <span className="text-serious">{info.hotkeyError}</span>}</>}>
        <input className="input" style={{ width: 170 }} readOnly value={p.hotkey} placeholder="Off" aria-label="Quick Entry shortcut" title="Click, then press the shortcut"
          onKeyDown={e => { if (e.key === 'Tab') return; e.preventDefault(); const a = accelerator(e); if (a) set({ hotkey: a }); }} />
        <button className="btn sm" disabled={!p.hotkey} onClick={() => set({ hotkey: '' })}>Off</button>
        <button className="btn sm" disabled={p.hotkey === 'Ctrl+Alt+Space'} onClick={() => set({ hotkey: 'Ctrl+Alt+Space' })}>Reset</button>
      </Row>
      <p className="mt-3 text-[11px] text-fg-faint">Fleet desktop {info.version}. {MOD}= and {MOD}- zoom, {MOD}0 resets, F11 toggles full screen.</p>
    </>
  );
}

function Worktrees({ server: { info, save } }: { server: ServerSettings }) {
  if (!info) return <Loading />;
  const v = info.values;
  return (
    <>
      <Row label="Branch prefix" help="New worktree branches start with this, like fleet/fix-login.">
        <DraftInput value={v['worktrees.branchPrefix']} onCommit={x => save({ worktrees: { branchPrefix: x } })} />
      </Row>
      <Row label="Clean up worktrees idle for" help="Worktrees Fleet made that sit idle this long are removed. 0 keeps them forever.">
        <DraftInput type="number" width={80} min={0} max={8760} value={v['worktrees.reapAfterHours']} onCommit={x => save({ worktrees: { reapAfterHours: num(0, 8760, x, v['worktrees.reapAfterHours']) } })} />
        <span className="text-[12px] text-fg-faint">hours</span>
      </Row>
    </>
  );
}

function PullRequests({ server: { info, save } }: { server: ServerSettings }) {
  if (!info) return <Loading />;
  return (
    <Row label="Archive a chat when its PR closes" help="When a pull request a chat opened is merged or closed, its conversation moves to Archived.">
      <Toggle label="Archive when PR closes" on={info.values['prs.autoArchiveOnClose']} onChange={x => save({ prs: { autoArchiveOnClose: x } })} />
    </Row>
  );
}

function Shortcuts() {
  return (
    <Row label="Keyboard shortcuts" help={`All the shortcuts in one list. ${MOD}K jumps anywhere, ${MOD}, opens Settings.`}>
      <button className="btn sm" onClick={() => window.dispatchEvent(new Event('fleet:shortcuts'))}>Show shortcuts</button>
    </Row>
  );
}

export const SECTIONS: Section[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, component: General },
  { id: 'appearance', label: 'Appearance', icon: Palette, component: Appearance },
  { id: 'notifications', label: 'Notifications', icon: Bell, component: Notifications },
  { id: 'desktop', label: 'Desktop app', icon: AppWindow, show: () => hasDesktopSettings, component: DesktopApp },
  { id: 'worktrees', label: 'Worktrees', icon: GitBranch, component: Worktrees },
  { id: 'prs', label: 'Pull requests', icon: GitPullRequest, component: PullRequests },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: Keyboard, component: Shortcuts },
];
