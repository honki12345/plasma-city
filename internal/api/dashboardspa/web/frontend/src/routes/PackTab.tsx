import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { formatApiError } from '../api/client';
import { getActiveCity } from '../api/cityBase';
import { supervisorApi } from '../supervisor/client';

// A pack tab: one complete HTML document a pack's script prints, shown as is.
// The city declares it in a formula's [metadata] dashboard_tab; the
// supervisor runs the script on each read of
// GET /v0/city/{city}/pack-tabs/{id}/document.
//
// The frame loads that URL (not srcdoc): a srcdoc document inherits the
// dashboard's strict Content-Security-Policy, which would block the pack's
// inline scripts. The document route carries its own policy instead
// (CSP sandbox allow-scripts, nothing fetched), and the frame is sandboxed
// with scripts but without same-origin, so the document gets an opaque
// origin: no dashboard cookies, storage or API.
// No polling: the document is read when the tab opens and on 새로고침.

/** Sandbox flags for the pack document: scripts yes, same-origin never. */
export const PACK_TAB_SANDBOX = 'allow-scripts';

export function PackTabPage() {
  const { id = '' } = useParams<{ id: string }>();
  const city = getActiveCity();
  const [label, setLabel] = useState(id);
  const [missing, setMissing] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLabel(id);
    setMissing(null);
    if (city === null || id === '') return;
    let live = true;
    supervisorApi()
      .packTabs(city)
      .then((res) => {
        if (!live) return;
        const tab = (res.tabs ?? []).find((t) => t.id === id);
        if (tab === undefined) setMissing(`이 도시에 「${id}」 팩 탭이 없습니다.`);
        else setLabel(tab.label || id);
      })
      .catch((err: unknown) => {
        if (live) setMissing(formatApiError(err, '팩 탭 목록을 불러오지 못했습니다'));
      });
    return () => {
      live = false;
    };
  }, [city, id]);

  useEffect(() => {
    setLoading(true);
  }, [id, reload]);

  const src = city === null || id === '' ? null : supervisorApi().packTabDocumentUrl(city, id);

  return (
    <section aria-label={label} className="flex flex-col flex-1 min-h-0">
      <div className="flex items-center gap-4 px-4 sm:px-6 lg:px-8 py-2 border-b border-rule">
        <h1 className="text-title font-semibold text-fg truncate">{label}</h1>
        <span className="text-label uppercase tracking-wider text-fg-muted">pack</span>
        <span className="flex-1" />
        {loading && missing === null && (
          <span className="text-label text-fg-muted" role="status">
            불러오는 중…
          </span>
        )}
        <button
          type="button"
          onClick={() => setReload((n) => n + 1)}
          className="text-label uppercase tracking-wider text-fg-muted hover:text-fg focus-mark"
        >
          새로고침
        </button>
      </div>
      {missing !== null && (
        <p role="alert" className="px-4 sm:px-6 lg:px-8 py-2 text-body text-warn">
          {missing}
        </p>
      )}
      {src !== null && missing === null && (
        <iframe
          key={`${id}:${reload}`}
          title={label}
          src={src}
          sandbox={PACK_TAB_SANDBOX}
          onLoad={() => setLoading(false)}
          className="block w-full flex-1 min-h-0 border-0 bg-white"
        />
      )}
    </section>
  );
}
