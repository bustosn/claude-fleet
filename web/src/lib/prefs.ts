import { useSyncExternalStore } from 'react';

/** Per-browser preferences (localStorage), as opposed to fleet.config.json, which belongs to the server. Settings edits these. */
export interface Prefs {
  notify: {
    /** Per type: a tool is waiting for permission; a question or plan is waiting; a chat finished; a board task is ready, blocked or failed; a herdr agent needs you or finished. */
    perm: boolean; question: boolean; finished: boolean; task: boolean; herdr: boolean;
    /** Skip notifications while this window has focus. */
    onlyUnfocused: boolean;
    sound: boolean; volume: number;
    /** Quiet hours silence sound and toasts between `from` and `to` ("HH:MM"; may cross midnight). */
    quiet: { on: boolean; from: string; to: string };
  };
  appearance: { scale: number; compact: boolean };
  /** Chats whose notifications are off, by session id (chat id until the first turn gives it one). */
  muted: string[];
}
export type NotifyKind = 'perm' | 'question' | 'finished' | 'task' | 'herdr';

export const SCALES = [{ v: 0.9, label: 'Small' }, { v: 1, label: 'Default' }, { v: 1.1, label: 'Large' }, { v: 1.25, label: 'Extra large' }];
const DEFAULTS: Prefs = {
  notify: { perm: true, question: true, finished: true, task: true, herdr: true, onlyUnfocused: false, sound: false, volume: 0.5, quiet: { on: false, from: '22:00', to: '07:00' } },
  appearance: { scale: 1, compact: false }, muted: [],
};

const KEY = 'fleet.prefs';
const load = (): Prefs => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { notify: { ...DEFAULTS.notify, ...raw.notify, quiet: { ...DEFAULTS.notify.quiet, ...raw.notify?.quiet } }, appearance: { ...DEFAULTS.appearance, ...raw.appearance }, muted: Array.isArray(raw.muted) ? raw.muted.map(String) : [] };
  } catch { return DEFAULTS; }
};
let prefs = load();
const listeners = new Set<() => void>();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {} };

export const getPrefs = () => prefs;
export const usePrefs = <T,>(sel: (p: Prefs) => T): T => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => sel(prefs), () => sel(prefs));

function change(next: Prefs) { prefs = next; save(); applyAppearance(); for (const l of listeners) l(); }
export const setNotify = (patch: Partial<Omit<Prefs['notify'], 'quiet'>> & { quiet?: Partial<Prefs['notify']['quiet']> }) =>
  change({ ...prefs, notify: { ...prefs.notify, ...patch, quiet: { ...prefs.notify.quiet, ...patch.quiet } } });
export const setAppearance = (patch: Partial<Prefs['appearance']>) => change({ ...prefs, appearance: { ...prefs.appearance, ...patch } });

// A tab open in another window follows changes made here.
addEventListener('storage', e => { if (e.key === KEY) { prefs = load(); applyAppearance(); for (const l of listeners) l(); } });

/** Text size scales the whole UI through `zoom` on #root (see styles.css); compact tightens row height. Called at startup and on every change. */
export function applyAppearance() {
  const d = document.documentElement;
  d.style.setProperty('--ui-scale', String(prefs.appearance.scale));
  if (prefs.appearance.compact) d.dataset.density = 'compact'; else delete d.dataset.density;
}

// Per-chat mute. Mount `<MuteBell chat={...} />` (components/MuteBell.tsx) in the chat header, or call these.
export const isMuted = (...keys: (string | null | undefined)[]) => keys.some(k => !!k && prefs.muted.includes(k));
export const useMuted = (...keys: (string | null | undefined)[]) => usePrefs(p => keys.some(k => !!k && p.muted.includes(k)));
/** Turns notifications for a chat off or on. Pass its session id and chat id; both are cleared on unmute. */
export function setMuted(on: boolean, ...keys: (string | null | undefined)[]) {
  const ks = keys.filter((k): k is string => !!k);
  change({ ...prefs, muted: on ? [...new Set([...prefs.muted, ks[0]])].slice(-500) : prefs.muted.filter(m => !ks.includes(m)) });
}

const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export function inQuietHours(now = new Date()) {
  const q = prefs.notify.quiet;
  if (!q.on) return false;
  const t = now.getHours() * 60 + now.getMinutes(), a = minutes(q.from), b = minutes(q.to);
  return a === b ? false : a < b ? t >= a && t < b : t >= a || t < b;
}

/** Whether to alert for this kind of event now: the type is on, no chat in `keys` is muted, it is not quiet hours, and (when set) the window is not focused. */
export function shouldAlert(kind: NotifyKind, ...keys: (string | null | undefined)[]) {
  const n = prefs.notify;
  return n[kind] && !isMuted(...keys) && !inQuietHours() && !(n.onlyUnfocused && document.hasFocus());
}

let audio: AudioContext | null = null;
/** A short two-note chime made with WebAudio, so there is no sound file to ship. */
export function playChime(volume = prefs.notify.volume) {
  try {
    audio ||= new AudioContext();
    void audio.resume();
    const t0 = audio.currentTime;
    for (const [i, hz] of [880, 1318.5].entries()) {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = 'sine'; osc.frequency.value = hz;
      const at = t0 + i * 0.13, peak = Math.max(0.0001, volume * 0.35);
      gain.gain.setValueAtTime(0.0001, at); gain.gain.exponentialRampToValueAtTime(peak, at + 0.015); gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
      osc.connect(gain).connect(audio.destination); osc.start(at); osc.stop(at + 0.55);
    }
  } catch {}
}
