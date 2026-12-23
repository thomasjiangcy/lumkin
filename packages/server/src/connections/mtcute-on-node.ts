import { createCipheriv, createHash, createHmac, pbkdf2Sync, randomFillSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { arch, type } from "node:os";
import * as sea from "node:sea";
import { deflateSync, gunzipSync, inflateSync } from "node:zlib";

import { connectTcp } from "@fuman/node";
import { type ICorePlatform, IntermediatePacketCodec, type TelegramTransport } from "@mtcute/core";
import { BaseCryptoProvider, type ICryptoProvider } from "@mtcute/core/utils.js";
import { ige256Decrypt, ige256Encrypt, initSync } from "@mtcute/wasm";

const wasm = () =>
  sea.isSea()
    ? Promise.resolve(new Uint8Array(sea.getRawAsset("mtcute.wasm")))
    : readFile(createRequire(import.meta.url).resolve("@mtcute/wasm/mtcute.wasm"));

const deflatedWithin = (data: Uint8Array, maxOutputLength: number) => {
  try {
    return deflateSync(data, { maxOutputLength });
  } catch {
    return null;
  }
};

export class NodeCrypto extends BaseCryptoProvider implements ICryptoProvider {
  async initialize() {
    initSync(await wasm());
  }

  randomFill(buffer: Uint8Array) {
    randomFillSync(buffer);
  }

  sha1(data: Uint8Array) {
    return createHash("sha1").update(data).digest();
  }

  sha256(data: Uint8Array) {
    return createHash("sha256").update(data).digest();
  }

  hmacSha256(data: Uint8Array, key: Uint8Array) {
    return createHmac("sha256", key).update(data).digest();
  }

  pbkdf2(password: Uint8Array, salt: Uint8Array, rounds: number, length = 64, digest = "sha512") {
    return pbkdf2Sync(password, salt, rounds, length, digest);
  }

  createAesCtr(key: Uint8Array, iv: Uint8Array) {
    const cipher = createCipheriv(`aes-${key.length * 8}-ctr`, key, iv);

    return { process: (data: Uint8Array) => cipher.update(data) };
  }

  createAesIge(key: Uint8Array, iv: Uint8Array) {
    return {
      encrypt: (data: Uint8Array) => ige256Encrypt(data, key, iv),
      decrypt: (data: Uint8Array) => ige256Decrypt(data, key, iv),
    };
  }

  gzip(data: Uint8Array, maxSize: number) {
    return deflatedWithin(data, maxSize);
  }

  gunzip(data: Uint8Array) {
    return gunzipSync(data);
  }

  inflate(data: Uint8Array, maxSize: number) {
    return inflateSync(data, { maxOutputLength: maxSize });
  }
}

export const tcp: TelegramTransport = {
  connect: async ({ ipAddress, port }, signal) => {
    const connection = await connectTcp({ address: ipAddress, port }, signal);

    connection.setNoDelay(true);
    connection.setKeepAlive(true);

    return connection;
  },
  packetCodec: () => new IntermediatePacketCodec(),
};

const nothing = () => undefined;

export const quietly: ICorePlatform = {
  beforeExit: () => nothing,
  log: nothing,
  getDefaultLogLevel: () => 0,
  getDeviceModel: () => `Lumkin (${type()} ${arch()})`,
};
