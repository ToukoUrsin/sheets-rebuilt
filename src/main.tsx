import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const path = location.pathname.replace(/\/+$/, '') || '/';
const Page = path === '/dossier' ? lazy(() => import('./pages/Dossier')) : path === '/bench' ? lazy(() => import('./pages/Bench')) : lazy(() => import('./ui/SheetApp').then((m) => ({ default: m.SheetApp })));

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
