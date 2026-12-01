import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EnvironmentVariables } from "../../src/cli/environment-variables.ts";

describe("EnvironmentVariables.runLink", () => {
  it("links the GitHub Actions run", () => {
    const variables = new EnvironmentVariables({
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "mohasarc/kudospage",
      GITHUB_RUN_ID: "42",
    });

    assert.equal(variables.runLink(), "https://github.com/mohasarc/kudospage/actions/runs/42");
  });

  it("has no run link outside GitHub Actions", () => {
    const variables = new EnvironmentVariables({ GITHUB_SERVER_URL: "https://github.com" });

    assert.equal(variables.runLink(), undefined);
  });
});
