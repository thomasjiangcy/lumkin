import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { Schema } from "effect";

const SealingKeys = Schema.fromJsonString(
  Schema.NonEmptyArray(
    Schema.Struct({
      id: Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,16}$/)),
      key: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{43}=$/)),
    }),
  ),
);

type Kind = "address" | "challenge";

const nonceBytes = 12;
const tagBytes = 16;

const labelled = (kind: Kind, id: string) => Buffer.from(`${kind} ${id}`);

export const seal = (keys: string, kind: Kind, text: string) => {
  const [{ id, key }] = Schema.decodeSync(SealingKeys)(keys);
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), nonce);

  cipher.setAAD(labelled(kind, id));
  const sealed = Buffer.concat([nonce, cipher.update(text, "utf8"), cipher.final()]);

  return `${id}.${Buffer.concat([sealed, cipher.getAuthTag()]).toString("base64url")}`;
};

export const open = (keys: string, kind: Kind, envelope: string) => {
  const [id = "", contents = ""] = envelope.split(".");
  const found = Schema.decodeSync(SealingKeys)(keys).find((each) => each.id === id);
  const sealed = Buffer.from(contents, "base64url");

  if (found === undefined || sealed.length < nonceBytes + tagBytes) {
    return undefined;
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(found.key, "base64"),
    sealed.subarray(0, nonceBytes),
    { authTagLength: tagBytes },
  );

  decipher.setAAD(labelled(kind, id));
  decipher.setAuthTag(sealed.subarray(-tagBytes));
  try {
    return Buffer.concat([
      decipher.update(sealed.subarray(nonceBytes, -tagBytes)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }
};
