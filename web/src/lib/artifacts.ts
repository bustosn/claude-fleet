/** `path` is the local file the page was published from, as Claude wrote it. `versions` counts publishes of this URL, so a pane can reload when it rises. */
export type ArtifactLink = { url: string; title: string; path?: string; versions: number };

const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+/;

/** The server keeps a tool call's input as one summary string: the bare file_path when there is one, otherwise the input as JSON. Accept both. */
const fromInput = (input: string, url: string): { title: string; path?: string } => {
  let path: unknown = /^[{[]/.test(input.trim()) ? undefined : input.trim();
  if (path === undefined) {
    try { path = (JSON.parse(input) as { file_path?: unknown }).file_path; } catch { /* truncated JSON; fall through */ }
  }
  if (typeof path === 'string' && /[\\/]/.test(path)) {
    const name = path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
    if (name) return { title: name, path: /\.html?$/i.test(path) ? path : undefined };
  }
  return { title: `Artifact ${url.slice(-6)}` };
};

/** The artifacts this chat has published, oldest first, once per URL. Reads the Artifact tool's result text, so it needs no server support. */
export function chatArtifacts(entries: readonly { k: string; name?: string; input?: string; result?: { text: string; isError: boolean } }[]): ArtifactLink[] {
  const seen = new Map<string, ArtifactLink>();
  for (const e of entries) {
    if (e.k !== 'tool' || e.name !== 'Artifact' || !e.result || e.result.isError) continue;
    const url = e.result.text.match(ARTIFACT_URL)?.[0];
    if (!url) continue;
    const { title, path } = fromInput(e.input || '', url);
    const prev = seen.get(url);
    // A later publish of the same page keeps its link and takes the newest name and source file.
    seen.set(url, { url, title, path: path ?? prev?.path, versions: (prev?.versions ?? 0) + 1 });
  }
  return [...seen.values()];
}
