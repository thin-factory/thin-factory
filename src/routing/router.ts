import type { FactoryEvent, StepName } from "./factory-event.ts";
import type { Route, RouteTable } from "./route-table.ts";

export class RoutingDecision {
  private static readonly NO_ROUTE = "no route";

  private static readonly STEP_SEPARATOR = ", ";

  private static readonly DETAIL_SEPARATOR = ", ";

  readonly event: FactoryEvent;
  readonly steps: readonly StepName[];

  constructor(event: FactoryEvent, steps: readonly StepName[]) {
    this.event = event;
    this.steps = steps;
  }

  describe(): string {
    const selectedSteps = this.steps.length === 0 ? RoutingDecision.NO_ROUTE : this.steps.join(RoutingDecision.STEP_SEPARATOR);
    const eventDetails = RoutingDecision.detailsOf(this.event);
    const eventText = eventDetails.length === 0 ? this.event.kind : `${this.event.kind} (${eventDetails.join(RoutingDecision.DETAIL_SEPARATOR)})`;
    return `event ${eventText} → ${selectedSteps}`;
  }

  private static detailsOf(event: FactoryEvent): readonly string[] {
    switch (event.kind) {
      case "schedule":
        return [event.schedule];
      case "dispatch":
        return [event.step];
      case "pr.opened":
        return [`pr ${event.pullRequest.branch}`, `author ${event.pullRequest.author}`, `actor ${event.actor}`];
      case "pr.review":
        return [`pr ${event.pullRequest.branch}`, `actor ${event.actor}`, `state ${event.state}`];
      case "pr.comment":
      case "pr.closed":
        return [`pr ${event.pullRequest.branch}`, `actor ${event.actor}`];
      case "pr.merged":
        return [`pr ${event.pullRequest.branch}`, `author ${event.pullRequest.author}`];
      case "checks.completed":
        return [`pr ${event.pullRequest.branch}`, `conclusion ${event.conclusion}`];
      case "main.moved":
        return [];
    }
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
