type PostHog = { capture(event: string, props?: object, options?: object): void }

/** Reports to the PostHog of the page around the game. Without one, as in local development, nothing happens. */
export function track(event: 'ready' | 'failed' | 'started' | 'station' | 'flight', props: Record<string, unknown>, leaving = false) {
  try {
    (window as { posthog?: PostHog }).posthog?.capture(`coa_${event}`, props,
      leaving ? { send_instantly: true, transport: 'sendBeacon' } : undefined) // the page may be gone before the next batch
  } catch (e) { console.warn(e) }
}
