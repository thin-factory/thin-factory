import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { ProjectConfigLoader } from "../../src/project-config/project-config-loader.ts";

const COMMITTED_SCHEMA_FILE = new URL("../../schema/project-config.schema.json", import.meta.url);

describe("schema/project-config.schema.json", () => {
  it("matches the schema ProjectConfigLoader validates with; regenerate it with pnpm schema", async () => {
    const committedSchema: unknown = JSON.parse(await readFile(COMMITTED_SCHEMA_FILE, "utf8"));

    assert.deepEqual(committedSchema, ProjectConfigLoader.jsonSchema());
  });
});
