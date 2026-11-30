/** Preferences the desktop shell keeps itself (userData/prefs.json), edited from Settings > Desktop app. */
export interface DesktopPrefs {
  /** Flash the taskbar frame when something needs you and the window is not focused. */
  flash: boolean;
  /** Show the needs-you count on the taskbar icon (Windows overlay, Mac dock badge). */
  badge: boolean;
  /** Stop the computer sleeping while a chat is running. */
  keepAwake: boolean;
  /** Keep awake on battery too. */
  keepAwakeBattery: boolean;
  /** A tray icon with Show Fleet, New chat and Quit. */
  tray: boolean;
  /** Closing the window hides it to the tray instead of quitting. Needs the tray icon. */
  closeToTray: boolean;
  /** Global shortcut for Quick Entry, as an Electron accelerator ("Ctrl+Alt+Space"); empty is off. */
  hotkey: string;
}
export interface DesktopInfo { prefs: DesktopPrefs; version: string; platform: string; onBattery: boolean | null; hotkeyError: string }

/** The bridge desktop/preload.cjs exposes. Missing in a plain browser tab, so every use is guarded. */
export interface FleetDesktop {
  setTitleBar(color: string, symbolColor: string): void;
  getInfo(): Promise<DesktopInfo>;
  setPrefs(patch: Partial<DesktopPrefs>): Promise<DesktopInfo>;
  /** Tells the shell how many things need you (with a badge image as a PNG data URL) so it can flash and badge the taskbar. */
  setAttention(count: number, badge: string | null, alert: boolean): void;
  /** Tells the shell whether any chat is running, for keep-awake. */
  setBusy(busy: boolean): void;
  /** Quick Entry window: close it, or hand a started chat to the main window. */
  quickHide(): void;
  quickDone(chatId: string, title: string): void;
  /** Main window: the tray's New chat, or a chat started from Quick Entry. Returns the unsubscribe. */
  onCommand(cb: (cmd: { type: 'new-chat' } | { type: 'chat'; chatId: string; title: string } | { type: 'settings' }) => void): () => void;
  /** Quick Entry window: shown again by the hotkey. */
  onQuickShow(cb: () => void): () => void;
}

export const desktop: FleetDesktop | undefined = (window as { fleetDesktop?: FleetDesktop }).fleetDesktop;
/** True inside the Electron shell and new enough to have the Settings bridge (older installed shells only know setTitleBar). */
export const hasDesktopSettings = !!desktop?.getInfo;
