import * as sea from "node:sea";

export const licenses = () =>
  sea.isSea()
    ? sea.getAsset("licenses.txt", "utf8").trimEnd()
    : "Only the packaged program carries these. pnpm licenses list shows them here.";
