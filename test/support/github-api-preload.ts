import { appendFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

export type GithubPreloadAnswers = Readonly<Record<string, unknown>>;

export interface RecordedGithubPreloadRequest {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

export class GithubApiPreload {
  private static readonly ANSWERS_VARIABLE = "THIN_FACTORY_TEST_GITHUB_ANSWERS";

  private static readonly REQUEST_LOG_VARIABLE = "THIN_FACTORY_TEST_GITHUB_REQUEST_LOG";

  private static readonly API_URL = "https://api.github.com";

  private static readonly NOT_FOUND_STATUS = 404;

  private static readonly ANSWERED_BY_PATH_ALONE = "GET";

  private static readonly GRAPHQL_PATH = "/graphql";

  private static readonly GRAPHQL_KEY_PREFIX = "graphql";

  private static readonly OPERATION_NAME_PATTERN = /^\s*(?:query|mutation)\s+(\w+)/;

  private static readonly GRAPHQL_KEY_VARIABLE = "number";

  static environmentOf(answers: GithubPreloadAnswers): NodeJS.ProcessEnv {
    const preloadUrl = pathToFileURL(fileURLToPath(import.meta.url)).href;
    return { NODE_OPTIONS: `--import=${preloadUrl}`, [GithubApiPreload.ANSWERS_VARIABLE]: JSON.stringify(answers) };
  }

  static recordingTo(requestLogPath: string): NodeJS.ProcessEnv {
    return { [GithubApiPreload.REQUEST_LOG_VARIABLE]: requestLogPath };
  }

  static async recordedRequests(requestLogPath: string): Promise<readonly RecordedGithubPreloadRequest[]> {
    const logText = await readFile(requestLogPath, "utf8");
    return logText
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as RecordedGithubPreloadRequest);
  }

  static installFromEnvironment(): void {
    const answersText = process.env[GithubApiPreload.ANSWERS_VARIABLE];
    if (answersText === undefined) return;
    const answers = JSON.parse(answersText) as GithubPreloadAnswers;
    const requestLogPath = process.env[GithubApiPreload.REQUEST_LOG_VARIABLE];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (!url.startsWith(GithubApiPreload.API_URL)) return realFetch(input, init);
      const request = { method: init?.method ?? GithubApiPreload.ANSWERED_BY_PATH_ALONE, path: url.slice(GithubApiPreload.API_URL.length), body: GithubApiPreload.bodyOf(init) };
      if (requestLogPath !== undefined) appendFileSync(requestLogPath, `${JSON.stringify(request)}\n`);
      const answer = GithubApiPreload.answerOf(answers, request);
      if (answer === undefined) return Promise.resolve(Response.json({ message: "Not Found" }, { status: GithubApiPreload.NOT_FOUND_STATUS }));
      return Promise.resolve(Response.json(answer));
    };
  }

  private static answerOf(answers: GithubPreloadAnswers, request: RecordedGithubPreloadRequest): unknown {
    if (request.path !== GithubApiPreload.GRAPHQL_PATH) return answers[GithubApiPreload.answerKeyOf(request)];
    const { query, variables } = request.body as { readonly query?: string; readonly variables?: Readonly<Record<string, unknown>> };
    const operationKey = `${GithubApiPreload.GRAPHQL_KEY_PREFIX}:${GithubApiPreload.OPERATION_NAME_PATTERN.exec(query ?? "")?.[1] ?? ""}`;
    const keyVariable = variables?.[GithubApiPreload.GRAPHQL_KEY_VARIABLE];
    const keyedAnswer = typeof keyVariable === "number" ? answers[`${operationKey}:${String(keyVariable)}`] : undefined;
    return keyedAnswer ?? answers[operationKey];
  }

  private static answerKeyOf(request: RecordedGithubPreloadRequest): string {
    if (request.method === GithubApiPreload.ANSWERED_BY_PATH_ALONE) return request.path;
    return `${request.method} ${request.path}`;
  }

  private static bodyOf(init: RequestInit | undefined): unknown {
    if (typeof init?.body !== "string") return undefined;
    return JSON.parse(init.body);
  }
}

GithubApiPreload.installFromEnvironment();
