// The panes beside a chat. Each pane module registers itself on import; add new ones here.
import './ChangesPane';
import './PrPane';
import './DetailsPane';
import './ArtifactPane';
import './NotesPane';
import './panes/TerminalPane';

export { PaneButtons, PaneHost, openPane, closePane, registerPane, usePaneArg, type PaneContext, type PaneDef } from './Panes';
export { openInChanges } from './changesData';
