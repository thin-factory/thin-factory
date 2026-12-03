import type { ThinFactoryEvent, StepName } from "./thin-factory-event.ts";
import type { ActorRole, AuthorRole, ContinuousIntegrationPresence, Route, RouteTable } from "./route-table.ts";

export class RoutingDecision {
  private static readonly NO_ROUTE = "no route";

  private static readonly STEP_SEPARATOR = ", ";

  private static readonly DETAIL_SEPARATOR = ", ";

  readonly event: ThinFactoryEvent;
  readonly steps: readonly StepName[];

  constructor(event: ThinFactoryEvent, steps: readonly StepName[]) {
    this.event = event;
    this.steps = steps;
  }

  describe(): string {
    const selectedSteps = this.steps.length === 0 ? RoutingDecision.NO_ROUTE : this.steps.join(RoutingDecision.STEP_SEPARATOR);
    const eventDetails = RoutingDecision.detailsOf(this.event);
    const eventText = eventDetails.length === 0 ? this.event.kind : `${this.event.kind} (${eventDetails.join(RoutingDecision.DETAIL_SEPARATOR)})`;
    return `event ${eventText} → ${selectedSteps}`;
  }

  private static detailsOf(event: ThinFactoryEvent): readonly string[] {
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

export interface RoleDirectory {
  readonly owners: readonly string[];
  readonly builder: string | undefined;
  readonly continuousIntegration: ContinuousIntegrationPresence;
}

export class Router {
  private static readonly BRANCH_GLOB_WILDCARD = "*";

  private readonly routeTable: RouteTable;

  private readonly roles: RoleDirectory;

  constructor(routeTable: RouteTable, roles: RoleDirectory) {
    this.routeTable = routeTable;
    this.roles = roles;
  }

  select(event: ThinFactoryEvent): RoutingDecision {
    const matchingRoutes = this.routeTable.routes.filter((route) => this.matches(route, event));
    const distinctSteps = new Set(matchingRoutes.map((route) => route.step));
    return new RoutingDecision(event, [...distinctSteps]);
  }

  private matches(route: Route, event: ThinFactoryEvent): boolean {
    const isSameKind = route.on === event.kind;
    const scheduleMatches = route.when.schedule === undefined || (event.kind === "schedule" && route.when.schedule === event.schedule);
    const stepMatches = route.when.step === undefined || (event.kind === "dispatch" && route.when.step === event.step);
    const branchMatches = route.when.pullRequestBranch === undefined || Router.branchMatches(route.when.pullRequestBranch, event);
    const authorMatches = route.when.pullRequestAuthor === undefined || this.authorMatches(route.when.pullRequestAuthor, event);
    const actorMatches = route.when.actor === undefined || this.actorMatches(route.when.actor, event);
    const continuousIntegrationMatches = route.when.continuousIntegration === undefined || route.when.continuousIntegration === this.roles.continuousIntegration;
    return isSameKind && scheduleMatches && stepMatches && branchMatches && authorMatches && actorMatches && continuousIntegrationMatches;
  }

  private authorMatches(authorRole: AuthorRole, event: ThinFactoryEvent): boolean {
    if (authorRole === "any") return true;
    if (!("pullRequest" in event && "author" in event.pullRequest)) return false;
    const author = event.pullRequest.author;
    if (authorRole === "owner") return this.isOwner(author);
    return this.isBuilder(author);
  }

  private actorMatches(actorRole: ActorRole, event: ThinFactoryEvent): boolean {
    if (actorRole === "any") return true;
    if (!("actor" in event)) return false;
    return this.isOwner(event.actor);
  }

  private isBuilder(login: string): boolean {
    return this.roles.builder !== undefined && Router.isSameLogin(this.roles.builder, login);
  }

  private isOwner(login: string): boolean {
    return this.roles.owners.some((owner) => Router.isSameLogin(owner, login));
  }

  private static isSameLogin(firstLogin: string, secondLogin: string): boolean {
    return firstLogin.toLowerCase() === secondLogin.toLowerCase();
  }

  private static branchMatches(branchPattern: string, event: ThinFactoryEvent): boolean {
    if (!("pullRequest" in event)) return false;
    const branch = event.pullRequest.branch;
    if (!branchPattern.endsWith(Router.BRANCH_GLOB_WILDCARD)) return branch === branchPattern;
    const branchPrefix = branchPattern.slice(0, -Router.BRANCH_GLOB_WILDCARD.length);
    return branch.startsWith(branchPrefix) && branch.length > branchPrefix.length;
  }
}
