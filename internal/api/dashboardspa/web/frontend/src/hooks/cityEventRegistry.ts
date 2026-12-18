// The page-wide table of open city event channels (see cityEventHub). Kept in a
// module with no imports so the test setup can reset it without loading the
// hub's dependencies ahead of a test file's vi.mock() calls.

export interface CityEventChannelHandle {
  /** Close the stream and forget every subscriber. */
  dispose(): void;
}

export const cityEventChannels = new Map<string, CityEventChannelHandle>();

/** Drop every channel. Tests only — production channels close with their last subscriber. */
export function resetCityEventHubForTests(): void {
  for (const channel of [...cityEventChannels.values()]) channel.dispose();
  cityEventChannels.clear();
}
