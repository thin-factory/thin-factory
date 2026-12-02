import type { FactoryEvent, StepName } from "./factory-event.ts";
import type { Route, RouteTable } from "./route-table.ts";

export class RoutingDecision {
  readonly event: FactoryEvent;
  readonly steps: readonly StepName[];

  constructor(event: FactoryEvent, steps: readonly StepName[]) {
    this.event = event;
    this.steps = steps;
  }
}

export class Router {
  private readonly routeTable: RouteTable;

  constructor(routeTable: RouteTable) {
    this.routeTable = routeTable;
  }

  select(event: FactoryEvent): RoutingDecision {
    const matchingRoutes = this.routeTable.routes.filter((route) => Router.matches(route, event));
    const distinctSteps = new Set(matchingRoutes.map((route) => route.step));
    return new RoutingDecision(event, [...distinctSteps]);
  }

  private static matches(route: Route, event: FactoryEvent): boolean {
    const isSameKind = route.on === event.kind;
    const scheduleMatches = route.when.schedule === undefined || route.when.schedule === event.schedule;
    return isSameKind && scheduleMatches;
  }
}
