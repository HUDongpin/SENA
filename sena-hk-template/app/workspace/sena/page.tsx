import { SenaFusionWorkspaceLoader } from "@/components/sena/SenaFusionWorkspaceLoader";
import { showcase } from "@/components/sena/four-views/showcase";

export const metadata = {
  title: "Layered Fusion Plot · Four Views | SENA.HK",
  description: "Explore social ties, code co-occurrence and person-to-code contributions across a conversation."
};

export default function SenaWorkspacePage() {
  return <SenaFusionWorkspaceLoader showcase={showcase} />;
}
