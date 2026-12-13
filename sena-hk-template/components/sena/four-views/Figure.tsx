"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import type { Layer, PlotSource } from "./data";
import { allLayers, defaultCamera, describe, displayFor, markVisible, viewFromHash, viewKey, views, type Mark, type View } from "./display";
import { enaPlane } from "./projection";
import { Caption, Sidebar, TieTable } from "./Details";
import { ViewTabs } from "./ViewTabs";
import { Plot } from "./Plot";

export function Figure({ source, onWindowSelect }: { source: PlotSource; onWindowSelect?: (index: number) => void }) {
  const [view, setView] = useState<View>(() => viewFromHash(window.location.hash) ?? "fusion");
  const [tab, setTab] = useState<Layer>(viewKey[view].layer ?? "S");
  const [index, setIndex] = useState(0);
  const [threshold, setThreshold] = useState(0.16);
  const [show, setShow] = useState(allLayers);
  const [camera, setCamera] = useState(defaultCamera);
  const [hover, setHover] = useState<Mark | null>(null);
  const [pin, setPin] = useState<Mark | null>(null);
  const scope = useMemo(() => source.scope(index), [source, index]);
  const plane = useMemo(() => enaPlane(scope), [scope]);
  const display = useMemo(() => displayFor(source, scope, view, threshold, show), [source, scope, view, threshold, show]);
  const clear = useCallback(() => { setHover(null); setPin(null); }, []);
  const select = useCallback((next: View) => {
    if (next === view) return;
    clear();
    setView(next);
    const layer = viewKey[next].layer;
    if (layer) setTab(layer);
    window.history.replaceState(window.history.state, "", "#view=" + next);
  }, [view, clear]);
  useEffect(() => {
    const hash = () => {
      const next = viewFromHash(window.location.hash);
      if (next) select(next);
    };
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (e.key === "Escape") return clear();
      if (e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable]")) return;
      if (/^[1-4]$/.test(e.key)) select(views[Number(e.key) - 1]);
    }
    window.addEventListener("hashchange", hash);
    document.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("hashchange", hash);
      document.removeEventListener("keydown", key);
    };
  }, [clear, select]);

  function chooseScope(i: number) {
    if (i === index) return;
    clear();
    setIndex(i);
    if (i > 0) onWindowSelect?.(i - 1);
  }
  function filter(next: number, visibility: typeof allLayers) {
    if (pin && !markVisible(pin, scope, view, displayFor(source, scope, view, next, visibility))) setPin(null);
    setHover(null);
    setShow(visibility);
    setThreshold(next);
  }
  const details = { view, source, scope, display, plane };
  const pinned = pin && describe(source, scope, pin);
  const compact = source.labels.length > 4 || source.labels.slice(1).some(name => name.length > 10);
  return <>
    <div className="toolbar" role="group" aria-label="Figure controls">
      {compact ? <label className="field scope-picker">Scope
        <select id="scopes" value={index} onChange={e => chooseScope(Number(e.currentTarget.value))}>
          {source.labels.map((name, i) => <option key={i} value={i}>{name}</option>)}
        </select>
      </label> : <div className="seg" role="radiogroup" aria-label="Scope" id="scopes">
        {source.labels.map((name, i) => <label key={i}>
          <input type="radio" name="scope" value={i} checked={index === i} onChange={() => chooseScope(i)} />
          <span>{name}</span>
        </label>)}
      </div>}
      <label className="field">Threshold
        <input id="threshold" aria-label="Threshold" type="range" min="0" max="0.6" step="0.02" value={threshold}
          aria-describedby="caption" onChange={e => filter(e.currentTarget.valueAsNumber, show)} />
        <output id="threshold-out" htmlFor="threshold">{threshold.toFixed(2)}</output>
      </label>
      {view === "fusion" && <>
        <label className="field" id="spacing-field">Layer spacing
          <input id="spacing" type="range" min="0.5" max="2.3" step="0.05" value={camera.spacing}
            onChange={e => setCamera({ ...camera, spacing: e.currentTarget.valueAsNumber })} />
        </label>
        <span className="spacer" />
        <button type="button" className="btn" id="reset" onClick={() => setCamera({ ...defaultCamera })}>
          <RotateCcw aria-hidden="true" />Reset view
        </button>
      </>}
    </div>
    <div className="stage">
      <figure className="card figure-card">
        <ViewTabs view={view} select={select} directed={source.directed} />
        <Plot {...details} {...{ camera, setCamera, pin, setPin, hover, setHover }} />
        {pinned && <div className="pin-summary">
          <button type="button" onClick={() => document.getElementById("selection")?.focus()}>
            <strong>{pinned.title}</strong>
            <span>{pinned.rows[0][0]} {pinned.rows[0][1]} · View details ↓</span>
          </button>
          <button type="button" onClick={clear}>Clear</button>
        </div>}
        <Caption {...details} threshold={threshold} />
      </figure>
      <Sidebar {...details} {...{ pin, hover, clear }} toggle={layer => filter(threshold, { ...show, [layer]: !show[layer] })} />
    </div>
    <TieTable {...details} {...{ tab, setTab }} />
  </>;
}
