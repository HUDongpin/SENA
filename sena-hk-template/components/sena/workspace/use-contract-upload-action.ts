"use client";

import { type ChangeEvent, type SetStateAction, useCallback } from "react";
import { SENA_SCHEMA_VERSIONS } from "@/lib/sena/schema-registry";
import type { SenaEnterpriseImportResult } from "@/lib/sena/import-adapters";
import type { SenaLocalReliabilityImportResult } from "@/lib/sena/reliability-adapters";
import type {
  SenaDataset,
  SenaDemoVerification,
  SenaProjectSnapshot
} from "@/lib/sena/types";
import type { SenaSnapshotRestoreResult } from "@/lib/sena/snapshot-restore";
import { useWorkspaceOperationScope, type WorkspaceOperationScope } from "./workspace-operation-scope";
import { requestSenaSnapshotRestore } from "./api-client";
import type { LocalEnterpriseValidationResult } from "./enterprise-contracts";
import {
  importSenaDemoVerification,
  importSenaJsonContract,
  inferSenaColumnMapping,
  inferSenaTableFromName,
  parseSenaCsv,
  senaDatasetMetadataFromJson
} from "./analysis-runtime";
import type { UploadedSenaTable } from "./uploaded-table-mapper";
import { formatResearcherImportError } from "./workspace-data-import-feedback-section";
import type { WorkspaceRailMode } from "./workspace-shell-panels";
import type { DemoManualReviewState } from "./use-demo-verification-manual-review-actions";

export type ContractUploadActionOptions = {
  operationScope?: WorkspaceOperationScope;
  applyDemoVerificationManualReviews: (verification: SenaDemoVerification, fileName: string) => void;
  commitUploadedTables: (tables: SetStateAction<UploadedSenaTable[]>) => void;
  importFilesViaEnterpriseApi: (files: File[], isCurrent?: () => boolean) => Promise<void>;
  restoreProjectSnapshot: (snapshot: SenaProjectSnapshot, fileName: string, isCurrent?: () => boolean) => void | Promise<void>;
  restoreValidatedProjectSnapshot: (result: SenaSnapshotRestoreResult, fileName: string, isCurrent?: () => boolean) => void | Promise<void>;
  setDataset: (dataset: SenaDataset) => void;
  setDemoManualReviews: (manualReviews: DemoManualReviewState) => void;
  setImportError: (message: string | null) => void;
  setImportMessage: (message: string) => void;
  setLocalEnterpriseImportResult: (result: SenaEnterpriseImportResult | null) => void;
  setLocalEnterpriseReliabilityResult: (result: SenaLocalReliabilityImportResult | null) => void;
  setLocalEnterpriseValidationResult: (result: LocalEnterpriseValidationResult | null) => void;
  setUploadedTables: (tables: UploadedSenaTable[]) => void;
  setWorkspaceRailMode: (mode: WorkspaceRailMode) => void;
  uploadedTables: UploadedSenaTable[];
};

export function useContractUploadAction({
  operationScope,
  applyDemoVerificationManualReviews,
  commitUploadedTables,
  importFilesViaEnterpriseApi,
  restoreProjectSnapshot,
  restoreValidatedProjectSnapshot,
  setDataset,
  setDemoManualReviews,
  setImportError,
  setImportMessage,
  setLocalEnterpriseImportResult,
  setLocalEnterpriseReliabilityResult,
  setLocalEnterpriseValidationResult,
  setUploadedTables,
  setWorkspaceRailMode
}: ContractUploadActionOptions) {
  const operations = useWorkspaceOperationScope(operationScope);
  const handleContractUpload = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;
    const isCurrent = operations.begin(files.every((file) => /\.csv$/i.test(file.name)) ? "append" : "replace");
    setWorkspaceRailMode("sets");
    try {
      if (files.some((file) => !/\.(csv|json)$/i.test(file.name))) {
        await importFilesViaEnterpriseApi(files, isCurrent);
        return;
      }

      // Batches that include a standalone dataset-metadata JSON go through the
      // enterprise import adapters so five-CSV uploads can attach governance
      // metadata that plain CSV tables cannot carry.
      const jsonTexts = await Promise.all(files.map(async (file) => (
        file.name.toLowerCase().endsWith(".json") ? await file.text() : null
      )));
      if (!isCurrent()) return;
      if (jsonTexts.some((text) => text !== null && Boolean(senaDatasetMetadataFromJson(text)))) {
        await importFilesViaEnterpriseApi(files, isCurrent);
        return;
      }

      let replacedDataset = false;
      const nextTables: UploadedSenaTable[] = [];
      for (const file of files) {
        const text = await file.text();
        if (!isCurrent()) return;
        if (file.name.toLowerCase().endsWith(".json")) {
          const parsed = JSON.parse(text);
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            !Array.isArray(parsed) &&
            (parsed as Record<string, unknown>).schemaVersion === SENA_SCHEMA_VERSIONS.projectSnapshot
          ) {
            await restoreProjectSnapshot(parsed as SenaProjectSnapshot, file.name, isCurrent);
            if (!isCurrent()) return;
            replacedDataset = true;
            continue;
          }

          if (
            typeof parsed === "object" &&
            parsed !== null &&
            !Array.isArray(parsed) &&
            (parsed as Record<string, unknown>).schemaVersion === SENA_SCHEMA_VERSIONS.reviewPacket
          ) {
            const result = await requestSenaSnapshotRestore(parsed);
            if (!isCurrent()) return;
            if (!result.reviewPacket) throw new Error("Review packet restore response is missing review metadata.");
            await restoreValidatedProjectSnapshot(result, file.name, isCurrent);
            replacedDataset = true;
            setImportMessage(`${file.name}: review packet restored editable workspace state (${result.reviewPacket.auditStatus}; ${result.reviewPacket.pilotReadinessStatus}).`);
            setImportError(null);
            continue;
          }

          if (
            typeof parsed === "object" &&
            parsed !== null &&
            !Array.isArray(parsed) &&
            (parsed as Record<string, unknown>).schemaVersion === SENA_SCHEMA_VERSIONS.demoVerification
          ) {
            applyDemoVerificationManualReviews(importSenaDemoVerification(parsed), file.name);
            continue;
          }

          const result = importSenaJsonContract(parsed);
          replacedDataset = true;
          setDataset(result.dataset);
          setUploadedTables([]);
          setLocalEnterpriseImportResult(null);
          setLocalEnterpriseReliabilityResult(null);
          setLocalEnterpriseValidationResult(null);
          setDemoManualReviews({});
          setImportMessage(`${file.name}: JSON contract loaded.`);
          setImportError(null);
          continue;
        }

        const parsed = parseSenaCsv(text);
        const table = inferSenaTableFromName(file.name);
        nextTables.push({
          id: `${file.name}-${crypto.randomUUID()}`,
          name: file.name,
          table,
          columns: parsed.columns,
          rows: parsed.rows,
          mapping: inferSenaColumnMapping(table, parsed.columns),
          // Ragged-row repairs travel with the table so a truncated export keeps
          // disclosing itself through every later remap, not just this upload.
          warnings: parsed.warnings.map((warning) => `${file.name}: ${warning}`)
        });
      }

      if (nextTables.length > 0) {
        commitUploadedTables(replacedDataset ? nextTables : (tables) => [...tables, ...nextTables]);
      }
    } catch (error) {
      if (!isCurrent()) return;
      setImportError(formatResearcherImportError(error, "SENA import failed."));
    } finally {
      input.value = "";
    }
  }, [
    applyDemoVerificationManualReviews,
    commitUploadedTables,
    importFilesViaEnterpriseApi,
    restoreProjectSnapshot,
    restoreValidatedProjectSnapshot,
    setDataset,
    setDemoManualReviews,
    setImportError,
    setImportMessage,
    setLocalEnterpriseImportResult,
    setLocalEnterpriseReliabilityResult,
    setLocalEnterpriseValidationResult,
    setUploadedTables,
    setWorkspaceRailMode,
    operations
  ]);

  return {
    handleContractUpload
  };
}
