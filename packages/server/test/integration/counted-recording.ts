import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MkvOutputFormat,
  Output,
} from "mediabunny";

const rate = 1000;

const samplesOf = (seconds: number) =>
  Int16Array.from({ length: seconds * rate }, (_, index) => Math.floor(index / rate) + 1);

const waveOf = (samples: Buffer, rate: number, channels: number) => {
  const head = Buffer.alloc(44);

  head.write("RIFF", 0);
  head.writeUInt32LE(36 + samples.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * 2, 28);
  head.writeUInt16LE(channels * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(samples.length, 40);

  return new Uint8Array(Buffer.concat([head, samples]));
};

export const counted = (seconds: number) => waveOf(Buffer.from(samplesOf(seconds).buffer), rate, 1);

export const quiet = (seconds: number, rate: number, channels: number) =>
  waveOf(Buffer.alloc(seconds * rate * channels * 2), rate, channels);

const reading = (bytes: Uint8Array) =>
  new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) });

export const filmOf = async (recording: Uint8Array | null) => {
  const target = new BufferTarget();
  const output = new Output({ format: new MkvOutputFormat(), target });
  const picture = new EncodedVideoPacketSource("vp8");
  const sound = new EncodedAudioPacketSource("pcm-s16");

  output.addVideoTrack(picture);
  if (recording !== null) {
    output.addAudioTrack(sound);
  }
  await output.start();
  await picture.add(new EncodedPacket(new Uint8Array(100), "key", 0, 1), {
    decoderConfig: { codec: "vp8", codedWidth: 16, codedHeight: 16 },
  });

  if (recording !== null) {
    const track = await reading(recording).getPrimaryAudioTrack();
    const decoderConfig = await track?.getDecoderConfig();

    if (!track || !decoderConfig) {
      throw new Error("The recording has no sound");
    }
    for await (const packet of new EncodedPacketSink(track).packets()) {
      await sound.add(packet, { decoderConfig });
    }
  }
  await output.finalize();

  return new Uint8Array(target.buffer ?? new ArrayBuffer());
};

export const countedIn = async (bytes: Uint8Array) => {
  const input = reading(bytes);

  if (!(await input.canRead())) {
    return null;
  }
  const tracks = await input.getTracks();
  const [track] = await input.getAudioTracks();

  if (track === undefined || tracks.length !== 1) {
    throw new Error("Only the sound should be sent");
  }
  const words: Array<{ word: string; start: number; end: number }> = [];

  for await (const packet of new EncodedPacketSink(track).packets()) {
    const samples = new Int16Array(packet.data.slice().buffer);

    for (const [index, sample] of samples.entries()) {
      const at = packet.timestamp + index / rate;
      const word = ` w${sample}`;
      const last = words.at(-1);

      if (last?.word === word) {
        last.end = at;
      } else {
        words.push({ word, start: at, end: at });
      }
    }
  }
  const heard = words.map((each) =>
    each.end - each.start < 0.9 ? { ...each, word: " um" } : each,
  );

  return { text: heard.map(({ word }) => word).join(""), segments: [{ words: heard }] };
};
