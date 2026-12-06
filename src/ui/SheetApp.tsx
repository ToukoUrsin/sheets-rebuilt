import { useEffect, useState, useSyncExternalStore } from 'react';
import { app } from '../state/app';
import { Grid } from './Grid';
import { Toolbar, FormulaBar, SheetTabs, StatusBar, SaveBadge, MainMenu, Dialogs, ContextMenu } from './Chrome';

export function SheetApp() {
  useSyncExternalStore(app.subscribe, app.getVersion);
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  const [title, setTitle] = useState<string | null>(null);

  useEffect(() => {
    app.init();
    const warn = (e: BeforeUnloadEvent) => { if (app.hasUnsaved()) { app.stash(); app.flush(); e.preventDefault(); } };
    const hide = () => { if (document.visibilityState === 'hidden' && app.hasUnsaved()) app.flush(); };
    const gone = () => { if (app.hasUnsaved()) { app.stash(); app.flush(); } };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('pagehide', gone);
    document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('beforeunload', warn); window.removeEventListener('pagehide', gone); document.removeEventListener('visibilitychange', hide); };
  }, []);

  useEffect(() => { document.title = app.doc.title + ' · Sheets, rebuilt'; }, [app.doc.title]);

  if (app.mode === 'loading') return null; // the static shell in index.html stays visible
  if (app.mode === 'error') {
    return (
      <div className="fatal" role="alert">
        <h1>The spreadsheet could not open</h1>
        <p>{app.loadError}</p>
        <button type="button" onClick={() => location.reload()}>Try again</button>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="top">
        <div className="logo" aria-hidden="true"><span /><span /><span /><span /></div>
        <div className="titles">
          <input
            className="doctitle"
            aria-label="Spreadsheet name"
            value={title ?? app.doc.title}
            onFocus={() => setTitle(app.doc.title)}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { if (title !== null) app.setTitle(title); setTitle(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') setTitle(null); (e.target as HTMLInputElement).blur(); app.focusGrid(); } }}
          />
          <div className="sub">
            <SaveBadge app={app} />
            <span className="clone-label">Clone Hackathon build · not affiliated with Google</span>
          </div>
        </div>
        <nav className="toplinks">
          <a href="/">Slides (the dossier)</a>
          <a href="/bench">Benchmark</a>
        </nav>
        <MainMenu app={app} />
      </header>
      {app.otherTabChanged && (
        <div className="banner" role="alert">
          This spreadsheet was changed in another tab. Saving here is paused so neither copy is lost.
          <button type="button" onClick={() => location.reload()}>Load the newer version</button>
          <button type="button" className="ghost" onClick={() => app.keepThisCopy()}>Keep this one</button>
        </div>
      )}
      {app.save === 'error' && app.saveError && <div className="banner warn" role="alert">{app.saveError}</div>}
      <Toolbar app={app} />
      <FormulaBar app={app} />
      <Grid app={app} onMenu={(x, y) => setCtx({ x, y })} />
      <footer className="bottom">
        <SheetTabs app={app} />
        <StatusBar app={app} />
      </footer>
      {ctx && <ContextMenu app={app} at={ctx} close={() => setCtx(null)} />}
      <Dialogs app={app} />
      {app.toast && <div className="toast" role="status" key={app.toast.id}>{app.toast.text}</div>}
    </div>
  );
}
