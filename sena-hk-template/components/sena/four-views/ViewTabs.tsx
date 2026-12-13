import { views, viewKey, type View } from "./display";
import { navigateTabs } from "./Details";

function Icon({ view }: { view: View }) {
  return <svg viewBox="0 0 40 30" aria-hidden="true">
    {view === "fusion" && <>
      <path className="i-plate i-w" d="M4 21.5 21 17l15 4.5L19 26z" />
      <path className="i-line i-b" d="M13 11.5 11 21M20 9.5l6 13M27 11l-8 12" />
      <path className="i-plate i-s" d="M4 9.5 21 5l15 4.5L19 14z" />
    </>}
    {view === "sna" && <>
      <path className="i-line i-s" d="M9 8 29 7M9 8l5 15M29 7l2 14M14 23l17-2M9 8l22 13" />
      <circle className="i-node i-s" cx="9" cy="8" r="3.6" /><circle className="i-node i-s" cx="29" cy="7" r="3" />
      <circle className="i-node i-s" cx="14" cy="23" r="3" /><circle className="i-node i-s" cx="31" cy="21" r="3.6" />
    </>}
    {view === "ena" && <>
      <rect className="i-frame" x="6" y="3" width="28" height="24" rx="2" />
      <path className="i-grid" d="M13 3v24M27 3v24M6 9h28M6 21h28" />
      <path className="i-axis" d="M20 3v24M6 15h28" />
      <path className="i-line i-w" d="M12 10 26 8M26 8l-3 13M12 10l11 11" />
      <circle className="i-dot" cx="12" cy="10" r="2.6" /><circle className="i-dot" cx="26" cy="8" r="2.2" />
      <circle className="i-dot" cx="23" cy="21" r="2.6" />
    </>}
    {view === "between" && <>
      <path className="i-line i-b" d="M9 6 22 24M17 6 8 24M24 6l8 18M31 6 15 24M9 6 8 24M31 6l1 18" />
      <path className="i-rail i-s" d="M4 6h32" /><path className="i-rail i-w" d="M4 24h32" />
    </>}
  </svg>;
}

export function ViewTabs({ view, select, directed = true }: {
  view: View; select: (view: View) => void; directed?: boolean;
}) {
  const captions = ["S + W + B, stacked", directed ? "S · person → person" : "S · person ↔ person", "W · code + code", "B · person → code"];
  return <div className="views" id="views" role="tablist" aria-label="View" onKeyDown={e => navigateTabs(e, views, view, select)}>
    {views.map((id, index) => {
      const name = viewKey[id].name, parts = name.split(" ");
      return <button type="button" role="tab" id={"tab-" + id} key={id} className="view-tab" data-view={id}
        aria-label={name} aria-controls="plot" aria-keyshortcuts={String(index + 1)}
        aria-selected={view === id} title={name + " (shortcut " + (index + 1) + ")"}
        tabIndex={view === id ? 0 : -1} onClick={() => select(id)}>
        <Icon view={id} />
        <span className="vt-name">{parts[0]}{parts[1] && <span className="vt-more"> {parts[1]}</span>}</span>
        <span className="vt-what">{captions[index]}</span>
      </button>;
    })}
  </div>;
}
