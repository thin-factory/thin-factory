import type { GithubTrackerConfig } from "../../project-config/project-config.ts";
import type { TrackerResult } from "../tracker.ts";
import { GithubIssueClaim } from "./github-issue-claim.ts";
import { GithubIssueStatusReader } from "./github-issue-status-reader.ts";
import { GithubPickSnapshotReader } from "./github-pick-snapshot-reader.ts";
import { GithubProjectScope } from "./github-project-scope.ts";
import { GithubStatusCounter } from "./github-status-counter.ts";
import { GithubTrackerClient } from "./github-tracker-client.ts";

export class GithubTracker {
  private static readonly TOKEN_VARIABLE = "GH_TOKEN";

  private static readonly PROJECT_SETTING = "tracker.project";

  private static readonly REPOSITORY_SETTING = "tracker.repository";

  static of(trackerConfig: GithubTrackerConfig, environment: NodeJS.ProcessEnv, thinFactoryDirectory: string): TrackerResult {
    const tokenValue = environment[GithubTracker.TOKEN_VARIABLE];
    const token = tokenValue === "" ? undefined : tokenValue;
    const { project, repository } = trackerConfig;
    const isConfigured = token !== undefined && project !== undefined && repository !== undefined;
    if (!isConfigured) {
      const settings = [
        { name: GithubTracker.TOKEN_VARIABLE, isSet: token !== undefined },
        { name: GithubTracker.PROJECT_SETTING, isSet: project !== undefined },
        { name: GithubTracker.REPOSITORY_SETTING, isSet: repository !== undefined },
      ];
      return { configured: false, missingSettings: settings.filter((setting) => !setting.isSet).map((setting) => setting.name) };
    }
    const client = new GithubTrackerClient({ token, fetchImplementation: fetch, thinFactoryDirectory });
    const scope = new GithubProjectScope(project, repository);
    return {
      configured: true,
      tracker: {
        statusCounter: new GithubStatusCounter(client, scope),
        pickReader: new GithubPickSnapshotReader(client, scope),
        issueClaim: new GithubIssueClaim(client, scope),
        issueStatusReader: new GithubIssueStatusReader(client, scope),
      },
    };
  }
}
