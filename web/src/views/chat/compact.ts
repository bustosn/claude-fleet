/** Claude Code compacts on its own once the prompt reaches the window minus a reserve for the reply and a safety buffer (about 33k tokens). */
const AUTO_RESERVE = 33_000;

/** True from a little before that point (6% of the window), so there is time to compact on purpose. */
export const nearAutoCompact = (context: number, window: number | null) => !!window && context > 0 && context >= window - AUTO_RESERVE - window * 0.06;
