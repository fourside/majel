export type Failure =
  | "timeout"
  | "network"
  | "rate_limited"
  | "server"
  | "auth"
  | "bad_request"
  | "bad_response"
  | "refused";

export class ProviderError extends Error {
  readonly failure: Failure;

  constructor(failure: Failure, message: string) {
    super(message);
    this.failure = failure;
  }
}

export function failureOf(status: number): Failure {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server";
  return "bad_request";
}
