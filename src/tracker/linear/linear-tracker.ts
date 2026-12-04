import type { ProjectConfig } from "../../project-config/project-config.ts";
import type { Tracker } from "../tracker.ts";
import { LinearGuardClient } from "./linear-guard-client.ts";
import { LinearIssueClaim } from "./linear-issue-claim.ts";
import { LinearIssueStatusReader } from "./linear-issue-status-reader.ts";
import { LinearPickSnapshotReader } from "./linear-pick-snapshot-reader.ts";
import { LinearStatusCounter } from "./linear-status-counter.ts";

export type LinearTrackerResult =
  | { readonly configured: true; readonly tracker: Tracker }
  | { readonly configured: false; readonly missingSettings: readonly string[] };

export class LinearTracker {
  private static readonly API_KEY_VARIABLE = "LINEAR_API_KEY";

  private static readonly TEAM_SETTING = "tracker.team";

  static of(config: ProjectConfig, environment: NodeJS.ProcessEnv, thinFactoryDirectory: string): LinearTrackerResult {
    const apiKeyValue = environment[LinearTracker.API_KEY_VARIABLE];
    const apiKey = apiKeyValue === "" ? undefined : apiKeyValue;
    const team = config.tracker?.team;
    const isConfigured = apiKey !== undefined && team !== undefined;
    if (!isConfigured) {
      const settings = [
        { name: LinearTracker.API_KEY_VARIABLE, isSet: apiKey !== undefined },
        { name: LinearTracker.TEAM_SETTING, isSet: team !== undefined },
      ];
      return { configured: false, missingSettings: settings.filter((setting) => !setting.isSet).map((setting) => setting.name) };
    }
    const client = new LinearGuardClient({ apiKey, fetchImplementation: fetch, thinFactoryDirectory });
    return {
      configured: true,
      tracker: {
        statusCounter: new LinearStatusCounter(client, team),
        pickReader: new LinearPickSnapshotReader(client, team),
        issueClaim: new LinearIssueClaim(client, team),
        issueStatusReader: new LinearIssueStatusReader(client),
      },
    };
  }
}
