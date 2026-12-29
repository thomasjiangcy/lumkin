const refusing = new Set([403, 429]);

export const isRefusal = (status: number, headers: Readonly<Record<string, string>>) =>
  refusing.has(status) ||
  headers["cf-mitigated"] === "challenge" ||
  headers["x-amzn-waf-action"] !== undefined;
