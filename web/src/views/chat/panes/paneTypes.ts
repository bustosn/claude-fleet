import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/** What a chat pane needs to know about its chat. ChatView's `chatId` and the summary's `cwd` are enough. */
export interface PaneChat { id: string; cwd: string }

/** Metadata the pane host registers. `render` gets the chat and returns the pane body; the host owns the tab, header and toggle. */
export interface PaneDef {
  id: string; label: string; icon: LucideIcon;
  /** Display string only; the host binds the key. */
  shortcut?: string;
  render: (chat: PaneChat) => ReactNode;
}
