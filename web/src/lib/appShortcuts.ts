import { actions } from './store';
import { POPOUT } from './popout';
import { installShortcuts, registerShortcut } from './shortcuts';
import { registerNavShortcuts } from './nav';
import { toggleShortcuts } from '../components/ShortcutsOverlay';

/** The app-wide shortcuts that are not about tabs. Called once from the app root. Others register theirs with registerShortcut (lib/shortcuts.ts). */
export function registerAppShortcuts() {
  installShortcuts();
  registerShortcut({ id: 'app.palette', label: 'Jump to (command palette)', group: 'General', keys: 'Mod+K', handler: () => actions.setPalette(true) });
  registerShortcut({ id: 'app.search-chats', label: 'Search in conversations', group: 'General', keys: 'Mod+Shift+F', handler: () => actions.setPalette(true, '?') });
  registerShortcut({ id: 'app.shortcuts', label: 'Keyboard shortcuts', group: 'General', keys: 'Mod+/', handler: () => toggleShortcuts() });
  if (!POPOUT) registerShortcut({ id: 'app.sidebar', label: 'Show or hide the sidebar', group: 'General', keys: 'Mod+B', handler: () => actions.toggleSidebar() });
  registerNavShortcuts();
}
