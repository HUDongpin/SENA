import { Heading } from "../four-views/Heading";
import "../four-views/four-views.css";

// Stage 1 of ADR-0011. Keep this shell independent of the model and both
// analysis engines. Only the interactive stage exposes real control test ids.
export function SenaWorkspaceShellStage() {
  return (
    <main data-testid="sena-workspace-loading" data-sena-workspace-stage="shell" aria-busy="true"
      className="sena-four-views">
      <div className="page">
        <Heading><span className="badge" role="status">Loading the workspace…</span></Heading>
        <div className="toolbar" aria-hidden="true"><div className="placeholder toolbar-placeholder" /></div>
        <div className="stage" aria-hidden="true">
          <div data-testid="sena-workspace-shell-figure-frame" className="card figure-card">
            <div className="views">{["Fusion", "SNA layer", "ENA layer", "Between layers"].map(name =>
              <div key={name} className="placeholder tab-placeholder">{name}</div>)}</div>
            <div className="scene-placeholder">Preparing the four views…</div>
          </div>
          <aside data-testid="sena-workspace-shell-inspector" className="side">
            {["View", "Layers", "Nodes"].map(name =>
              <section key={name} className="card"><h2>{name}</h2><div className="placeholder key-placeholder" /></section>)}
          </aside>
        </div>
      </div>
    </main>
  );
}
