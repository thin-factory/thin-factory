export interface RecordedGraphqlRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: { readonly query: string; readonly variables: Record<string, unknown> };
}

export class GraphqlApiStub {
  private static readonly OK_STATUS = 200;

  readonly requests: RecordedGraphqlRequest[] = [];

  private readonly responses: readonly { readonly status: number; readonly body: string }[];

  private constructor(responses: readonly { readonly status: number; readonly body: string }[]) {
    this.responses = responses;
  }

  static answering(...responseBodies: readonly object[]): GraphqlApiStub {
    return new GraphqlApiStub(responseBodies.map((responseBody) => ({ status: GraphqlApiStub.OK_STATUS, body: JSON.stringify(responseBody) })));
  }

  static answeringWithStatus(status: number): GraphqlApiStub {
    return new GraphqlApiStub([{ status, body: JSON.stringify({ errors: [{ message: "Authentication required" }] }) }]);
  }

  readonly fetch: typeof fetch = (input, init) => {
    const bodyText = typeof init?.body === "string" ? init.body : "{}";
    this.requests.push({
      url: input instanceof Request ? input.url : input.toString(),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: JSON.parse(bodyText) as RecordedGraphqlRequest["body"],
    });
    const response = this.responses[this.requests.length - 1];
    if (response === undefined) return Promise.reject(new Error(`GraphQL stub has no answer for request ${String(this.requests.length)}`));
    return Promise.resolve(new Response(response.body, { status: response.status }));
  };
}
