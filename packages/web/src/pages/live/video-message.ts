const headerBytes = 16;

export const readVideo = (message: Uint8Array<ArrayBuffer>) => {
  const header = new DataView(message.buffer, message.byteOffset, headerBytes);

  return {
    isWhole: (header.getUint8(1) & 1) === 1,
    frame: header.getUint32(2),
    band: header.getUint8(10),
    bands: header.getUint8(12),
    data: message.subarray(headerBytes),
  };
};

const hex = (byte: number | undefined) => (byte ?? 0).toString(16).padStart(2, "0");

export const codecIn = (data: Uint8Array) => {
  const start = data.findIndex(
    (byte, at) =>
      byte === 0 && data[at + 1] === 0 && data[at + 2] === 1 && ((data[at + 3] ?? 0) & 0x1f) === 7,
  );

  return `avc1.${hex(data[start + 4])}${hex(data[start + 5])}${hex(data[start + 6])}`;
};
