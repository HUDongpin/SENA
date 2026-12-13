import type { SenaModel, SenaTemporalRuntimeTrace, SenaTemporalWindow } from "./types";

/** Exact pre-fix stage presentation, used only for historical read comparisons and runtime byte fixtures. */
export function projectSenaLegacyStageWindow(window: SenaTemporalWindow): SenaTemporalWindow {
  if (window.mode !== "stage") return window;
  const startTurn = Math.min(window.startTurn, window.index + 1);
  const id = `stage:${window.index}:${startTurn}-${window.endTurn}`;
  return {
    ...window,
    id,
    startTurn,
    evidence: window.evidence.map((snippet) => ({
      ...snippet,
      ...(snippet.lineage ? {
        lineage: {
          ...snippet.lineage,
          rowId: id,
          related: { ...snippet.lineage.related, windowId: id }
        }
      } : {})
    }))
  };
}

export function projectSenaLegacyStageModel(model: SenaModel): SenaModel {
  if (model.temporal.settings.mode !== "stage") return model;
  const windows = model.temporal.windows.map(projectSenaLegacyStageWindow);
  return { ...model, timeline: windows, temporal: { ...model.temporal, windows } };
}

export function projectSenaLegacyStageTransitions(trace: SenaTemporalRuntimeTrace) {
  const windows = trace.windows.map((entry) => projectSenaLegacyStageWindow(entry.window));
  return trace.transitions.map((transition, index) => ({
    ...transition,
    id: `${windows[index].id}--${windows[index + 1].id}`,
    fromWindowId: windows[index].id,
    toWindowId: windows[index + 1].id,
    turnSpan: `${windows[index].startTurn}-${windows[index + 1].endTurn}`
  }));
}

export function projectSenaLegacyStageRuntimeTrace(trace: SenaTemporalRuntimeTrace): SenaTemporalRuntimeTrace {
  return {
    ...trace,
    windows: trace.windows.map((entry) => ({ ...entry, window: projectSenaLegacyStageWindow(entry.window) })),
    transitions: projectSenaLegacyStageTransitions(trace)
  };
}
