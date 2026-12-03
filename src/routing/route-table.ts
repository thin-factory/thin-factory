import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { THIN_FACTORY_EVENT_KINDS, STEP_NAMES, type ThinFactoryEventKind, type StepName } from "./thin-factory-event.ts";

const AUTHOR_ROLES = ["builder", "owner", "any"] as const;

export type AuthorRole = (typeof AUTHOR_ROLES)[number];

const ACTOR_ROLES = ["owner", "any"] as const;

export type ActorRole = (typeof ACTOR_ROLES)[number];

const CONTINUOUS_INTEGRATION_PRESENCES = ["present", "absent"] as const;

export type ContinuousIntegrationPresence = (typeof CONTINUOUS_INTEGRATION_PRESENCES)[number];

export interface RouteFilters {
  readonly schedule?: string;
  readonly step?: StepName;
  readonly pullRequestBranch?: string;
  readonly pullRequestAuthor?: AuthorRole;
  readonly actor?: ActorRole;
  readonly continuousIntegration?: ContinuousIntegrationPresence;
}

export interface Route {
  readonly on: ThinFactoryEventKind;
  readonly step: StepName;
  readonly when: RouteFilters;
}

export class RouteTable {
  private static readonly DEFAULT_TABLE_FILE = new URL("./default-route-table.yml", import.meta.url);

  private static readonly FILTER_KEYS_SCHEMA = z.strictObject({
    schedule: z.string().exactOptional(),
    step: z.enum(STEP_NAMES).exactOptional(),
    "pr.branch": z.string().exactOptional(),
    "pr.author": z.enum(AUTHOR_ROLES).exactOptional(),
    actor: z.enum(ACTOR_ROLES).exactOptional(),
    ci: z.enum(CONTINUOUS_INTEGRATION_PRESENCES).exactOptional(),
  });

  static readonly SCHEMA: z.ZodType<RouteTable> = z.array(
    z.strictObject({
      on: z.enum(THIN_FACTORY_EVENT_KINDS),
      step: z.enum(STEP_NAMES),
      when: RouteTable.FILTER_KEYS_SCHEMA.prefault({}).transform((when) => RouteTable.filtersOf(when)),
    }),
  ).transform((routes) => new RouteTable(routes));

  readonly routes: readonly Route[];

  private constructor(routes: readonly Route[]) {
    this.routes = routes;
  }

  static default(): RouteTable {
    return RouteTable.parse(readFileSync(RouteTable.DEFAULT_TABLE_FILE, "utf8"));
  }

  static parse(yamlText: string): RouteTable {
    return RouteTable.SCHEMA.parse(parseYaml(yamlText));
  }

  private static filtersOf(when: z.output<typeof RouteTable.FILTER_KEYS_SCHEMA>): RouteFilters {
    const { "pr.branch": pullRequestBranch, "pr.author": pullRequestAuthor, ci: continuousIntegration, ...sameNamedFilters } = when;
    const branchFilter = pullRequestBranch === undefined ? {} : { pullRequestBranch };
    const authorFilter = pullRequestAuthor === undefined ? {} : { pullRequestAuthor };
    const continuousIntegrationFilter = continuousIntegration === undefined ? {} : { continuousIntegration };
    return { ...sameNamedFilters, ...branchFilter, ...authorFilter, ...continuousIntegrationFilter };
  }
}
