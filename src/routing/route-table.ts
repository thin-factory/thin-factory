import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { FACTORY_EVENT_KINDS, STEP_NAMES, type FactoryEventKind, type StepName } from "./factory-event.ts";

export interface RouteFilters {
  readonly schedule?: string;
  readonly step?: StepName;
}

export interface Route {
  readonly on: FactoryEventKind;
  readonly step: StepName;
  readonly when: RouteFilters;
}

export class RouteTable {
  private static readonly DEFAULT_TABLE_FILE = new URL("./default-route-table.yml", import.meta.url);

  private static readonly ROUTES_SCHEMA: z.ZodType<readonly Route[]> = z.array(
    z.strictObject({
      on: z.enum(FACTORY_EVENT_KINDS),
      step: z.enum(STEP_NAMES),
      when: z.strictObject({
        schedule: z.string().exactOptional(),
        step: z.enum(STEP_NAMES).exactOptional(),
      }).prefault({}),
    }),
  );

  readonly routes: readonly Route[];

  private constructor(routes: readonly Route[]) {
    this.routes = routes;
  }

  static default(): RouteTable {
    return RouteTable.parse(readFileSync(RouteTable.DEFAULT_TABLE_FILE, "utf8"));
  }

  static parse(yamlText: string): RouteTable {
    return new RouteTable(RouteTable.ROUTES_SCHEMA.parse(parseYaml(yamlText)));
  }
}
