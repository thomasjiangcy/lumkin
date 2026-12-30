import { createCipheriv, createDecipheriv, createHash, hkdfSync } from "node:crypto";

import { Curve, proto } from "baileys";

type Bytes = Uint8Array;

const nothing = Buffer.alloc(0);
const protocol = Buffer.from("Noise_XX_25519_AESGCM_SHA256\0\0\0\0");
const tagLength = 16;

const nonce = (counter: number) => {
  const bytes = Buffer.alloc(12);

  bytes.writeUInt32BE(counter, 8);
  return bytes;
};

const cipherWith = (key: Bytes) => {
  let used = 0;

  return {
    seal: (data: Bytes, about: Bytes = nothing) => {
      const cipher = createCipheriv("aes-256-gcm", key, nonce(used++)).setAAD(about);

      return Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
    },
    open: (data: Bytes, about: Bytes = nothing) => {
      const end = data.length - tagLength;
      const decipher = createDecipheriv("aes-256-gcm", key, nonce(used++)).setAAD(about);

      decipher.setAuthTag(data.subarray(end));
      return Buffer.concat([decipher.update(data.subarray(0, end)), decipher.final()]);
    },
  };
};

const derive = (chain: Bytes, secret: Bytes) => {
  const keys = Buffer.from(hkdfSync("sha256", secret, chain, nothing, 64));

  return [keys.subarray(0, 32), keys.subarray(32)] as const;
};

const framed = (data: Bytes) => {
  const length = Buffer.alloc(3);

  length.writeUIntBE(data.length, 0, 3);
  return Buffer.concat([length, data]);
};

const framesIn = () => {
  let waiting = Buffer.alloc(0);

  return (data: Bytes) => {
    const frames: Array<Buffer> = [];

    waiting = Buffer.concat([waiting, data]);
    while (waiting.length >= 3 && waiting.length >= 3 + waiting.readUIntBE(0, 3)) {
      const end = 3 + waiting.readUIntBE(0, 3);

      frames.push(waiting.subarray(3, end));
      waiting = waiting.subarray(end);
    }
    return frames;
  };
};

export const makeIdentity = () => {
  const { NoiseCertificate } = proto.CertChain;
  const root = Curve.generateKeyPair();
  const middle = Curve.generateKeyPair();
  const own = Curve.generateKeyPair();
  const signed = (details: proto.CertChain.NoiseCertificate.IDetails, by: Bytes) => {
    const encoded = NoiseCertificate.Details.encode(details).finish();

    return { details: encoded, signature: Curve.sign(by, encoded) };
  };
  const certificates = proto.CertChain.encode({
    intermediate: signed({ serial: 1, issuerSerial: 0, key: middle.public }, root.private),
    leaf: signed({ serial: 2, issuerSerial: 1, key: own.public }, middle.private),
  }).finish();

  return { root: root.public, own, certificates };
};

export const answerHandshake = (
  { own, certificates }: ReturnType<typeof makeIdentity>,
  send: (data: Bytes) => void,
  opened: (login: proto.ClientPayload, send: (data: Bytes) => void) => (data: Bytes) => void,
) => {
  const split = framesIn();
  const ephemeral = Curve.generateKeyPair();
  let hash: Bytes = protocol;
  let chain: Bytes = protocol;
  let cipher = cipherWith(protocol);
  let greeted = false;
  let receive: ((data: Bytes) => void) | undefined;

  const note = (data: Bytes) => {
    hash = createHash("sha256").update(hash).update(data).digest();
  };
  const mix = (ours: Bytes, theirs: Bytes) => {
    const [next, key] = derive(chain, Curve.sharedKey(ours, theirs));

    chain = next;
    cipher = cipherWith(key);
  };
  const seal = (data: Bytes) => {
    const sealed = cipher.seal(data, hash);

    note(sealed);
    return sealed;
  };
  const open = (data: Bytes) => {
    const plain = cipher.open(data, hash);

    note(data);
    return plain;
  };

  const handle = (frame: Buffer) => {
    if (receive !== undefined) {
      receive(frame);
      return;
    }
    const { clientHello, clientFinish } = proto.HandshakeMessage.decode(frame);
    const theirs = clientHello?.ephemeral;

    if (theirs) {
      note(theirs);
      note(ephemeral.public);
      mix(ephemeral.private, theirs);
      const key = seal(own.public);

      mix(own.private, theirs);
      const serverHello = { ephemeral: ephemeral.public, static: key, payload: seal(certificates) };

      send(framed(proto.HandshakeMessage.encode({ serverHello }).finish()));
      return;
    }
    mix(ephemeral.private, open(clientFinish?.static ?? nothing));
    const login = proto.ClientPayload.decode(open(clientFinish?.payload ?? nothing));
    const [fromClient, toClient] = derive(chain, nothing);
    const [incoming, outgoing] = [cipherWith(fromClient), cipherWith(toClient)];
    const handled = opened(login, (data) => send(framed(outgoing.seal(data))));

    receive = (data) => handled(incoming.open(data));
  };

  return (data: Bytes) => {
    if (!greeted) {
      greeted = true;
      note(data.subarray(0, 4));
      split(data.subarray(4)).forEach(handle);
      return;
    }
    split(data).forEach(handle);
  };
};
