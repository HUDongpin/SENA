"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Moon, PanelsTopLeft, Sun, Upload } from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import { lessonStudySenaContract } from "@/lib/sena/pilot-assets";
import { SENA_DETERMINISTIC_NUMERICAL_RUNTIME } from "@/lib/sena/runtime-constants";
import { buildSenaModel, importSenaJsonContract } from "../workspace/analysis-runtime";
import { requestSenaWorkspaceJson } from "../workspace/api-client";
import { researchDetailsTabForHash } from "../workspace/workspace-report-and-stats-deck-section";
import type { WorkspaceMainShellPropGroup } from "../workspace/workspace-main-shell-prop-group";
import { buildPlotSource, buildShowcaseSource, type PlotSource, type Showcase } from "./data";
import { Heading } from "./Heading";
import { Figure } from "./Figure";

const examples = {
  showcase: { url: "/sena-examples/sena-showcase-contract.json", name: "teacher" },
  ai: { url: "/sena-examples/sena-human-ai-contract.json", name: "human–AI" }
};
type Example = keyof typeof examples;
type Source = Example | "manual" | "project";

function studioHash() {
  const hash = window.location.hash;
  return hash === "#studio" || hash.startsWith("#workflow-") || !!researchDetailsTabForHash(hash);
}

// Both surfaces stay below the same workspace state hook. The examples are
// read-only previews and cannot replace a researcher's active project.
export function WorkspaceViews({ workspace, showcase, children }: {
  workspace: WorkspaceMainShellPropGroup; showcase: Showcase; children: ReactNode;
}) {
  const { dataImportProps: data, dataImportFeedbackProps: feedback } = workspace.leftRailProps;
  const { dataset, timelineModel, fileAccept, onContractUpload, importMessage } = data;
  const { theme: savedTheme, setTheme } = useTheme();
  const [autoDark, setAutoDark] = useState(() => !localStorage.getItem("sena-theme") && matchMedia("(prefers-color-scheme: dark)").matches);
  const theme = autoDark ? "dark" : savedTheme;
  const [studio, setStudio] = useState(studioHash);
  const [sourceId, setSourceId] = useState<Source>("showcase");
  const [previews, setPreviews] = useState<Partial<Record<Example, PlotSource>>>({});
  const [failed, setFailed] = useState<Example | null>(null);
  const example = sourceId === "showcase" || sourceId === "ai" ? examples[sourceId] : null;
  const previous = useRef(dataset);
  const { isAnimating, onAnimationToggle } = workspace.centralPlotDeckProps;
  useEffect(() => {
    if (!studio && isAnimating) onAnimationToggle();
  }, [studio, isAnimating, onAnimationToggle]);
  useEffect(() => {
    if (previous.current === dataset) return;
    previous.current = dataset;
    setSourceId("project");
  }, [dataset]);
  useEffect(() => {
    function change() {
      const next = studioHash();
      if (studio === next) return;
      setStudio(next);
      if (!next) setSourceId("project");
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, [studio]);
  useEffect(() => {
    if (studio || sourceId === "project" || sourceId === "manual" || previews[sourceId]) return;
    const controller = new AbortController();
    setFailed(null);
    requestSenaWorkspaceJson<unknown>(examples[sourceId].url, { signal: controller.signal })
      .then(contract => {
        if (controller.signal.aborted) return;
        // The teacher example uses the same profile as a fresh Studio upload.
        // Preserve the original human–AI manual's native jENA rotation.
        const options = sourceId === "showcase" ? { numericalRuntime: SENA_DETERMINISTIC_NUMERICAL_RUNTIME } : {};
        const preview = buildPlotSource(buildSenaModel(importSenaJsonContract(contract).dataset, options));
        setPreviews(current => ({ ...current, [sourceId]: preview }));
      }).catch(() => { if (!controller.signal.aborted) setFailed(sourceId); });
    return () => controller.abort();
  }, [sourceId, previews, studio]);

  const source = useMemo(() => {
    if (studio) return null;
    if (sourceId === "manual") return buildShowcaseSource(showcase);
    if (sourceId !== "project") return previews[sourceId] ?? null;
    return dataset.people.length || dataset.codebook.length ? buildPlotSource(timelineModel) : null;
  }, [sourceId, timelineModel, dataset, previews, studio, showcase]);

  if (studio) return children;
  const sample = dataset === lessonStudySenaContract || importMessage.startsWith("Lesson-study sample loaded");
  const projectLabel = sample ? "Lesson-study sample" : "Studio data";
  const studioTitle = "Open Analysis studio with " + (sample ? "the lesson-study sample" : "your current project") +
    ". The synthetic previews are separate from project reports.";
  return <main className="sena-four-views" data-theme={theme} data-testid="sena-four-views" data-source={sourceId}>
    <div className="page">
      <Heading>
        <label className="badge" title="Choose a synthetic example or the current Analysis studio dataset">
          <select aria-label="Plot dataset" value={sourceId} onChange={e => setSourceId(e.currentTarget.value as Source)}>
            <option value="showcase">Synthetic teacher data</option>
            <option value="ai">Synthetic human–AI data</option>
            <option value="manual">Manual snapshot (synthetic)</option>
            <option value="project">{projectLabel}</option>
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        <label className="btn upload" title="Upload a SENA contract, five CSV files, a snapshot or a transcript">
          <Upload aria-hidden="true" /> Upload
          <input type="file" multiple accept={fileAccept} onChange={onContractUpload} data-testid="sena-upload-input" className="sr-only" />
        </label>
        <a className="btn studio" data-testid="open-analysis-studio" href="#studio" title={studioTitle}>
          <PanelsTopLeft aria-hidden="true" /> Analysis studio
        </a>
        <button className="icon-btn" id="theme" type="button" aria-label="Switch between light and dark theme"
          title={theme === "dark" ? "Light theme" : "Dark theme"} aria-pressed={theme === "dark"}
          onClick={() => {
            setAutoDark(false);
            setTheme(theme === "dark" ? "light" : "dark");
          }}>
          {theme === "dark" ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
        </button>
      </Heading>
      {feedback.importError && <div key={feedback.importErrorAttempt} role="alert" className="notice" data-testid="workspace-import-error">
        {feedback.importError} <a href="#studio">Review data import</a>
      </div>}
      {sourceId === "project" && !feedback.importError && <div role="status" className="notice">
        {importMessage} {feedback.warnings.length > 0 && <a href="#studio">{feedback.warnings.length} warnings in Studio → Sets</a>}
      </div>}
      {source ? <>
        <Figure key={sourceId === "project" ? timelineModel.operatorDiagnostics.runIdentity.datasetContentHash : sourceId} source={source}
          onWindowSelect={sourceId === "project" ? workspace.centralPlotDeckProps.onActiveTemporalIndexChange : undefined} />
        <p className="provenance" id="provenance">
          <code>{source.dataset}</code>{" · "}
          {sourceId === "showcase" && <>Computed from five simulated tables calibrated to the manual’s S, W and B counts. The new turn sequence gives a different ENA fit. </>}
          {sourceId === "manual" && <>Precomputed synthetic example from the Four Views manual. The original five tables are unavailable. The handoff records source SHA-256 <code>{source.sourceSha256?.slice(0, 16)}…</code>. </>}
          {sourceId === "ai" && <>Synthetic example from the Four Views manual. </>}
          {example && <><a href={example.url} download>Download the five-table JSON</a> to upload in Studio. </>}
          {sourceId !== "project" && <>These examples describe no real participants and supply no research evidence. Analysis studio uses {sample ? "the lesson-study sample" : "your current project"}. </>}
          The four views use raw S, W and B weights. The fusion coefficients α, β and γ do not rescale these lines.
        </p>
      </> : <div className="card empty-state" role="status">
        {example ? (failed === sourceId ? `The ${example.name} example could not be loaded. Choose another dataset or try again.` : `Loading the ${example.name} example…`) :
          <>No people or codes are loaded. Upload a dataset or <a href="#studio">open Analysis studio</a> to load the lesson-study sample.</>}
      </div>}
    </div>
  </main>;
}
