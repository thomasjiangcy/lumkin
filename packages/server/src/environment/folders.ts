import { join } from "node:path";

export const workspaceIn = (folder: string, group: string | null) =>
  group === null ? join(folder, "workspace") : join(folder, "groups", group);
