export interface RecordedGithubRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: unknown;
}

export type GithubAnswers = Readonly<Record<string, unknown>>;

export class GithubApiStub {
  static readonly API_URL = "https://api.github.com";

  private static readonly NOT_FOUND_STATUS = 404;

  private static readonly ANSWERED_BY_PATH_ALONE = "GET";

  readonly requests: RecordedGithubRequest[] = [];

  private readonly answers: GithubAnswers;

  private readonly failingStatus: number | undefined;

  private constructor(answers: GithubAnswers, failingStatus: number | undefined) {
    this.answers = answers;
    this.failingStatus = failingStatus;
  }

  static answering(answers: GithubAnswers): GithubApiStub {
    return new GithubApiStub(answers, undefined);
  }

  static answeringWithStatus(status: number): GithubApiStub {
    return new GithubApiStub({}, status);
  }

  readonly fetch: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const method = init?.method ?? GithubApiStub.ANSWERED_BY_PATH_ALONE;
    this.requests.push({ method, url, headers: new Headers(init?.headers), body: GithubApiStub.bodyOf(init) });
    if (this.failingStatus !== undefined) return Promise.resolve(Response.json({ message: "Bad credentials" }, { status: this.failingStatus }));
    const answer = this.answers[GithubApiStub.answerKeyOf(method, url.slice(GithubApiStub.API_URL.length))];
    if (answer === undefined) return Promise.resolve(Response.json({ message: "Not Found" }, { status: GithubApiStub.NOT_FOUND_STATUS }));
    return Promise.resolve(Response.json(answer));
  };

  private static answerKeyOf(method: string, requestPath: string): string {
    if (method === GithubApiStub.ANSWERED_BY_PATH_ALONE) return requestPath;
    return `${method} ${requestPath}`;
  }

  private static bodyOf(init: RequestInit | undefined): unknown {
    if (typeof init?.body !== "string") return undefined;
    return JSON.parse(init.body);
  }
}
