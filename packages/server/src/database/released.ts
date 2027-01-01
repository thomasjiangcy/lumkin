import { hashOf, type Migration } from "./migrator.ts";

export const pinned = (migrations: ReadonlyArray<Migration<unknown>>) =>
  migrations.map((migration) => [migration.name, hashOf(migration)] as const);
