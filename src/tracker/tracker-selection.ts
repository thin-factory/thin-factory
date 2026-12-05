import type { ProjectConfig } from "../project-config/project-config.ts";
import { GithubTracker } from "./github/github-tracker.ts";
import { LinearTracker } from "./linear/linear-tracker.ts";
import type { TrackerResult } from "./tracker.ts";

export class TrackerSelection {
  private static readonly TRACKER_SETTING = "tracker";

  static of(config: ProjectConfig, environment: NodeJS.ProcessEnv, thinFactoryDirectory: string): TrackerResult {
    if (config.tracker === undefined) return { configured: false, missingSettings: [TrackerSelection.TRACKER_SETTING] };
    if (config.tracker.provider === "github") return GithubTracker.of(config.tracker, environment, thinFactoryDirectory);
    return LinearTracker.of(config.tracker, environment, thinFactoryDirectory);
  }
}
