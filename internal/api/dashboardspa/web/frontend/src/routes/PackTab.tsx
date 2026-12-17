import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { formatApiError } from '../api/client';
import { getActiveCity } from '../api/cityBase';
import { supervisorApi } from '../supervisor/client';

// A pack tab: one complete HTML document a pack's script prints, shown as is.
// The city declares it in a formula's [metadata] dashboard_tab; the
// supervisor runs the script on each read (GET /pack-tabs/{id}). The
// document runs in a sandboxed iframe with scripts but without
// same-origin, so it cannot reach the dashboard's cookies, storage or API.
// No polling: the document is read when the tab opens and on 새로고침.

/** Sandbox flags for the pack document: scripts yes, same-origin never. */
export const PACK_TAB_SANDBOX = 'allow-scripts';

interface PackTabState {
  label: string;
  html: string;
  error: string | null;
  loading: boolean;
}

export function PackTabPage() {
  const { id = '' } = useParams<{ id: string }>();
  const city = getActiveCity();
  const [state, setState] = useState<PackTabState>({
    label: id,
    html: '',
    error: null,
    loading: true,
  });
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (city === null || id === '') return;
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const res = await supervisorApi().packTab(city, id);
      if (mine !== seq.current) return;
      setState({
        label: res.label || id,
        html: res.html ?? '',
        error: res.error ? res.error : null,
        loading: false,
      });
    } catch (err) {
      if (mine !== seq.current) return;
      setState((s) => ({
        ...s,
        error: formatApiError(err, '화면을 불러오지 못했습니다'),
        loading: false,
      }));
    }
  }, [city, id]);

  useEffect(() => {
    setState({ label: id, html: '', error: null, loading: true });
    void load();
  }, [id, load]);

  return (
    <section aria-label={state.label} className="flex flex-col flex-1 min-h-0">
      <div className="flex items-center gap-4 px-4 sm:px-6 lg:px-8 py-2 border-b border-rule">
        <h1 className="text-title font-semibold text-fg truncate">{state.label}</h1>
        <span className="text-label uppercase tracking-wider text-fg-muted">pack</span>
        <span className="flex-1" />
        {state.loading && (
          <span className="text-label text-fg-muted" role="status">
            불러오는 중…
          </span>
        )}
        <button
          type="button"
          onClick={() => void load()}
          disabled={state.loading}
          className="text-label uppercase tracking-wider text-fg-muted hover:text-fg disabled:opacity-50 focus-mark"
        >
          새로고침
        </button>
      </div>
      {state.error !== null && (
        <p role="alert" className="px-4 sm:px-6 lg:px-8 py-2 text-body text-warn">
          {state.error}
        </p>
      )}
      {state.html !== '' && (
        <iframe
          title={state.label}
          srcDoc={state.html}
          sandbox={PACK_TAB_SANDBOX}
          className="block w-full flex-1 min-h-0 border-0 bg-white"
        />
      )}
    </section>
  );
}
