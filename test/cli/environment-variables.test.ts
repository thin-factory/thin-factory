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

describe("EnvironmentVariables.providerSecrets", () => {
  it("reads the Linear API key and the Factory GitHub token", () => {
    const variables = new EnvironmentVariables({ LINEAR_API_KEY: "lin_api_test", FACTORY_GITHUB_TOKEN: "ghp_test" });

    assert.deepEqual(variables.providerSecrets(), { linearApiKey: "lin_api_test", githubToken: "ghp_test" });
  });

  it("names a missing secret", () => {
    assert.throws(() => new EnvironmentVariables({ FACTORY_GITHUB_TOKEN: "ghp_test" }).providerSecrets(), /LINEAR_API_KEY/);
    assert.throws(() => new EnvironmentVariables({ LINEAR_API_KEY: "lin_api_test" }).providerSecrets(), /FACTORY_GITHUB_TOKEN/);
  });

  it("treats an empty secret as missing", () => {
    const variables = new EnvironmentVariables({ LINEAR_API_KEY: "", FACTORY_GITHUB_TOKEN: "ghp_test" });

    assert.throws(() => variables.providerSecrets(), /LINEAR_API_KEY/);
  });
});

describe("EnvironmentVariables.linearApiKey", () => {
  it("reads the Linear API key without the Factory GitHub token", () => {
    assert.equal(new EnvironmentVariables({ LINEAR_API_KEY: "lin_api_test" }).linearApiKey(), "lin_api_test");
  });

  it("names the missing Linear API key", () => {
    assert.throws(() => new EnvironmentVariables({ FACTORY_GITHUB_TOKEN: "ghp_test" }).linearApiKey(), /LINEAR_API_KEY/);
  });
});
