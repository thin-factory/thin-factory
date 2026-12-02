import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

interface KitReference {
  readonly markdownFile: string;
  readonly referencedPath: string;
  readonly resolvedPath: string;
}

class KitReferences {
  private static readonly FACTORY_DIRECTORY = fileURLToPath(new URL("..", import.meta.url));

  private static readonly SCANNED_DIRECTORIES = ["kits", "providers", "templates", "skills"];

  private static readonly PROJECT_PATHS = [/^AGENTS\.md$/, /^\.factory\//];

  private static readonly FENCED_BLOCK = /^```[\s\S]*?^```/gm;

  private static readonly CODE_SPAN = /`([^`\n]+)`/g;

  private static readonly LINK_TARGET = /\]\(([^)\s]+)\)/g;

  private static readonly PATH_LIKE = /^[\w./<>-]+(\.(md|ya?ml|json|graphql|ts)|\/)$/;

  private static readonly EXTERNAL_LINK = /^([a-z]+:|#)/;

  static async markdownFiles(): Promise<string[]> {
    const scannedDirectories = KitReferences.SCANNED_DIRECTORIES.map((directory) => path.join(KitReferences.FACTORY_DIRECTORY, directory)).filter(
      (directory) => existsSync(directory),
    );
    const filesPerDirectory = await Promise.all(scannedDirectories.map((directory) => readdir(directory, { recursive: true })));
    return scannedDirectories.flatMap((directory, index) =>
      (filesPerDirectory[index] ?? []).filter((file) => file.endsWith(".md")).map((file) => path.join(directory, file)),
    );
  }

  static async unresolved(markdownFiles: readonly string[]): Promise<KitReference[]> {
    const referencesPerFile = await Promise.all(markdownFiles.map((markdownFile) => KitReferences.referencesIn(markdownFile)));
    return referencesPerFile.flat().filter((reference) => !existsSync(reference.resolvedPath));
  }

  static describe(reference: KitReference): string {
    return `${path.relative(KitReferences.FACTORY_DIRECTORY, reference.markdownFile)}: ${reference.referencedPath}`;
  }

  private static async referencesIn(markdownFile: string): Promise<KitReference[]> {
    const text = (await readFile(markdownFile, "utf8")).replace(KitReferences.FENCED_BLOCK, "");
    const factoryPaths = [...text.matchAll(KitReferences.CODE_SPAN)]
      .map((match) => match[1] ?? "")
      .filter((codeSpan) => KitReferences.PATH_LIKE.test(codeSpan) && !KitReferences.isProjectPath(codeSpan))
      .map((referencedPath) => ({ markdownFile, referencedPath, resolvedPath: path.join(KitReferences.FACTORY_DIRECTORY, referencedPath) }));
    const linkedPaths = [...text.matchAll(KitReferences.LINK_TARGET)]
      .map((match) => match[1] ?? "")
      .filter((linkTarget) => !KitReferences.EXTERNAL_LINK.test(linkTarget))
      .map((referencedPath) => ({ markdownFile, referencedPath, resolvedPath: path.join(path.dirname(markdownFile), referencedPath) }));
    return [...factoryPaths, ...linkedPaths];
  }

  private static isProjectPath(referencedPath: string): boolean {
    return KitReferences.PROJECT_PATHS.some((projectPath) => projectPath.test(referencedPath));
  }
}

describe("Kit references", () => {
  it("resolve every Factory path a Kit, Provider doc, template or skill names", async () => {
    const markdownFiles = await KitReferences.markdownFiles();

    const unresolved = await KitReferences.unresolved(markdownFiles);

    assert.notEqual(markdownFiles.length, 0);
    assert.deepEqual(unresolved.map((reference) => KitReferences.describe(reference)), []);
  });
});
