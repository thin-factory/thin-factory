import type { HarnessSelection } from "../agent-run/harness-invocation.ts";
import type { StepName } from "../routing/thin-factory-event.ts";
import type { RouteTable } from "../routing/route-table.ts";

export const BUILD_STRATEGIES = ["scheduled", "continuous"] as const;

export type BuildStrategy = (typeof BUILD_STRATEGIES)[number];

export interface CapsConfig {
  readonly maxBuilding: number;
  readonly maxInReview: number;
  readonly maxBuildsPerDay: number;
  readonly maxGateRounds: number;
  readonly maxFixing: number;
  readonly maxFixBuildsPerDay: number;
}

export class HarnessConfig {
  private static readonly HARNESS_STEP_OF: Readonly<Partial<Record<StepName, StepName>>> = { fix: "build" };

  readonly default: HarnessSelection;
  readonly perStep: Partial<Record<StepName, HarnessSelection>>;

  constructor(defaultSelection: HarnessSelection, perStep: Partial<Record<StepName, HarnessSelection>>) {
    this.default = defaultSelection;
    this.perStep = perStep;
  }

  harnessFor(step: StepName): HarnessSelection {
    return this.perStep[HarnessConfig.HARNESS_STEP_OF[step] ?? step] ?? this.default;
  }
}

export interface LinearTrackerConfig {
  readonly provider: "linear";
  readonly team: string | undefined;
}

export interface GithubProjectReference {
  readonly organization: string;
  readonly number: number;
}

export interface GithubTrackerConfig {
  readonly provider: "github";
  readonly project: GithubProjectReference | undefined;
  readonly repository: string | undefined;
}

export type TrackerConfig = LinearTrackerConfig | GithubTrackerConfig;

export interface CodeHostConfig {
  readonly provider: "github";
  readonly repository: string;
}

export interface IdentitiesConfig {
  readonly builder: string;
  readonly reviewer: string;
}

export interface ProjectConfig {
  readonly thinFactoryVersion: string | undefined;
  readonly tracker: TrackerConfig | undefined;
  readonly codeHost: CodeHostConfig | undefined;
  readonly owners: readonly string[];
  readonly identities: IdentitiesConfig | undefined;
  readonly harness: HarnessConfig;
  readonly checkCommands: readonly string[];
  readonly ciWorkflows: readonly string[];
  readonly caps: CapsConfig;
  readonly buildStrategy: BuildStrategy;
  readonly schedules: Readonly<Record<string, string>>;
  readonly statusLines: boolean;
  readonly agentTimeoutMinutes: number;
  readonly routeTable: RouteTable;
}
