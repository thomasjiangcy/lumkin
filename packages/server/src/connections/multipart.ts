import { randomUUID } from "node:crypto";

import { Stream } from "effect";

export interface FilePart<E = never> {
  readonly field: string;
  readonly name: string;
  readonly mediaType: string;
  readonly contents: Stream.Stream<Uint8Array, E>;
}

const quoted = (words: string) =>
  words.replaceAll("\n", "%0A").replaceAll("\r", "%0D").replaceAll('"', "%22");

export const multipart = <E>(fields: Readonly<Record<string, string>>, file: FilePart<E>) => {
  const boundary = `lumkin-${randomUUID()}`;
  const encode = (text: string) => Stream.make(new TextEncoder().encode(text));
  const start = (name: string) => `--${boundary}\r\ncontent-disposition: form-data; name="${name}"`;
  const head = [
    ...Object.entries(fields).map(([name, value]) => `${start(name)}\r\n\r\n${value}\r\n`),
    `${start(file.field)}; filename="${quoted(file.name)}"\r\ncontent-type: ${file.mediaType}\r\n\r\n`,
  ].join("");

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: encode(head).pipe(
      Stream.concat(file.contents),
      Stream.concat(encode(`\r\n--${boundary}--\r\n`)),
    ),
  };
};
