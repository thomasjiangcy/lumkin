import type { FromNook, ToNook } from "./messages.ts";
import { words } from "./words.ts";

const longestWait = 15_000;

type Waiting = {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
};

const waiting = new Map<number, Waiting>();
const onChange = new Set<() => void>();
const onRoute = new Set<(path: string) => void>();
const scrolledTo = new Map<string, number>();

let calls = 0;
let route: string | undefined;
let goingBack = true;

const tell = (message: FromNook) => parent.postMessage(message, "*");

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const broke = (error: unknown) => tell({ type: "broke", message: messageOf(error) });

export const currentRoute = () => route ?? "/";

export const followChanges = (run: () => void) => {
  onChange.add(run);

  return () => {
    onChange.delete(run);
  };
};

export const followRoute = (run: (path: string) => void) => {
  onRoute.add(run);

  return () => {
    onRoute.delete(run);
  };
};

export const go = (path: string) => {
  if (path === route) {
    return;
  }
  goingBack = false;
  tell({ type: "go", path });
};

export const call = (name: string, input: unknown = {}) =>
  new Promise<unknown>((resolve, reject) => {
    const id = calls++;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error(words().noAnswer));
    }, longestWait);
    const settling =
      <A>(settle: (value: A) => void) =>
      (value: A) => {
        clearTimeout(timer);
        waiting.delete(id);
        settle(value);
      };

    waiting.set(id, { resolve: settling(resolve), reject: settling(reject) });
    tell({ type: "call", id, name, input });
  });

const moveTo = (path: string) => {
  if (path === route) {
    return;
  }
  if (route !== undefined) {
    scrolledTo.set(route, scrollY);
  }
  const top = goingBack ? (scrolledTo.get(path) ?? 0) : 0;

  route = path;
  goingBack = true;
  onRoute.forEach((run) => run(path));
  requestAnimationFrame(() => scrollTo(0, top));
};

const receive = (message: ToNook) => {
  switch (message.type) {
    case "route":
      return moveTo(message.path);
    case "returned":
      return waiting.get(message.id)?.resolve(message.value);
    case "refused":
      return waiting.get(message.id)?.reject(new Error(message.message));
    case "changed":
      return onChange.forEach((run) => run());
  }
};

export const connect = () => {
  addEventListener("message", ({ source, data }: MessageEvent<ToNook>) => {
    if (source === parent) {
      receive(data);
    }
  });
  addEventListener("error", ({ error, message }) => broke(error ?? message));
  addEventListener("unhandledrejection", ({ reason }) => broke(reason));
  tell({ type: "ready" });
};
