import { freemem, totalmem } from "node:os";

const canTell = process.platform === "linux";

export const hasMemoryFor = (bytes: number) => !canTell || freemem() >= bytes;

export const memoryLeft = () => (canTell ? { free: freemem(), total: totalmem() } : null);
