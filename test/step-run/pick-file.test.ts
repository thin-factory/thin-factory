import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { PickFile } from "../../src/step-run/pick-file.ts";

class PickFiles {
  static async with(text: string): Promise<string> {
    const pickFile = path.join(await mkdtemp(path.join(tmpdir(), "thin-factory-pick-")), "pick");
    await writeFile(pickFile, text);
    return pickFile;
  }
}

describe("PickFile.read", () => {
  it("reads one Issue identifier per line, in order, ignoring blank lines and surrounding space", async () => {
    const pickFile = await PickFiles.with("KUD-4\n\n  KUD-5  \nKUD-3\n");

    const identifiers = await PickFile.read(pickFile);

    assert.deepEqual(identifiers, ["KUD-4", "KUD-5", "KUD-3"]);
  });

  it("reads no identifier from a pick file the agent didn't write", async () => {
    const missingPickFile = path.join(await mkdtemp(path.join(tmpdir(), "thin-factory-pick-")), "pick");

    const identifiers = await PickFile.read(missingPickFile);

    assert.deepEqual(identifiers, []);
  });
});
