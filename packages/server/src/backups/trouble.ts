import type { BackupTrouble } from "@lumkin/api/connections/backups.ts";
import type { Failure } from "./backups.ts";

export const troubleOf = (failure: Failure | null): typeof BackupTrouble.Type | null => {
  switch (failure?._tag) {
    case undefined:
      return null;
    case "BucketUnreachable":
      return "not-answering";
    case "BucketRefused":
      return failure.code === "NoSuchBucket"
        ? "bucket-gone"
        : failure.status === 401 || failure.status === 403
          ? "key-refused"
          : failure.status >= 500
            ? "not-answering"
            : "unfinished";
    case "DiskFull":
      return "no-room";
    case "ResticMissing":
      return failure.why === "no-room" ? "no-room" : "unfinished";
    case "NotCopied":
      return "unreadable";
    case "ResticFailed":
      return "unfinished";
  }
};
