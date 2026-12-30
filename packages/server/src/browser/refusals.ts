const refusing = new Set([403, 429]);

type Headers = Readonly<Record<string, string>>;

export const isChallenge = (headers: Headers) =>
  headers["cf-mitigated"] === "challenge" || headers["x-amzn-waf-action"] !== undefined;

export const isRefusal = (status: number, headers: Headers) =>
  refusing.has(status) || isChallenge(headers);
