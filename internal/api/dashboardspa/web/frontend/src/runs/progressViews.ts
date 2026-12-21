import { getActiveCity } from '../api/cityBase';
import { useCachedData } from '../hooks/useCachedData';
import { supervisorApi } from '../supervisor/client';

// Pack tabs placed in the progress screen (ca-r5naib). A city formula can
// ask, through [metadata] dashboard_tab_place = "progress", that its pack
// tab not get a header tab of its own but show up inside the progress
// (/runs) screen. dashboard_tab_views ("id:label,…") names the views of that
// one document; the dashboard opens a view as <document>#<id>&embed — &embed
// tells the document to hide its own picker. Since ca-qsaiha.2 the progress
// screen has no picker: it frames the FIRST view as its main view, above the
// list of runs in flight. A pack that does not know these keys keeps its
// header tab as before.

export const PACK_TAB_PLACE_PROGRESS = 'progress';

/** The /pack-tabs entry fields this module reads. */
export interface PlacedPackTab {
  id: string;
  label: string;
  place?: string;
  views?: ReadonlyArray<{ id: string; label: string }> | null;
}

/** One view of a pack tab placed in the progress screen. */
export interface ProgressView {
  /** The view id, or <tab>.<view> when two tabs share an id. */
  key: string;
  label: string;
  tabId: string;
  tabLabel: string;
  /** Document URL fragment (without #); null when the tab has no views. */
  fragment: string | null;
}

export function isProgressPackTab(tab: PlacedPackTab): boolean {
  return (tab.place ?? '').trim() === PACK_TAB_PLACE_PROGRESS;
}

/** The pack views the progress screen offers, in /pack-tabs order. */
export function progressViews(
  tabs: ReadonlyArray<PlacedPackTab> | null | undefined,
): ProgressView[] {
  const out: ProgressView[] = [];
  const used = new Set<string>();
  const add = (v: ProgressView) => {
    const key = used.has(v.key) ? `${v.tabId}.${v.key}` : v.key;
    if (used.has(key)) return;
    used.add(key);
    out.push({ ...v, key });
  };
  for (const tab of tabs ?? []) {
    if (!isProgressPackTab(tab)) continue;
    const tabLabel = tab.label || tab.id;
    const views = tab.views ?? [];
    if (views.length === 0) {
      add({ key: tab.id, label: tabLabel, tabId: tab.id, tabLabel, fragment: null });
      continue;
    }
    for (const v of views) {
      add({ key: v.id, label: v.label || v.id, tabId: tab.id, tabLabel, fragment: v.id });
    }
  }
  return out;
}

/** The progress screen's main view: the first progress pack view, or null. */
export function mainProgressView(
  tabs: ReadonlyArray<PlacedPackTab> | null | undefined,
): ProgressView | null {
  return progressViews(tabs)[0] ?? null;
}

/** The framed document URL for a view: <document>#<view>&embed. */
export function progressViewSrc(documentUrl: string, view: ProgressView): string {
  return view.fragment === null ? documentUrl : `${documentUrl}#${view.fragment}&embed`;
}

/**
 * The city's pack tabs (GET /pack-tabs), shared with the header through the
 * same cache key so the two read one response.
 */
export function usePackTabs(): ReadonlyArray<PlacedPackTab> | undefined {
  const city = getActiveCity();
  const { data } = useCachedData(`pack-tabs:${city ?? ''}`, async () =>
    city === null ? { tabs: [] } : supervisorApi().packTabs(city),
  );
  return data === undefined ? undefined : (data.tabs ?? []);
}
