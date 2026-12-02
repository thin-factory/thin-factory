import type { FactoryEvent, StepName } from "./factory-event.ts";
import type { Route, RouteTable } from "./route-table.ts";

export class RoutingDecision {
  private static readonly NO_ROUTE = "no route";

  private static readonly STEP_SEPARATOR = ", ";

  readonly event: FactoryEvent;
  readonly steps: readonly StepName[];

  constructor(event: FactoryEvent, steps: readonly StepName[]) {
    this.event = event;
    this.steps = steps;
  }

  describe(): string {
    const selectedSteps = this.steps.length === 0 ? RoutingDecision.NO_ROUTE : this.steps.join(RoutingDecision.STEP_SEPARATOR);
    return `event ${this.event.kind} (${this.eventDetail()}) → ${selectedSteps}`;
  }

  private eventDetail(): string {
    if (this.event.kind === "schedule") return this.event.schedule;
    return this.event.step;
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
    const scheduleMatches = route.when.schedule === undefined || (event.kind === "schedule" && route.when.schedule === event.schedule);
    const stepMatches = route.when.step === undefined || (event.kind === "dispatch" && route.when.step === event.step);
    return isSameKind && scheduleMatches && stepMatches;
  }
}
