import { readFile } from "node:fs/promises";

export class InstructionLibrary {
  private static readonly DIRECTORY = new URL("../../instructions/", import.meta.url);

  static read(name: "triage" | "build" | "reviewability-check"): Promise<string> {
    return readFile(new URL(`${name}.md`, InstructionLibrary.DIRECTORY), "utf8");
  }
}
