import { statfs } from "node:fs/promises";

const spare = 500 * 1000 ** 2;

export const hasRoomFor = async (directory: string, size: number) => {
  const { bavail, bsize } = await statfs(directory);

  return bavail * bsize >= size + spare;
};
