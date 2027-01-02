const handshake = 22;
const clientHello = 1;
const nameExtension = 0;
const hostName = 0;

export const serverNameIn = (opening: Buffer): string | undefined => {
  try {
    if (opening.readUInt8(0) !== handshake || opening.readUInt8(5) !== clientHello) {
      return undefined;
    }
    let at = 43;

    at += 1 + opening.readUInt8(at);
    at += 2 + opening.readUInt16BE(at);
    at += 1 + opening.readUInt8(at);
    const end = at + 2 + opening.readUInt16BE(at);

    at += 2;
    while (at < end) {
      const kind = opening.readUInt16BE(at);
      const length = opening.readUInt16BE(at + 2);

      at += 4;
      if (kind === nameExtension && opening.readUInt8(at + 2) === hostName) {
        const start = at + 5;

        return opening
          .toString("latin1", start, start + opening.readUInt16BE(at + 3))
          .toLowerCase();
      }
      at += length;
    }
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
  }

  return undefined;
};
