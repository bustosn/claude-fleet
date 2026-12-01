import { actions } from './store';
import { POPOUT } from './popout';
import { installShortcuts, registerLocalShortcut, registerShortcut } from './shortcuts';
import { registerNavShortcuts } from './nav';
import { toggleShortcuts } from '../components/ShortcutsOverlay';

/** The app-wide shortcuts that are not about tabs. Called once from the app root. Others register theirs with registerShortcut (lib/shortcuts.ts). */
export function registerAppShortcuts() {
  installShortcuts();
  registerShortcut({ id: 'app.palette', label: 'Jump to (command palette)', group: 'General', keys: 'Mod+K', handler: () => actions.setPalette(true) });
  registerShortcut({ id: 'app.shortcuts', label: 'Keyboard shortcuts', group: 'General', keys: 'Mod+/', handler: () => toggleShortcuts() });
  if (!POPOUT) registerShortcut({ id: 'app.sidebar', label: 'Show or hide the sidebar', group: 'General', keys: 'Mod+B', handler: () => actions.toggleSidebar() });
  registerNavShortcuts();
  // Handled where the key is pressed; listed in the overlay only.
  registerLocalShortcut({ group: 'Composer', keys: 'Up / Down', label: 'Earlier and later prompts of this chat' });
  registerLocalShortcut({ group: 'Composer', keys: 'Ctrl+R', label: 'Search earlier prompts' });
  registerLocalShortcut({ group: 'Composer', keys: 'Enter (while Claude works)', label: 'Queue the message' });
  registerLocalShortcut({ group: 'Composer', keys: 'Esc (while Claude works)', label: 'Stop the response' });
  registerLocalShortcut({ group: 'Composer', keys: 'Esc Esc (empty box)', label: 'Rewind to an earlier message' });
  registerLocalShortcut({ group: 'Composer', keys: 'Ctrl+Shift+M', label: 'Model menu' });
  registerLocalShortcut({ group: 'Composer', keys: 'Ctrl+Shift+E', label: 'Effort menu' });
  registerLocalShortcut({ group: 'Composer', keys: 'Ctrl+Shift+P', label: 'Permission mode menu' });
  registerLocalShortcut({ group: 'Composer', keys: 'Ctrl+Shift+F', label: 'Toggle fast mode' });
  registerLocalShortcut({ group: 'Composer', keys: 'Ctrl+Shift+Space', label: 'Start or finish dictation' });
  registerLocalShortcut({ group: 'Composer', keys: 'Shift+Tab', label: 'Cycle permission mode' });
  registerLocalShortcut({ group: 'Chat', keys: 'Ctrl+F', label: 'Find in chat' });
  registerLocalShortcut({ group: 'Chat', keys: 'Ctrl+O', label: 'Cycle view mode (Normal, Verbose, Focus)' });
  registerLocalShortcut({ group: 'Chat', keys: 'Alt+G', label: 'Changes pane' });
  registerLocalShortcut({ group: 'Chat', keys: 'Alt+P', label: 'Pull request pane' });
  registerLocalShortcut({ group: 'Chat', keys: 'Alt+T', label: 'Terminal pane' });
  registerLocalShortcut({ group: 'Chat', keys: 'Alt+I', label: 'Details pane' });
}
