import type { Caps } from "../domain/caps.ts";
import type { CodeHost } from "../ports/code-host.ts";
import type { Tracker } from "../ports/tracker.ts";

export interface StepEnvironment {
  readonly runLink?: string;
  readonly now: () => Date;
  readonly caps: Caps;
}

export interface StepPorts {
  readonly tracker: Tracker;
  readonly codeHost: CodeHost;
}
