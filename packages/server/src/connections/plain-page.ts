import { HttpServerResponse } from "effect/http";

export const plainPage = (text: string, status = 200) =>
  HttpServerResponse.text(text, { status, contentType: "text/plain; charset=utf-8" });
