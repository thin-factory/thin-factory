import { fileURLToPath, pathToFileURL } from "node:url";

export type GithubPreloadAnswers = Readonly<Record<string, unknown>>;

export class GithubApiPreload {
  private static readonly ANSWERS_VARIABLE = "THIN_FACTORY_TEST_GITHUB_ANSWERS";

  private static readonly API_URL = "https://api.github.com";

  private static readonly NOT_FOUND_STATUS = 404;

  static environmentOf(answers: GithubPreloadAnswers): NodeJS.ProcessEnv {
    const preloadUrl = pathToFileURL(fileURLToPath(import.meta.url)).href;
    return { NODE_OPTIONS: `--import=${preloadUrl}`, [GithubApiPreload.ANSWERS_VARIABLE]: JSON.stringify(answers) };
  }

  static installFromEnvironment(): void {
    const answersText = process.env[GithubApiPreload.ANSWERS_VARIABLE];
    if (answersText === undefined) return;
    const answers = JSON.parse(answersText) as GithubPreloadAnswers;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (!url.startsWith(GithubApiPreload.API_URL)) return realFetch(input, init);
      const answer = answers[url.slice(GithubApiPreload.API_URL.length)];
      if (answer === undefined) return Promise.resolve(Response.json({ message: "Not Found" }, { status: GithubApiPreload.NOT_FOUND_STATUS }));
      return Promise.resolve(Response.json(answer));
    };
  }
}

GithubApiPreload.installFromEnvironment();
