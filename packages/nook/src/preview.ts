import type { FromNook, ToNook } from "./messages.ts";
import { travel } from "./travel.ts";

type Answered =
  | { readonly value: unknown; readonly changed: boolean }
  | { readonly refused: string; readonly field?: string };

declare global {
  var answerNook: (name: string, input: unknown) => Promise<Answered>;
  var nookBroke: (message: string) => Promise<void>;
}

const [frame] = document.getElementsByTagName("iframe");

const tell = (message: ToNook) => frame?.contentWindow?.postMessage(message, "*");
const { go, hold, release } = travel();
const showRoute = () => tell({ type: "route", path: location.pathname + location.search });

const answer = async (message: FromNook) => {
  switch (message.type) {
    case "ready":
      return showRoute();
    case "go":
      if (new URL(message.path, location.href).origin === location.origin) {
        go(message.path);
        showRoute();
      }
      return;
    case "hold":
      return hold();
    case "release":
      return release();
    case "broke":
      return nookBroke(message.message);
    case "call": {
      const { id, name, input } = message;
      const answered = await answerNook(name, input);

      if ("refused" in answered) {
        return tell({ type: "refused", id, message: answered.refused, field: answered.field });
      }
      tell({ type: "returned", id, value: answered.value });
      if (answered.changed) {
        tell({ type: "changed" });
      }
    }
  }
};

addEventListener("popstate", showRoute);
addEventListener("message", ({ source, data }: MessageEvent<FromNook>) => {
  if (source === frame?.contentWindow) {
    void answer(data);
  }
});
