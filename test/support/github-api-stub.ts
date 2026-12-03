export interface RecordedGithubRequest {
  readonly url: string;
  readonly headers: Headers;
}

export type GithubAnswers = Readonly<Record<string, unknown>>;

export class GithubApiStub {
  static readonly API_URL = "https://api.github.com";

  private static readonly NOT_FOUND_STATUS = 404;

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
    this.requests.push({ url, headers: new Headers(init?.headers) });
    if (this.failingStatus !== undefined) return Promise.resolve(Response.json({ message: "Bad credentials" }, { status: this.failingStatus }));
    const answer = this.answers[url.slice(GithubApiStub.API_URL.length)];
    if (answer === undefined) return Promise.resolve(Response.json({ message: "Not Found" }, { status: GithubApiStub.NOT_FOUND_STATUS }));
    return Promise.resolve(Response.json(answer));
  };
}
