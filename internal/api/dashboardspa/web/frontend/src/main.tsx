import React from 'react';
import ReactDOM from 'react-dom/client';
import { CityBootstrap } from './CityBootstrap';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ThemeProvider } from './contexts/ThemeContext';
import 'react-diff-view/style/index.css';
import './styles/index.css';

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');

// After `pc` is reinstalled the server only has the new build's hashed
// chunks. A tab opened before that still asks for the old names when it
// first opens a lazily loaded route (Mail, ...), the import fails and the
// route renders blank. Reload once onto the current build; the guard stops
// a reload loop if the chunk is missing for another reason.
const CHUNK_RELOAD_KEY = 'pc:chunk-reload-at';
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? '0');
  if (Date.now() - last < 30_000) return;
  sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

// plasmacity-dashboard-ucc: CityBootstrap resolves the active city from the
// `/city/:cityName` URL segment (or redirects a bare `/` to the first city)
// and mounts the router under that segment as its basename, so the rest of
// the app keeps using city-relative absolute links unchanged.
ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <ThemeProvider>
      <ErrorBoundary>
        <CityBootstrap />
      </ErrorBoundary>
    </ThemeProvider>
  </React.StrictMode>,
);
