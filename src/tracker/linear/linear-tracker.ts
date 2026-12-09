import type { LinearTrackerConfig } from "../../project-config/project-config.ts";
import type { TrackerResult } from "../tracker.ts";
import { LinearGuardClient } from "./linear-guard-client.ts";
import { LinearIssueClaim } from "./linear-issue-claim.ts";
import { LinearIssueStatusReader } from "./linear-issue-status-reader.ts";
import { LinearPickSnapshotReader } from "./linear-pick-snapshot-reader.ts";
import { LinearStatusCounter } from "./linear-status-counter.ts";

export class LinearTracker {
  private static readonly API_KEY_VARIABLE = "LINEAR_API_KEY";

  static of(trackerConfig: LinearTrackerConfig, environment: NodeJS.ProcessEnv, thinFactoryDirectory: string): TrackerResult {
    const apiKeyValue = environment[LinearTracker.API_KEY_VARIABLE];
    const apiKey = apiKeyValue === "" ? undefined : apiKeyValue;
    const { project } = trackerConfig;
    if (apiKey === undefined) return { configured: false, missingSettings: [LinearTracker.API_KEY_VARIABLE] };
    const client = new LinearGuardClient({ apiKey, fetchImplementation: fetch, thinFactoryDirectory });
    return {
      configured: true,
      tracker: {
        statusCounter: new LinearStatusCounter(client, project),
        pickReader: new LinearPickSnapshotReader(client, project),
        issueClaim: new LinearIssueClaim(client),
        issueStatusReader: new LinearIssueStatusReader(client),
      },
    };
  }
}
