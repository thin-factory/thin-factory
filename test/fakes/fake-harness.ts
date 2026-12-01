import type { Harness, HarnessRequest, HarnessResult } from "../../src/ports/harness.ts";

export class FakeHarness implements Harness {
  readonly requests: HarnessRequest[] = [];
  private readonly scriptedResults: HarnessResult[];

  constructor(scriptedResults: readonly HarnessResult[]) {
    this.scriptedResults = [...scriptedResults];
  }

  run(request: HarnessRequest): Promise<HarnessResult> {
    this.requests.push(request);
    const result = this.scriptedResults.shift();
    if (result === undefined) return Promise.reject(new Error("FakeHarness has no scripted result left"));
    return Promise.resolve(result);
  }
}
