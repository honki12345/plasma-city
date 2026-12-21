import { useEffect, useMemo, useRef } from 'react';
import { getActiveCity } from '../api/cityBase';
import { useCachedData } from '../hooks/useCachedData';
import { groupBeads } from '../lib/beadGroups';
import {
  listSupervisorBeads,
  listSupervisorConvoys,
  type SupervisorBead,
} from '../supervisor/beadReads';

// The request a run carries (ca-qsaiha.2). A run root's own title is its
// formula name (`inbox-card`), so the progress list names each run by its
// request card instead — found the same way the 카드 tab groups a request
// with its runs (groupBeads: `inbox.workflow`, or the run's input convoy for a
// continued `.2` request). The reads share the 카드 tab's cache keys, so the
// two screens read one response. Best-effort: until the reads land, or when
// they fail, a run keeps its own title.

export interface RunRequest {
  id: string;
  title: string;
}

/** Run root id -> the request card it carries, from open beads + open convoys. */
export function runRequestIndex(
  beads: readonly SupervisorBead[],
  convoys: readonly SupervisorBead[],
): Map<string, RunRequest> {
  const out = new Map<string, RunRequest>();
  for (const group of groupBeads(beads, convoys).groups) {
    const request = group.request;
    if (request === null) continue;
    for (const rootId of group.rootIds) {
      if (!out.has(rootId)) out.set(rootId, { id: request.id, title: request.title });
    }
  }
  return out;
}

/**
 * The requests of the given runs. When a run shows up that the last read did
 * not know (a new request started), the reads run again once for that run set.
 */
export function useRunRequests(rootIds: readonly string[]): Map<string, RunRequest> {
  const city = getActiveCity();
  const cityCacheKey = city ?? 'no-city';
  // Same keys and reads as the 카드 tab's open board (rig filter off) and its
  // convoy read.
  const board = useCachedData(`beads:board:${cityCacheKey}::open`, () =>
    listSupervisorBeads({ includeClosed: false }),
  );
  const convoys = useCachedData(`beads:convoys:${cityCacheKey}`, (signal) =>
    listSupervisorConvoys({ signal }).catch(() => []),
  );
  const items = board.data?.items;
  const convoyItems = convoys.data;
  const index = useMemo(
    () => runRequestIndex(items ?? [], convoyItems ?? []),
    [items, convoyItems],
  );

  const missingKey = rootIds.filter((id) => !index.has(id)).join(',');
  const triedRef = useRef<string | null>(null);
  const loaded = items !== undefined && convoyItems !== undefined;
  const refreshBoard = board.refresh;
  const refreshConvoys = convoys.refresh;
  useEffect(() => {
    if (!loaded || missingKey.length === 0 || triedRef.current === missingKey) return;
    triedRef.current = missingKey;
    void refreshBoard();
    void refreshConvoys();
  }, [loaded, missingKey, refreshBoard, refreshConvoys]);

  return index;
}
