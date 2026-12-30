import { rm } from "node:fs/promises";
import { backup, DatabaseSync } from "node:sqlite";

const everyPage = 2 ** 31 - 1;
const longestWait = 5000;

export const copyDatabase = async (file: string, copy: string) => {
  await rm(copy, { force: true });
  using source = new DatabaseSync(file, { readOnly: true, timeout: longestWait });
  await backup(source, copy, { rate: everyPage });
};
