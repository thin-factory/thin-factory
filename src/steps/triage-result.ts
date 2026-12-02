import type { TriageProposal } from "../domain/triage-proposal.ts";

export type TriageResult =
  | { readonly kind: "proposals"; readonly proposals: readonly TriageProposal[] }
  | { readonly kind: "failed"; readonly report: string };
