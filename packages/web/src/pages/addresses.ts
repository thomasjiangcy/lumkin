import { Schema } from "effect";

import { Id } from "@lumkin/api/ids.ts";

const idIn = (address: RegExp) => (path: string) => {
  const id = address.exec(path)?.[1];

  return Schema.is(Id)(id) ? id : null;
};

export const askAt = idIn(/^\/asks\/(.+)$/);
export const nookAt = idIn(/^\/nooks\/([^/?]+)/);
export const pieceAt = idIn(/^\/build\/([^/?]+)/);

export const liveAt = (path: string) =>
  path === "/live/main" ? "main" : idIn(/^\/live\/(.+)$/)(path);

export const canReturnTo = (path: string) =>
  path === "/nooks" ||
  path === "/build" ||
  pieceAt(path) !== null ||
  askAt(path) !== null ||
  nookAt(path) !== null ||
  liveAt(path) !== null ||
  /^\/download\/[0-9a-f]{64}(\?|$)/.test(path);
