import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

interface KitReference {
  readonly markdownFile: string;
  readonly referencedPath: string;
  readonly resolvedPath: string;
}

interface TrackerConfigSchema {
  readonly properties?: { readonly provider?: { readonly const?: string } };
  readonly oneOf?: readonly TrackerConfigSchema[];
  readonly anyOf?: readonly TrackerConfigSchema[];
}

interface ProjectConfigSchema {
  readonly properties: { readonly tracker: TrackerConfigSchema };
}

class KitReferences {
  private static readonly THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("..", import.meta.url));

  private static readonly SCANNED_DIRECTORIES = ["kits", "providers", "templates", "skills"];

  private static readonly SCANNED_FILES = ["README.md"];

  private static readonly PROJECT_PATHS = [/^AGENTS\.md$/, /^\.thin-factory\//, /^\.github\//];

  private static readonly VENDORED_DIRECTORIES = ["kits/build/work-to-prs/"];

  private static readonly FENCED_BLOCK = /^```[\s\S]*?^```/gm;

  private static readonly CODE_SPAN = /`([^`\n]+)`/g;

  private static readonly LINK_TARGET = /\]\(([^)\s]+)\)/g;

  private static readonly PATH_LIKE = /^[\w./<>-]+(\.(md|ya?ml|json|graphql|ts)|\/)$/;

  private static readonly EXTERNAL_LINK = /^([a-z]+:|#)/;

  private static readonly TRACKER_PROVIDER_PLACEHOLDER = "<tracker.provider>";

  private static readonly PROJECT_CONFIG_SCHEMA_FILE = "schema/project-config.schema.json";

  static async markdownFiles(): Promise<string[]> {
    const scannedDirectories = KitReferences.SCANNED_DIRECTORIES.map((directory) => path.join(KitReferences.THIN_FACTORY_DIRECTORY, directory)).filter(
      (directory) => existsSync(directory),
    );
    const filesPerDirectory = await Promise.all(scannedDirectories.map((directory) => readdir(directory, { recursive: true })));
    const directoryFiles = scannedDirectories.flatMap((directory, index) =>
      (filesPerDirectory[index] ?? []).filter((file) => file.endsWith(".md")).map((file) => path.join(directory, file)),
    );
    const scannedFiles = KitReferences.SCANNED_FILES.map((file) => path.join(KitReferences.THIN_FACTORY_DIRECTORY, file)).filter((file) => existsSync(file));
    return [...directoryFiles, ...scannedFiles];
  }

  static async unresolved(markdownFiles: readonly string[]): Promise<KitReference[]> {
    const thinFactoryOwnedFiles = markdownFiles.filter((markdownFile) => !KitReferences.isVendored(markdownFile));
    const trackerProviders = await KitReferences.trackerProviders();
    const referencesPerFile = await Promise.all(thinFactoryOwnedFiles.map((markdownFile) => KitReferences.referencesIn(markdownFile, trackerProviders)));
    return referencesPerFile.flat().filter((reference) => !existsSync(reference.resolvedPath));
  }

  static describe(reference: KitReference): string {
    return `${KitReferences.relativePath(reference.markdownFile)}: ${reference.referencedPath}`;
  }

  static relativePath(markdownFile: string): string {
    return path.relative(KitReferences.THIN_FACTORY_DIRECTORY, markdownFile);
  }

  private static async referencesIn(markdownFile: string, trackerProviders: readonly string[]): Promise<KitReference[]> {
    const text = (await readFile(markdownFile, "utf8")).replace(KitReferences.FENCED_BLOCK, "");
    const thinFactoryPaths = [...text.matchAll(KitReferences.CODE_SPAN)]
      .map((match) => match[1] ?? "")
      .filter((codeSpan) => KitReferences.PATH_LIKE.test(codeSpan) && !KitReferences.isProjectPath(codeSpan))
      .flatMap((codeSpan) => KitReferences.expandedPaths(codeSpan, trackerProviders))
      .map((referencedPath) => ({ markdownFile, referencedPath, resolvedPath: path.join(KitReferences.THIN_FACTORY_DIRECTORY, referencedPath) }));
    const linkedPaths = [...text.matchAll(KitReferences.LINK_TARGET)]
      .map((match) => match[1] ?? "")
      .filter((linkTarget) => !KitReferences.EXTERNAL_LINK.test(linkTarget))
      .map((referencedPath) => ({ markdownFile, referencedPath, resolvedPath: path.join(path.dirname(markdownFile), referencedPath) }));
    return [...thinFactoryPaths, ...linkedPaths];
  }

  private static async trackerProviders(): Promise<string[]> {
    const schemaText = await readFile(path.join(KitReferences.THIN_FACTORY_DIRECTORY, KitReferences.PROJECT_CONFIG_SCHEMA_FILE), "utf8");
    const trackerSchema = (JSON.parse(schemaText) as ProjectConfigSchema).properties.tracker;
    const trackerVariants = [trackerSchema, ...(trackerSchema.oneOf ?? []), ...(trackerSchema.anyOf ?? [])];
    return trackerVariants.flatMap((trackerVariant) => trackerVariant.properties?.provider?.const ?? []);
  }

  private static expandedPaths(referencedPath: string, trackerProviders: readonly string[]): string[] {
    if (!referencedPath.includes(KitReferences.TRACKER_PROVIDER_PLACEHOLDER)) {
      return [referencedPath];
    }
    return trackerProviders.map((trackerProvider) => referencedPath.replaceAll(KitReferences.TRACKER_PROVIDER_PLACEHOLDER, trackerProvider));
  }

  static isVendored(markdownFile: string): boolean {
    return KitReferences.VENDORED_DIRECTORIES.some((vendoredDirectory) => KitReferences.relativePath(markdownFile).startsWith(vendoredDirectory));
  }

  private static isProjectPath(referencedPath: string): boolean {
    return KitReferences.PROJECT_PATHS.some((projectPath) => projectPath.test(referencedPath));
  }
}

class NameMatches {
  static async in(markdownFiles: readonly string[], namePattern: RegExp): Promise<string[]> {
    const namesPerFile = await Promise.all(markdownFiles.map((markdownFile) => NameMatches.inFile(markdownFile, namePattern)));
    return namesPerFile.flat();
  }

  private static async inFile(markdownFile: string, namePattern: RegExp): Promise<string[]> {
    const lines = (await readFile(markdownFile, "utf8")).split("\n");
    return lines.flatMap((line, index) =>
      [...line.matchAll(namePattern)].map((match) => `${KitReferences.relativePath(markdownFile)}:${String(index + 1)}: ${match[0]}`),
    );
  }
}

class HarnessNeutrality {
  private static readonly AGENT_READ_DIRECTORIES = ["kits", "providers", "skills"].map((directory) => `${directory}${path.sep}`);

  private static readonly HARNESS_SPECIFIC_NAME = /\b(?:claude|codex)\b/gi;

  static agentReadFiles(markdownFiles: readonly string[]): string[] {
    return markdownFiles.filter((markdownFile) =>
      HarnessNeutrality.AGENT_READ_DIRECTORIES.some((directory) => KitReferences.relativePath(markdownFile).startsWith(directory)),
    );
  }

  static async harnessSpecificNames(markdownFiles: readonly string[]): Promise<string[]> {
    return NameMatches.in(markdownFiles, HarnessNeutrality.HARNESS_SPECIFIC_NAME);
  }
}

class TrackerNeutrality {
  private static readonly KIT_DIRECTORY = `kits${path.sep}`;

  private static readonly THIN_FACTORY_OWNED_VENDORED_FILES = [path.join("kits", "build", "work-to-prs", "config.md")];

  private static readonly TRACKER_SPECIFIC_NAME = /\blinear\b|LINEAR_API_KEY|tracker\.(?:team|project)\b|\bKUD-\d+|providers\/tracker\/[a-z]/gi;

  static kitFiles(markdownFiles: readonly string[]): string[] {
    return markdownFiles.filter((markdownFile) => {
      const relativePath = KitReferences.relativePath(markdownFile);
      const isKit = relativePath.startsWith(TrackerNeutrality.KIT_DIRECTORY);
      const isThinFactoryOwned = !KitReferences.isVendored(markdownFile) || TrackerNeutrality.THIN_FACTORY_OWNED_VENDORED_FILES.includes(relativePath);
      return isKit && isThinFactoryOwned;
    });
  }

  static async trackerSpecificNames(markdownFiles: readonly string[]): Promise<string[]> {
    return NameMatches.in(markdownFiles, TrackerNeutrality.TRACKER_SPECIFIC_NAME);
  }
}

describe("Kit references", () => {
  it("resolve every Thin Factory path a Kit, Provider doc, template, skill or the README names", async () => {
    const markdownFiles = await KitReferences.markdownFiles();

    const unresolved = await KitReferences.unresolved(markdownFiles);

    assert.notEqual(markdownFiles.length, 0);
    assert.deepEqual(unresolved.map((reference) => KitReferences.describe(reference)), []);
  });

  it("expand <tracker.provider> to each tracker provider the config schema accepts and require each expansion to exist", async () => {
    const markdownFile = path.join(await mkdtemp(path.join(tmpdir(), "thin-factory-kit-references-")), "kit.md");
    await writeFile(markdownFile, "Read `providers/tracker/<tracker.provider>/mapping.md` and `providers/tracker/<tracker.provider>/missing.md`.\n");

    const unresolved = await KitReferences.unresolved([markdownFile]);

    assert.deepEqual(unresolved.map((reference) => reference.referencedPath), ["providers/tracker/linear/missing.md", "providers/tracker/github/missing.md"]);
  });
});

describe("Harness neutrality", () => {
  it("no Kit, Provider doc or skill names a Harness", async () => {
    const agentReadFiles = HarnessNeutrality.agentReadFiles(await KitReferences.markdownFiles());

    const harnessSpecificNames = await HarnessNeutrality.harnessSpecificNames(agentReadFiles);

    assert.notEqual(agentReadFiles.length, 0);
    assert.deepEqual(harnessSpecificNames, []);
  });
});

describe("Tracker neutrality", () => {
  it("no Kit names a Tracker, its settings, its identifiers or its docs folder", async () => {
    const kitFiles = TrackerNeutrality.kitFiles(await KitReferences.markdownFiles());

    const trackerSpecificNames = await TrackerNeutrality.trackerSpecificNames(kitFiles);

    assert.ok(kitFiles.some((kitFile) => KitReferences.relativePath(kitFile) === path.join("kits", "build", "work-to-prs", "config.md")));
    assert.deepEqual(trackerSpecificNames, []);
  });
});
