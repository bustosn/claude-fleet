import { useEffect, useRef, useState } from 'react';
import { actions } from '../../lib/store';

const Ctor: any = typeof window === 'undefined' ? null : (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

/** Voice dictation with the browser's speech recognition: words stream into the message box at the cursor as you speak (interim text included).
 *  Toggle again to keep what was heard, `cancel` to put the box back as it was. Typing while it listens ends it (`detach`).
 *  Chromium sends the audio to a Google service; in the desktop app that call often fails with a "network" error, so that case points to Windows dictation. */
export function useDictation(text: string, setText: (t: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<any>(null);
  const latest = useRef(text); latest.current = text;
  const base = useRef({ text: '', caret: 0 });
  const live = useRef(false); // false once cancelled or detached, so late results do not rewrite the box
  const stop = (abort: boolean) => { const r = rec.current; rec.current = null; if (!r) return; if (abort) live.current = false; try { abort ? r.abort() : r.stop(); } catch { /* already stopped */ } };
  useEffect(() => () => stop(true), []);

  const start = () => {
    const el = document.activeElement as HTMLTextAreaElement | null;
    const t = latest.current;
    base.current = { text: t, caret: el?.tagName === 'TEXTAREA' && el.value === t && el.selectionStart != null ? el.selectionStart : t.length };
    const r = new Ctor(); r.continuous = true; r.interimResults = true; r.lang = navigator.language || 'en-US';
    live.current = true;
    r.onresult = (ev: any) => {
      if (!live.current) return;
      let spoken = '';
      for (let i = 0; i < ev.results.length; i++) spoken += ev.results[i][0].transcript;
      const { text: b, caret } = base.current, pre = b.slice(0, caret), post = b.slice(caret), say = spoken.trim();
      setText(pre + (say && pre && !/\s$/.test(pre) ? ' ' : '') + say + (say && post && !/^\s/.test(post) ? ' ' : '') + post);
    };
    r.onerror = (ev: any) => {
      if (ev.error === 'network') actions.toast('Speech recognition cannot reach its service from this app. Use Windows dictation instead: click the message box and press Win+H.', 'error');
      else if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') actions.toast('Microphone access is blocked. Allow it for this app, or use Windows dictation (Win+H).', 'error');
      else if (ev.error !== 'no-speech' && ev.error !== 'aborted') actions.toast(`Dictation stopped: ${ev.error}`, 'error');
    };
    r.onend = () => { if (rec.current === r) rec.current = null; setListening(false); };
    try { r.start(); rec.current = r; setListening(true); } catch (e: any) { actions.toast(`Could not start dictation: ${e.message}`, 'error'); }
  };

  return {
    supported: !!Ctor, listening,
    toggle: () => { if (!Ctor) return; if (rec.current) stop(false); else start(); },
    /** Esc: stop listening and put the box back as it was before dictation began. */
    cancel: () => { if (!rec.current) return; setText(base.current.text); stop(true); setListening(false); },
    /** The person started typing: stop listening, keep what is in the box. */
    detach: () => { if (!rec.current) return; stop(true); setListening(false); },
  };
}
