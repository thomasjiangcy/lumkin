import { Agent } from "@effect/platform-node/Undici";

export const overHttp1: RequestInit = Object.assign<RequestInit, object>(
  {},
  { dispatcher: new Agent({ allowH2: false }) },
);
