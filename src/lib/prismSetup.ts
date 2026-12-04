/**
 * Must run before Prism loads (imported first by ./codeHighlight): Prism only tokenises on request here – it
 * never highlights the page's `<code>` elements by itself (web) and never listens for worker messages.
 */
const g = globalThis as any;
g.Prism = { ...(g.Prism ?? {}), manual: true, disableWorkerMessageHandler: true };

export {};
