import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseDocument, type YAMLError } from "yaml";
import { z } from "zod";
import { HARNESS_NAMES, type HarnessSelection } from "../agent-run/harness-invocation.ts";
import { RouteTable } from "../routing/route-table.ts";
import {
  BUILD_STRATEGIES,
  type CodeHostConfig,
  type GithubTrackerConfig,
  HarnessConfig,
  type LinearTrackerConfig,
  type ProjectConfig,
  type TrackerConfig,
} from "./project-config.ts";

export type ProjectConfigResult =
  | { readonly valid: true; readonly config: ProjectConfig }
  | { readonly valid: false; readonly problems: readonly string[] };

export class ProjectConfigLoader {
  static readonly CONFIG_PATH = ".thin-factory/config.yml";

  private static readonly CRON_FIELD_SEPARATOR = /\s+/;

  private static readonly CRON_FIELD_PATTERN = String.raw`(?:\*|\d+(?:-\d+)?)(?:/\d+)?(?:,(?:\*|\d+(?:-\d+)?)(?:/\d+)?)*`;

  private static readonly CRON_PATTERN = new RegExp(String.raw`^\s*${ProjectConfigLoader.CRON_FIELD_PATTERN}(?:\s+${ProjectConfigLoader.CRON_FIELD_PATTERN}){4}\s*$`);

  private static readonly NOT_A_CRON = "expected a five-field cron expression";

  private static readonly STEP_HARNESS_SCHEMA = z
    .strictObject({
      provider: z.enum(HARNESS_NAMES),
      model: z.string().exactOptional(),
    })
    .transform((stepHarness) => ProjectConfigLoader.selectionOf(stepHarness.provider, stepHarness.model));

  private static readonly HARNESS_SCHEMA = z
    .strictObject({
      default: z.enum(HARNESS_NAMES).default("claude-code"),
      triage: ProjectConfigLoader.STEP_HARNESS_SCHEMA.exactOptional(),
      build: ProjectConfigLoader.STEP_HARNESS_SCHEMA.exactOptional(),
      gate: ProjectConfigLoader.STEP_HARNESS_SCHEMA.exactOptional(),
      "owner-decision": ProjectConfigLoader.STEP_HARNESS_SCHEMA.exactOptional(),
    })
    .prefault({})
    .transform(({ default: defaultHarness, ...perStep }) => new HarnessConfig({ harness: defaultHarness }, perStep));

  private static readonly CAPS_SCHEMA = z
    .strictObject({
      max_building: z.number().int().nonnegative().default(1),
      max_in_review: z.number().int().nonnegative().default(3),
      max_builds_per_day: z.number().int().nonnegative().default(3),
      max_gate_rounds: z.number().int().positive().default(3),
      max_fixing: z.number().int().nonnegative().default(1),
      max_fix_builds_per_day: z.number().int().nonnegative().default(10),
    })
    .prefault({})
    .transform((caps) => ({
      maxBuilding: caps.max_building,
      maxInReview: caps.max_in_review,
      maxBuildsPerDay: caps.max_builds_per_day,
      maxGateRounds: caps.max_gate_rounds,
      maxFixing: caps.max_fixing,
      maxFixBuildsPerDay: caps.max_fix_builds_per_day,
    }));

  private static readonly LINEAR_TRACKER_SCHEMA = z
    .strictObject({ provider: z.literal("linear"), team: z.string().exactOptional() })
    .transform((tracker): LinearTrackerConfig => ({ provider: tracker.provider, team: tracker.team }));

  private static readonly GITHUB_PROJECT_PATTERN = /^[^/\s]+\/[1-9]\d*$/;

  private static readonly NOT_A_GITHUB_PROJECT = "expected <organization>/<number>";

  private static readonly GITHUB_PROJECT_SEPARATOR = "/";

  private static readonly GITHUB_TRACKER_SCHEMA = z
    .strictObject({
      provider: z.literal("github"),
      project: z
        .string()
        .regex(ProjectConfigLoader.GITHUB_PROJECT_PATTERN, ProjectConfigLoader.NOT_A_GITHUB_PROJECT)
        .transform((project) => {
          const [organization = "", projectNumber = ""] = project.split(ProjectConfigLoader.GITHUB_PROJECT_SEPARATOR);
          return { organization, number: Number(projectNumber) };
        })
        .exactOptional(),
      repository: z.string().exactOptional(),
    })
    .transform((tracker): GithubTrackerConfig => ({ provider: tracker.provider, project: tracker.project, repository: tracker.repository }));

  private static readonly TRACKER_SCHEMA = z.discriminatedUnion("provider", [ProjectConfigLoader.LINEAR_TRACKER_SCHEMA, ProjectConfigLoader.GITHUB_TRACKER_SCHEMA]);

  private static readonly SCHEMA: z.ZodType<ProjectConfig> = z
    .strictObject({
      thin_factory_version: z.string().exactOptional(),
      tracker: ProjectConfigLoader.TRACKER_SCHEMA.exactOptional(),
      code_host: z.strictObject({ provider: z.literal("github"), repository: z.string() }).exactOptional(),
      owners: z.array(z.string()).default([]),
      identities: z.strictObject({ builder: z.string(), reviewer: z.string() }).exactOptional(),
      harness: ProjectConfigLoader.HARNESS_SCHEMA,
      check_commands: z.array(z.string()).default([]),
      ci_workflows: z.array(z.string()).default([]),
      caps: ProjectConfigLoader.CAPS_SCHEMA,
      build_strategy: z.enum(BUILD_STRATEGIES).default("scheduled"),
      schedules: z
        .record(z.string(), z.string().regex(ProjectConfigLoader.CRON_PATTERN, ProjectConfigLoader.NOT_A_CRON))
        .superRefine((schedules, context) => {
          ProjectConfigLoader.reportRepeatedCrons(schedules, context);
        })
        .default({ triage: "0 6 * * *", build: "0 * * * *", fix: "30 * * * *" }),
      status_lines: z.boolean().default(true),
      agent_timeout_minutes: z.number().positive().default(60),
      routes: RouteTable.SCHEMA.exactOptional(),
    })
    .transform((file) => ({
      thinFactoryVersion: file.thin_factory_version,
      tracker: ProjectConfigLoader.trackerWithIssuesRepository(file.tracker, file.code_host),
      codeHost: file.code_host,
      owners: file.owners,
      identities: file.identities,
      harness: file.harness,
      checkCommands: file.check_commands,
      ciWorkflows: file.ci_workflows,
      caps: file.caps,
      buildStrategy: file.build_strategy,
      schedules: file.schedules,
      statusLines: file.status_lines,
      agentTimeoutMinutes: file.agent_timeout_minutes,
      routeTable: file.routes ?? RouteTable.default(),
    }));

  private static readonly MISSING_FILE_ERROR_CODE = "ENOENT";

  private static readonly NO_KEYS = {};

  private static readonly KEY_PATH_SEPARATOR = ".";

  private static readonly UNKNOWN_KEY = "unknown key";

  static async load(projectDirectory: string): Promise<ProjectConfigResult> {
    const configText = await ProjectConfigLoader.configText(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH));
    if (configText === undefined) return ProjectConfigLoader.validate(ProjectConfigLoader.NO_KEYS);
    const configDocument = parseDocument(configText);
    if (configDocument.errors.length > 0) return { valid: false, problems: configDocument.errors.map((error) => ProjectConfigLoader.describeYamlError(error)) };
    return ProjectConfigLoader.validate(configDocument.toJS() ?? ProjectConfigLoader.NO_KEYS);
  }

  static jsonSchema(): object {
    return z.toJSONSchema(ProjectConfigLoader.SCHEMA, { io: "input" });
  }

  private static validate(configFile: unknown): ProjectConfigResult {
    const parsed = ProjectConfigLoader.SCHEMA.safeParse(configFile);
    if (parsed.success) return { valid: true, config: parsed.data };
    return { valid: false, problems: parsed.error.issues.flatMap((issue) => ProjectConfigLoader.describeIssue(issue)) };
  }

  private static describeIssue(issue: z.core.$ZodIssue): string[] {
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((unknownKey) => `${ProjectConfigLoader.keyPath([...issue.path, unknownKey])}: ${ProjectConfigLoader.UNKNOWN_KEY}`);
    }
    return [`${ProjectConfigLoader.keyPath(issue.path)}: ${issue.message}`];
  }

  private static describeYamlError(error: YAMLError): string {
    const [summaryLine] = error.message.split("\n");
    return `${ProjectConfigLoader.CONFIG_PATH}: ${summaryLine ?? error.code}`;
  }

  private static keyPath(keys: readonly PropertyKey[]): string {
    if (keys.length === 0) return ProjectConfigLoader.CONFIG_PATH;
    return keys.map(String).join(ProjectConfigLoader.KEY_PATH_SEPARATOR);
  }

  private static async configText(configPath: string): Promise<string | undefined> {
    try {
      return await readFile(configPath, "utf8");
    } catch (error) {
      if (ProjectConfigLoader.isMissingFile(error)) return undefined;
      throw error;
    }
  }

  private static isMissingFile(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === ProjectConfigLoader.MISSING_FILE_ERROR_CODE;
  }

  private static reportRepeatedCrons(schedules: Readonly<Record<string, string>>, context: z.RefinementCtx): void {
    const firstScheduleByCron = new Map<string, string>();
    for (const [scheduleName, cron] of Object.entries(schedules)) {
      const normalizedCron = cron.trim().split(ProjectConfigLoader.CRON_FIELD_SEPARATOR).join(" ");
      const firstSchedule = firstScheduleByCron.get(normalizedCron);
      if (firstSchedule === undefined) {
        firstScheduleByCron.set(normalizedCron, scheduleName);
        continue;
      }
      context.addIssue({ code: "custom", path: [scheduleName], message: `same cron as schedules.${firstSchedule}` });
    }
  }

  private static trackerWithIssuesRepository(tracker: TrackerConfig | undefined, codeHost: CodeHostConfig | undefined): TrackerConfig | undefined {
    if (tracker?.provider !== "github") return tracker;
    return { ...tracker, repository: tracker.repository ?? codeHost?.repository };
  }

  private static selectionOf(harness: HarnessSelection["harness"], model: string | undefined): HarnessSelection {
    if (model === undefined) return { harness };
    return { harness, model };
  }
}
