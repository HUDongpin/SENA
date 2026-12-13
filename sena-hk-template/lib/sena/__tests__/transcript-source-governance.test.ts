import { describe, expect, it } from "vitest";
import { importSenaEnterpriseFiles, withSenaImportDatasetMetadata } from "../import-adapters";

function transcript(name: string, content: string) {
  return {
    name,
    text: async () => content,
    arrayBuffer: async () => new TextEncoder().encode(content).buffer
  };
}

const governance = {
  irbApprovalId: "SYNTHETIC-GOVERNANCE",
  consentScope: "Synthetic transcript regression only.",
  retentionPolicy: "Delete synthetic evidence after the test.",
  dataSteward: "Synthetic steward",
  reviewedAt: "2026-10-01T00:00:00.000Z"
};

describe("generated transcript identity governance", () => {
  it.each([true, false])("rejects a declared actor collision independently of file order (transcriptFirst=%s)", async (transcriptFirst) => {
    const prefix = `transcript-${transcriptFirst ? 1 : 2}-`;
    const roster = transcript("people.csv", `person_id,name,role,group\n${prefix}p-1,Declared actor,Participant,Declared`);
    const speech = transcript("speech.txt", "Ada: Synthetic #Evidence.");
    await expect(importSenaEnterpriseFiles(transcriptFirst ? [speech, roster] : [roster, speech]))
      .rejects.toThrow(/Generated transcript person ID .* collides with a declared identity/);
  });

  it("keeps intentionally shared declared identities unchanged", async () => {
    const roster = "person_id,name,role,group\nshared,Declared actor,Participant,Declared";
    const result = await importSenaEnterpriseFiles([transcript("people.csv", roster), transcript("people.csv", roster)]);
    expect(result.dataset.people).toHaveLength(1);
    expect(result.dataset.people[0].id).toBe("shared");
  });

  it.each([1, 2])("retains governance derivation for %s uploaded transcript sources", async (fileCount) => {
    const result = await importSenaEnterpriseFiles(
      Array.from({ length: fileCount }, (_, index) => transcript(`source-${index + 1}.txt`, `Speaker ${index + 1}: Synthetic #Evidence.`))
    );
    const dataset = withSenaImportDatasetMetadata(result.dataset, governance, governance.reviewedAt);
    expect(dataset.metadata?.consent).toEqual({
      instrument: governance.irbApprovalId,
      date: "2026-10-01",
      scope: governance.consentScope
    });
    expect(dataset.metadata?.retention.policy).toBe(governance.retentionPolicy);
    expect(dataset.metadata?.pseudonymization).toEqual({ personIdPolicy: "opaque", rosterMapping: "not-stored" });
  });
});
