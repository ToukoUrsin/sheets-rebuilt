// The header of the static pages (benchmark).
const REPO = 'https://github.com/ToukoUrsin/sheets-rebuilt';
export function PageHeader({ active }: { active: 'bench' }) {
  return (
    <header className="ph">
      <a href="/" className="ph-brand"><span className="ph-logo" aria-hidden="true" />Slides and Sheets, rebuilt</a>
      <nav>
        <a href="/">Slides (the dossier)</a>
        <a href="/sheets">Sheets</a>
        <a href="/bench" aria-current={active === 'bench' ? 'page' : undefined}>Benchmark</a>
        <a href={REPO}>Source</a>
      </nav>
      <span className="ph-label">Clone Hackathon build · not affiliated with Google</span>
    </header>
  );
}
