export type ArtifactLink = { url: string; title: string };

const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+/;

const titleFromInput = (input: string, url: string): string => {
  try {
    const path = (JSON.parse(input) as { file_path?: unknown }).file_path;
    if (typeof path === 'string') {
      const name = path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      if (name) return name;
    }
  } catch { /* input is not JSON; fall through */ }
  return `Artifact ${url.slice(-6)}`;
};

/** The artifacts this chat has published, oldest first, once per URL. Reads the Artifact tool's result text, so it needs no server support. */
export function chatArtifacts(entries: readonly { k: string; name?: string; input?: string; result?: { text: string; isError: boolean } }[]): ArtifactLink[] {
  const seen = new Map<string, ArtifactLink>();
  for (const e of entries) {
    if (e.k !== 'tool' || e.name !== 'Artifact' || !e.result || e.result.isError) continue;
    const url = e.result.text.match(ARTIFACT_URL)?.[0];
    if (!url) continue;
    const title = titleFromInput(e.input || '', url);
    // A later publish of the same page keeps its link and takes the newest name.
    seen.set(url, { url, title });
  }
  return [...seen.values()];
}
