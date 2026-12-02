export interface RecordedLinearRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: { readonly query: string; readonly variables: Record<string, unknown> };
}

export class LinearApiStub {
  private static readonly OK_STATUS = 200;

  readonly requests: RecordedLinearRequest[] = [];

  private readonly responses: readonly { readonly status: number; readonly body: string }[];

  private constructor(responses: readonly { readonly status: number; readonly body: string }[]) {
    this.responses = responses;
  }

  static answering(...responseBodies: readonly object[]): LinearApiStub {
    return new LinearApiStub(responseBodies.map((responseBody) => ({ status: LinearApiStub.OK_STATUS, body: JSON.stringify(responseBody) })));
  }

  static answeringWithStatus(status: number): LinearApiStub {
    return new LinearApiStub([{ status, body: JSON.stringify({ errors: [{ message: "Authentication required" }] }) }]);
  }

  readonly fetch: typeof fetch = (input, init) => {
    const bodyText = typeof init?.body === "string" ? init.body : "{}";
    this.requests.push({
      url: input instanceof Request ? input.url : input.toString(),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: JSON.parse(bodyText) as RecordedLinearRequest["body"],
    });
    const response = this.responses[this.requests.length - 1];
    if (response === undefined) return Promise.reject(new Error(`Linear stub has no answer for request ${String(this.requests.length)}`));
    return Promise.resolve(new Response(response.body, { status: response.status }));
  };
}
