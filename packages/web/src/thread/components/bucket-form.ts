import type { Html } from "@effect/ui/html";
import { Redacted, Schema } from "effect";

import { BucketUnusable } from "@lumkin/api/connections/file-store.ts";
import { KeyFields } from "./ask.ts";
import { words } from "#words.ts";

export const BucketFailure = Schema.Literals([...BucketUnusable.fields.why.literals, "failed"]);

export const BucketForm = Schema.Struct({
  address: Schema.String,
  name: Schema.String,
  region: Schema.String,
  keyId: Schema.String,
  key: Schema.String,
});

export const BucketField = Schema.Literals(["address", "name", "region", "keyId", "key"]);

export const emptyForm: typeof BucketForm.Type = {
  address: "",
  name: "",
  region: "",
  keyId: "",
  key: "",
};

export const accessFrom = (form: typeof BucketForm.Type, evenIfBroad: boolean) => ({
  address: form.address.trim(),
  name: form.name.trim(),
  region: form.region.trim(),
  keyId: form.keyId.trim(),
  key: Redacted.make(form.key.trim()),
  evenIfBroad,
});

const fields: ReadonlyArray<{
  readonly field: typeof BucketField.Type;
  readonly name: string;
  readonly shown: boolean;
}> = [
  { field: "address", name: words.filesCardAddress, shown: true },
  { field: "name", name: words.filesCardBucket, shown: true },
  { field: "region", name: words.filesCardRegion, shown: true },
  { field: "keyId", name: words.filesCardKeyId, shown: true },
  { field: "key", name: words.filesCardKey, shown: false },
];

export const isIncomplete = (form: typeof BucketForm.Type) =>
  fields.some(({ field }) => field !== "region" && form[field].trim() === "");

export const bucketFailureWords: Readonly<
  Record<Exclude<typeof BucketFailure.Type, "has-files" | "has-backup">, string>
> = {
  address: words.filesCardWrongAddress,
  bucket: words.filesCardNoBucket,
  region: words.filesCardWrongRegion,
  key: words.filesCardKeyRefused,
  other: words.filesCardWrongAnswer,
  public: words.filesCardPublic,
  "broad-key": words.filesCardBroadKey,
  failed: words.cardsFailed,
};

export const connectWords = (checking: boolean, failure: typeof BucketFailure.Type | null) =>
  checking
    ? words.buttonsChecking
    : failure === "broad-key"
      ? words.filesCardUseAnyway
      : words.buttonsConnect;

export const BucketFields = <M>(
  h: Html.H<M>,
  options: {
    readonly form: typeof BucketForm.Type;
    readonly update: (field: typeof BucketField.Type, text: string) => M;
    readonly disabled: boolean;
    readonly flag: string | null;
  },
) =>
  KeyFields(h, {
    fields: fields.map(({ field, name, shown }) => ({
      name,
      shown,
      value: options.form[field],
      update: (text) => options.update(field, text),
    })),
    disabled: options.disabled,
    flag: options.flag,
  });
