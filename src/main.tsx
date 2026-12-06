import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

// /            the dossier deck in Slides, rebuilt (read-only original; the first edit makes a copy)
// /d/<id>      your copy, saved in this browser
// /sheets      Sheets, rebuilt
// /bench       the recalculation benchmark, run in your browser
const path = location.pathname.replace(/\/+$/, '') || '/';
const Page =
  path === '/sheets' ? lazy(() => import('./ui/SheetApp').then((m) => ({ default: m.SheetApp })))
  : path === '/bench' ? lazy(() => import('./pages/Bench'))
  : lazy(() => import('./slides/SlidesApp').then((m) => ({ default: m.SlidesApp })));
if (path === '/dossier') history.replaceState(null, '', '/' + location.hash);

const root = document.getElementById('root')!;
createRoot(root).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Page />
    </Suspense>
  </StrictMode>,
);
// hide the static shell once React has drawn something
const obs = new MutationObserver(() => {
  if (root.children.length) { document.getElementById('shell')?.remove(); obs.disconnect(); }
});
obs.observe(root, { childList: true });
