import { writeFile } from "node:fs/promises";
import { ProjectConfigLoader } from "../src/project-config/project-config-loader.ts";

const SCHEMA_FILE = new URL("../schema/project-config.schema.json", import.meta.url);

const JSON_INDENT = 2;

await writeFile(SCHEMA_FILE, `${JSON.stringify(ProjectConfigLoader.jsonSchema(), null, JSON_INDENT)}\n`);
