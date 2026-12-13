"use client";

import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef } from "react";
import { buildSenaContractTemplateJson } from "@/lib/sena/contract-template";
import { lessonStudySampleUrl } from "@/lib/sena/pilot-assets";
import type { SenaEnterpriseImportResult } from "@/lib/sena/import-adapters";
import type { SenaLocalReliabilityImportResult } from "@/lib/sena/reliability-adapters";
import type { SenaDataset } from "@/lib/sena/types";
import { useWorkspaceOperationScope, type WorkspaceOperationScope } from "./workspace-operation-scope";
import { requestSenaWorkspaceJson } from "./api-client";
import type {
  LocalEnterpriseValidationResult
} from "./enterprise-contracts";
import {
  buildSenaDatasetFromTables,
  createEmptySenaDataset,
  importSenaJsonContract,
  inferSenaColumnMapping,
  type SenaImportTable,
  type SenaReportHumanReview
} from "./analysis-runtime";
import type { UploadedSenaTable } from "./uploaded-table-mapper";
import { formatResearcherImportError } from "./workspace-data-import-feedback-section";
import type { WorkspaceRailMode } from "./workspace-shell-panels";
import type { DemoManualReviewState } from "./use-demo-verification-manual-review-actions";

type StateSetter<T> = Dispatch<SetStateAction<T>>;
type DownloadText = (filename: string, text: string, mimeType: string) => void;

export type DataImportMappedTableActionsOptions = {
  operationScope?: WorkspaceOperationScope;
  downloadText: DownloadText;
  uploadedTables: UploadedSenaTable[];
  setDataset: StateSetter<SenaDataset>;
  setUploadedTables: StateSetter<UploadedSenaTable[]>;
  setLocalEnterpriseImportResult: StateSetter<SenaEnterpriseImportResult | null>;
  setLocalEnterpriseReliabilityResult: StateSetter<SenaLocalReliabilityImportResult | null>;
  setLocalEnterpriseValidationResult: StateSetter<LocalEnterpriseValidationResult | null>;
  setDemoManualReviews: StateSetter<DemoManualReviewState>;
  setImportError: StateSetter<string | null>;
  setImportMessage: StateSetter<string>;
  setInterpretation: StateSetter<string>;
  setIsLoadingSample: StateSetter<boolean>;
  setLimitations: StateSetter<string>;
  setNextActions: StateSetter<string>;
  setReportTitle: StateSetter<string>;
  setReviewer: StateSetter<string>;
  setReviewStatus: StateSetter<SenaReportHumanReview["status"]>;
  setSelectedId: StateSetter<string>;
  setWorkspaceRailMode: StateSetter<WorkspaceRailMode>;
};

export function useDataImportMappedTableActions({
  operationScope,
  downloadText,
  uploadedTables,
  setDataset,
  setUploadedTables,
  setLocalEnterpriseImportResult,
  setLocalEnterpriseReliabilityResult,
  setLocalEnterpriseValidationResult,
  setDemoManualReviews,
  setImportError,
  setImportMessage,
  setInterpretation,
  setIsLoadingSample,
  setLimitations,
  setNextActions,
  setReportTitle,
  setReviewer,
  setReviewStatus,
  setSelectedId,
  setWorkspaceRailMode
}: DataImportMappedTableActionsOptions) {
  const operations = useWorkspaceOperationScope(operationScope);
  const tablesRef = useRef(uploadedTables);
  useEffect(() => { tablesRef.current = uploadedTables; }, [uploadedTables]);
  const sampleRequest = useRef(0);
  const applyMappedTables = useCallback((tables: UploadedSenaTable[]) => {
    const result = buildSenaDatasetFromTables(tables);
    // Source-level cleaning notes ride on the tables, so remapping a column keeps
    // disclosing them: this rebuild is the only thing that feeds dataset.warnings.
    const sourceWarnings = tables.flatMap((table) => table.warnings ?? []);
    setDataset(sourceWarnings.length > 0
      ? { ...result.dataset, warnings: [...sourceWarnings, ...(result.dataset.warnings ?? [])] }
      : result.dataset);
    setLocalEnterpriseImportResult(null);
    setLocalEnterpriseReliabilityResult(null);
    setLocalEnterpriseValidationResult(null);
    setDemoManualReviews({});
    setImportMessage(`${tables.length} mapped table${tables.length === 1 ? "" : "s"} loaded.`);
    setImportError(null);
  }, [
    setDataset,
    setDemoManualReviews,
    setImportError,
    setImportMessage,
    setLocalEnterpriseImportResult,
    setLocalEnterpriseReliabilityResult,
    setLocalEnterpriseValidationResult
  ]);

  const commitUploadedTables = useCallback((next: SetStateAction<UploadedSenaTable[]>) => {
    const tables = typeof next === "function" ? next(tablesRef.current) : next;
    tablesRef.current = tables;
    setUploadedTables(tables);
    applyMappedTables(tables);
  }, [applyMappedTables, setUploadedTables]);

  const updateUploadedTable = useCallback((id: string, updater: (table: UploadedSenaTable) => UploadedSenaTable) => {
    commitUploadedTables((tables) => tables.map((table) => table.id === id ? updater(table) : table));
  }, [commitUploadedTables]);

  const updateTableContract = useCallback((id: string, table: SenaImportTable) => {
    updateUploadedTable(id, (current) => ({
      ...current,
      table,
      mapping: inferSenaColumnMapping(table, current.columns)
    }));
  }, [updateUploadedTable]);

  const updateTableField = useCallback((id: string, field: string, column: string) => {
    updateUploadedTable(id, (current) => {
      const mapping = { ...current.mapping };
      if (column) mapping[field] = column;
      else delete mapping[field];
      return { ...current, mapping };
    });
  }, [updateUploadedTable]);

  const clearContract = useCallback(() => {
    operations.invalidate();
    tablesRef.current = [];
    setIsLoadingSample(false);
    setWorkspaceRailMode("sets");
    setDataset(createEmptySenaDataset());
    setUploadedTables([]);
    setLocalEnterpriseImportResult(null);
    setLocalEnterpriseReliabilityResult(null);
    setLocalEnterpriseValidationResult(null);
    setDemoManualReviews({});
    setImportMessage("No SENA contract loaded.");
    setImportError(null);
    setSelectedId("");
  }, [
    setDataset,
    setDemoManualReviews,
    setImportError,
    setImportMessage,
    setLocalEnterpriseImportResult,
    setLocalEnterpriseReliabilityResult,
    setLocalEnterpriseValidationResult,
    setSelectedId,
    setUploadedTables,
    setWorkspaceRailMode,
    setIsLoadingSample,
    operations
  ]);

  const loadLessonStudySample = useCallback(async () => {
    const isCurrent = operations.begin();
    const request = ++sampleRequest.current;
    setWorkspaceRailMode("sets");
    setIsLoadingSample(true);
    try {
      const sample = await requestSenaWorkspaceJson<unknown>(
        lessonStudySampleUrl,
        undefined,
        { errorMessage: "Could not load the lesson-study sample." }
      );
      if (!isCurrent()) return;
      const result = importSenaJsonContract(sample);
      tablesRef.current = [];
      setDataset(result.dataset);
      setUploadedTables([]);
      setLocalEnterpriseImportResult(null);
      setLocalEnterpriseReliabilityResult(null);
      setLocalEnterpriseValidationResult(null);
      setReportTitle("Lesson Study SENA Analysis Report");
      setReviewStatus("draft");
      setReviewer("");
      setInterpretation("");
      setLimitations("");
      setNextActions("");
      setDemoManualReviews({});
      setSelectedId("");
      setImportMessage("Lesson-study sample loaded from the research pilot package.");
      setImportError(null);
    } catch (error) {
      if (!isCurrent()) return;
      setImportError(formatResearcherImportError(error, "Could not load the lesson-study sample."));
    } finally {
      if (request === sampleRequest.current) setIsLoadingSample(false);
    }
  }, [
    setDataset,
    setDemoManualReviews,
    setImportError,
    setImportMessage,
    setInterpretation,
    setIsLoadingSample,
    setLimitations,
    setLocalEnterpriseImportResult,
    setLocalEnterpriseReliabilityResult,
    setLocalEnterpriseValidationResult,
    setNextActions,
    setReportTitle,
    setReviewStatus,
    setReviewer,
    setSelectedId,
    setUploadedTables,
    setWorkspaceRailMode,
    operations
  ]);

  const exportContractTemplate = useCallback(() => {
    downloadText("sena-data-contract-template.json", buildSenaContractTemplateJson(), "application/json");
  }, [downloadText]);

  return {
    applyMappedTables,
    clearContract,
    commitUploadedTables,
    exportContractTemplate,
    loadLessonStudySample,
    updateTableContract,
    updateTableField
  };
}
