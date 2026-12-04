import { fileURLToPath, pathToFileURL } from "node:url";

export type LinearAnswers = Readonly<Record<string, object>>;

export class LinearApiPreload {
  private static readonly ANSWERS_VARIABLE = "THIN_FACTORY_TEST_LINEAR_ANSWERS";

  private static readonly LINEAR_ENDPOINT = "https://api.linear.app/graphql";

  private static readonly OPERATION_NAME_PATTERN = /^\s*(?:query|mutation)\s+(\w+)/;

  private static readonly ANSWERS_GIVEN = new Map<readonly unknown[], number>();

  static environmentOf(answers: LinearAnswers): NodeJS.ProcessEnv {
    const preloadUrl = pathToFileURL(fileURLToPath(import.meta.url)).href;
    return { NODE_OPTIONS: `--import=${preloadUrl}`, [LinearApiPreload.ANSWERS_VARIABLE]: JSON.stringify(answers) };
  }

  static installFromEnvironment(): void {
    const answersText = process.env[LinearApiPreload.ANSWERS_VARIABLE];
    if (answersText === undefined) return;
    const answers = JSON.parse(answersText) as LinearAnswers;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url !== LinearApiPreload.LINEAR_ENDPOINT) return realFetch(input, init);
      return Promise.resolve(LinearApiPreload.answerOf(answers, init));
    };
  }

  private static answerOf(answers: LinearAnswers, init: RequestInit | undefined): Response {
    const bodyText = typeof init?.body === "string" ? init.body : "{}";
    const { query, variables } = JSON.parse(bodyText) as { readonly query?: string; readonly variables?: { readonly status?: unknown } };
    const operationName = LinearApiPreload.OPERATION_NAME_PATTERN.exec(query ?? "")?.[1] ?? "";
    const statusAnswer = typeof variables?.status === "string" ? answers[`${operationName}:${variables.status}`] : undefined;
    const answer = statusAnswer ?? answers[operationName];
    if (answer === undefined) return Response.json({ errors: [{ message: `the Linear stub has no answer for ${operationName}` }] });
    if (!Array.isArray(answer)) return Response.json(answer);
    return Response.json(LinearApiPreload.nextOf(answer));
  }

  private static nextOf(successiveAnswers: readonly unknown[]): unknown {
    const answersGiven = LinearApiPreload.ANSWERS_GIVEN.get(successiveAnswers) ?? 0;
    LinearApiPreload.ANSWERS_GIVEN.set(successiveAnswers, answersGiven + 1);
    return successiveAnswers[Math.min(answersGiven, successiveAnswers.length - 1)];
  }
}

LinearApiPreload.installFromEnvironment();
