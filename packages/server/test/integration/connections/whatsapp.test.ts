import type { AnyMediaMessageContent } from "baileys";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Queue,
  type Scope,
  Stream,
} from "effect";

import { Control } from "#control/control.ts";
import { accountOwner, linkAccount } from "#control/linked.ts";
import { operatorId } from "#control/members.ts";
import {
  type Account,
  type Linking,
  LinkingFailed,
  WhatsApp,
  WhatsAppRefused,
  WhatsAppUnavailable,
} from "#whatsapp/whatsapp.ts";
import type { Message } from "#external/channel.ts";
import { FileError } from "#files/store.ts";
import { whatsAppFiles } from "#whatsapp/files.ts";
import { readMessage } from "#whatsapp/message.ts";
import { sendingThrough } from "#whatsapp/sending.ts";
import { eventually } from "../home.ts";
import { type Phone, startWhatsApp } from "./whatsapp-server.ts";

type Server = Effect.Success<typeof startWhatsApp>;

const until = (done: () => boolean) =>
  eventually(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));

const lumkinIn = (folder: string, { server }: Server) =>
  WhatsApp.layerAt(server).pipe(
    Layer.provideMerge(Control.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder }))),
  );

const phoneIn = (server: Server, ...about: Parameters<Server["phone"]>) =>
  Effect.promise(() => server.phone(...about));

const linkTo = Effect.fnUntraced(function* (server: Server, phone: Phone) {
  const { link } = yield* WhatsApp;
  const steps = yield* link.pipe(
    Stream.tap((step: Linking) =>
      Effect.sync(() => {
        if ("qr" in step) {
          server.scans(phone, step.qr);
        }
      }),
    ),
    Stream.runCollect,
  );
  const last = steps.at(-1);

  return last !== undefined && "linked" in last
    ? last.linked
    : yield* Effect.die("It wasn't linked");
});

const listening = Effect.fnUntraced(function* (account: Account) {
  const { listen } = yield* WhatsApp;
  const heard = yield* Queue.unbounded<string>();

  yield* Effect.forkScoped(
    listen(account, (happened) =>
      Effect.forEach(
        happened["messages.upsert"]?.messages ?? [],
        ({ message }) => Queue.offer(heard, message?.conversation ?? ""),
        { discard: true },
      ),
    ),
  );
  return heard;
});

const withServer = <A, E>(
  test: (server: Server, folder: string) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* test(yield* startWhatsApp, yield* fs.makeTempDirectoryScoped());
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer));

it.live("links a phone, talks both ways, and is still linked after a restart", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const phone = yield* phoneIn(server, "Lumkin", "15550000001", "9001");
      const ana = yield* phoneIn(server, "Ana", "15550000002", "9002");

      yield* Effect.gen(function* () {
        const whatsapp = yield* WhatsApp;
        expect(yield* whatsapp.account).toEqual(Option.none());

        const linked = yield* linkTo(server, phone);
        expect(linked.number).toBe("+15550000001");
        expect(yield* whatsapp.account).toEqual(Option.some(linked));

        const heard = yield* listening(linked);
        yield* until(() => server.logins() === 1);
        const id = yield* Effect.promise(() => server.says(ana, "Hello"));
        expect(yield* Queue.take(heard)).toBe("Hello");
        yield* until(() => server.received.includes(id));

        yield* whatsapp.send(ana.lid, { text: "Hi Ana" });
        yield* until(() => server.sent.length === 1);
        expect(server.sent).toMatchObject([{ to: ana.lid, text: "Hi Ana" }]);

        yield* whatsapp.showTyping(ana.lid);
        yield* until(() => server.typing.includes(ana.lid));
      }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server)));

      yield* Effect.promise(() => server.says(ana, "While you were away"));
      yield* Effect.gen(function* () {
        const whatsapp = yield* WhatsApp;
        const account = Option.getOrThrow(yield* whatsapp.account);
        expect(account.number).toBe("+15550000001");

        const heard = yield* listening(account);
        expect(yield* Queue.take(heard)).toBe("While you were away");

        server.asksAgain(ana, server.sent[0]?.id ?? "");
        yield* until(() => server.sent.length === 2);
        expect(server.sent[1]).toEqual(server.sent[0]);

        server.drops();
        yield* until(() => server.logins() === 3);
        yield* Effect.promise(() => server.says(ana, "Still there?"));
        expect(yield* Queue.take(heard)).toBe("Still there?");
      }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server)));
    }),
  ),
);

it.live("says why an account stopped working, and stops trying", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const { account, changes } = yield* WhatsApp;
      const linked = yield* linkTo(server, yield* phoneIn(server, "Lumkin", "15550000001", "9001"));

      for (const [code, stopped] of [
        ["401", "unlinked"],
        ["403", "locked"],
        ["405", "outdated"],
        ["406", "banned"],
      ] as const) {
        server.refuses(code);
        const before = server.logins();

        yield* Effect.scoped(
          Effect.andThen(
            listening(linked),
            changes.pipe(
              Stream.filter(Option.exists((account) => account.stopped === stopped)),
              Stream.runHead,
            ),
          ),
        );
        expect(yield* account).toEqual(Option.some({ ...linked, stopped }));
        expect(server.logins()).toBe(before + 1);
      }
    }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server))),
  ),
);

it.live("keeps people paired when the same number is linked again, and not with another", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const whatsapp = yield* WhatsApp;
      const owner = yield* operatorId;
      const fs = yield* FileSystem.FileSystem;
      const phone = yield* phoneIn(server, "Lumkin", "15550000001", "9001");
      const other = yield* phoneIn(server, "Lumkin", "15550000003", "9003");

      yield* linkTo(server, phone);
      yield* linkAccount("whatsapp", "9002@lid", owner);
      const again = yield* linkTo(server, phone);
      expect(yield* accountOwner("whatsapp", "9002@lid")).toEqual(Option.some(owner));
      expect(yield* fs.readDirectory(`${folder}/whatsapp`)).toEqual([again.id]);

      yield* listening(again);
      yield* until(() => server.logins() === 1);
      const moved = yield* linkTo(server, other);
      expect(moved.number).toBe("+15550000003");
      expect(server.left).toHaveLength(1);
      expect(yield* accountOwner("whatsapp", "9002@lid")).toEqual(Option.none());

      yield* linkAccount("whatsapp", "9002@lid", owner);
      yield* whatsapp.forget;
      expect(yield* whatsapp.account).toEqual(Option.none());
      expect(yield* accountOwner("whatsapp", "9002@lid")).toEqual(Option.none());
      expect(yield* fs.readDirectory(`${folder}/whatsapp`)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide([lumkinIn(folder, server), NodeFileSystem.layer])),
  ),
);

it.live("leaves nothing behind when linking doesn't finish", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const { account, link } = yield* WhatsApp;
      const fs = yield* FileSystem.FileSystem;

      yield* Stream.runHead(link);
      expect(yield* fs.readDirectory(`${folder}/whatsapp`)).toEqual([]);

      const asked = yield* link.pipe(
        Stream.tap(() => Effect.sync(server.asksForPasskey)),
        Stream.runDrain,
        Effect.flip,
      );
      expect(asked).toEqual(new LinkingFailed({ why: "needs-passkey" }));

      const lost = yield* link.pipe(
        Stream.tap(() => Effect.sync(server.drops)),
        Stream.runDrain,
        Effect.flip,
      );
      expect(lost).toEqual(new LinkingFailed({ why: "unavailable" }));
      expect(yield* account).toEqual(Option.none());
      expect(yield* fs.readDirectory(`${folder}/whatsapp`)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide([lumkinIn(folder, server), NodeFileSystem.layer])),
  ),
);

it.live("doesn't count a message as sent when WhatsApp turns it down", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const { send } = yield* WhatsApp;
      const ana = yield* phoneIn(server, "Ana", "15550000002", "9002");

      const linked = yield* linkTo(server, yield* phoneIn(server, "Lumkin", "15550000001", "9001"));
      expect(yield* Effect.flip(send(ana.lid, { text: "Hi" }))).toEqual(new WhatsAppUnavailable());

      yield* listening(linked);
      yield* until(() => server.logins() === 1);
      yield* send(ana.lid, { text: "Hi" });
      server.turnsDown("463");
      expect(yield* Effect.flip(send(ana.lid, { text: "Hi again" }))).toEqual(
        new WhatsAppRefused({ code: 463 }),
      );
    }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server))),
  ),
);

it.live("keeps a message's id when it's sent again, even after a restart or a failed upload", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const ana = yield* phoneIn(server, "Ana", "15550000002", "9002");
      const own = yield* phoneIn(server, "Lumkin", "15550000001", "9001");
      const card = { text: ["Hello"], buttons: [] };
      const file = (contents: Stream.Stream<Uint8Array, FileError>) => ({
        name: "thing",
        mediaType: "application/pdf",
        size: 5,
        original: false,
        preview: Effect.succeed(Option.none()),
        contents,
      });
      const ids = () => server.sent.map(({ id }) => id);

      yield* Effect.gen(function* () {
        const { sendCard, sendFile } = sendingThrough(yield* WhatsApp);
        const upload = (contents: Stream.Stream<Uint8Array, FileError>) =>
          sendFile({ externalId: ana.lid, key: "file/0" }, file(contents), Effect.succeed(card));

        yield* listening(yield* linkTo(server, own));
        yield* until(() => server.logins() === 1);
        yield* sendCard({ externalId: ana.lid, key: "hello/0" }, card);
        yield* sendCard({ externalId: ana.lid, key: "hello/1" }, card);

        const broken = Stream.fail(new FileError({ reason: "Other", message: "It can't be read" }));
        expect(yield* Effect.flip(upload(broken))).toMatchObject({ why: "unavailable" });
        yield* upload(Stream.make(Buffer.from("a pdf")));
        expect(server.sent.at(-1)?.file).toMatchObject({ contents: "a pdf" });
      }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server)));
      expect(new Set(ids()).size).toBe(3);

      yield* Effect.gen(function* () {
        const whatsapp = yield* WhatsApp;
        const { sendCard } = sendingThrough(whatsapp);

        yield* listening(Option.getOrThrow(yield* whatsapp.account));
        yield* until(() => server.logins() === 2);
        yield* sendCard({ externalId: ana.lid, key: "hello/0" }, card);
      }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server)));
      expect(ids().at(-1)).toBe(ids()[0]);
    }),
  ),
);

it.live("tells being turned down in a group from no longer being in it", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const whatsapp = yield* WhatsApp;
      const { reply, isInGroup } = sendingThrough(whatsapp);
      const ana = yield* phoneIn(server, "Ana", "15550000002", "9002");
      const own = yield* phoneIn(server, "Lumkin", "15550000001", "9001");
      const family = server.group("Family", ana, own);

      yield* listening(yield* linkTo(server, own));
      yield* until(() => server.logins() === 1);
      yield* reply(family.id, "Hello");
      expect(server.sent).toMatchObject([{ to: family.id, text: "Hello" }]);
      expect(yield* isInGroup(family.id, ana.lid)).toBe(true);
      expect(yield* isInGroup(family.id, "9003@lid")).toBe(false);

      server.turnsDown("420");
      expect(yield* Effect.flip(reply(family.id, "Hello?"))).toMatchObject({ why: "refused" });
      family.members.delete(own);
      expect(yield* Effect.flip(reply(family.id, "Hello?"))).toMatchObject({ why: "gone" });
    }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server))),
  ),
);

it.live("sends each kind of file the way WhatsApp shows it, and a link when it can't", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const { sendFile } = sendingThrough(yield* WhatsApp);
      const ana = yield* phoneIn(server, "Ana", "15550000002", "9002");
      const linked = yield* linkTo(server, yield* phoneIn(server, "Lumkin", "15550000001", "9001"));
      const link = Effect.succeed({
        text: ["It's here"],
        buttons: [],
      });
      const looks = { preview: "a preview", width: 900, height: 600 };
      const send = (mediaType: string, more: { size?: number; original?: boolean } = {}) =>
        sendFile(
          { externalId: ana.lid },
          {
            name: "thing",
            mediaType,
            size: 5,
            original: false,
            preview: Effect.succeed(
              Option.some({ jpeg: Buffer.from(looks.preview), width: 900, height: 600 }),
            ),
            contents: Stream.make(Buffer.from(`a ${mediaType}`)),
            ...more,
          },
          link,
        );
      const file = (kind: string, mediaType: string) => ({
        kind,
        mediaType,
        contents: `a ${mediaType}`,
      });

      yield* listening(linked);
      yield* until(() => server.logins() === 1);
      yield* send("image/jpeg");
      yield* send("video/mp4");
      yield* send("audio/mpeg");
      yield* send("application/pdf");
      yield* send("image/jpeg", { original: true });
      yield* send("video/mp4", { size: 20_000_000 });
      expect(server.sent.map(({ file }) => file)).toEqual([
        { ...file("image", "image/jpeg"), ...looks },
        { ...file("video", "video/mp4"), ...looks },
        file("audio", "audio/mpeg"),
        { ...file("document", "application/pdf"), name: "thing" },
        { ...file("document", "image/jpeg"), name: "thing" },
        { ...file("document", "video/mp4"), name: "thing" },
      ]);

      yield* send("video/mp4", { size: 200_000_000 });
      expect(server.sent.at(-1)).toMatchObject({ text: "It's here" });
      expect(server.sent.at(-1)?.file).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server))),
  ),
);

it.live("sends a button that opens a nook, and tags people beside it", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const { parts } = sendingThrough(yield* WhatsApp);
      const ana = yield* phoneIn(server, "Ana", "15550000002", "9002");
      const linked = yield* linkTo(server, yield* phoneIn(server, "Lumkin", "15550000001", "9001"));
      const url = "https://home.example/nooks/one";
      const [part] = parts(`@Ana it's ready: [Chores](${url})`, {
        previews: false,
        silent: false,
        nooks: [{ name: "Chores", opens: "Open Chores", url }],
        tags: [{ written: "@Ana", account: ana.lid }],
      });

      yield* listening(linked);
      yield* until(() => server.logins() === 1);
      yield* part?.({ externalId: ana.lid }, { text: ["Failed"], buttons: [] }) ?? Effect.void;
      expect(server.sent).toMatchObject([
        {
          text: "@9002 it's ready: Chores",
          tags: [ana.lid],
          buttons: [{ display_text: "Open Chores", url }],
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server))),
  ),
);

it.live("gets the files people send, and says when WhatsApp no longer has one", () =>
  withServer((server, folder) =>
    Effect.gen(function* () {
      const whatsapp = yield* WhatsApp;
      const source = yield* whatsAppFiles;
      const ana = yield* phoneIn(server, "Ana", "15550000002", "9002");
      const linked = yield* linkTo(server, yield* phoneIn(server, "Lumkin", "15550000001", "9001"));
      const arrived = yield* Queue.unbounded<Message>();
      const self = { number: linked.number, lid: linked.lid };

      yield* Effect.forkScoped(
        whatsapp.listen(linked, (happened) =>
          Effect.forEach(
            (happened["messages.upsert"]?.messages ?? []).flatMap((message) =>
              Option.toArray(readMessage(self, JSON.parse(JSON.stringify(message)))),
            ),
            (message) => Queue.offer(arrived, message),
            { discard: true },
          ),
        ),
      );
      yield* until(() => server.logins() === 1);
      const sends = Effect.fnUntraced(function* (content: AnyMediaMessageContent) {
        const message = yield* Effect.promise(() => server.encloses(content));

        yield* Effect.promise(() => server.says(ana, message));
        return yield* Queue.take(arrived);
      });
      const contentsOf = (message: Message) =>
        source
          .fetch(message.enclosed?.file?.ref ?? null)
          .pipe(Stream.decodeText(), Stream.mkString);

      const photo = yield* sends({ image: Buffer.from("The photo"), caption: "Look" });
      expect(photo).toMatchObject({
        text: "Look",
        enclosed: {
          described: "a photo",
          file: { mediaType: "image/jpeg", size: 9, name: "photo.jpg" },
        },
      });
      expect(yield* contentsOf(photo)).toBe("The photo");

      const recording = yield* sends({
        audio: Buffer.from("Hello there"),
        mimetype: "audio/ogg; codecs=opus",
        ptt: true,
        seconds: 4,
      });
      expect(recording.enclosed?.file).toMatchObject({
        mediaType: "audio/ogg",
        seconds: 4,
        recorded: true,
      });
      expect(yield* contentsOf(recording)).toBe("Hello there");

      const menu = yield* sends({
        document: Buffer.from("Soup"),
        mimetype: "text/plain",
        fileName: "menu.txt",
      });
      expect(menu.enclosed?.file).toMatchObject({ mediaType: "text/plain", name: "menu.txt" });
      expect(yield* contentsOf(menu)).toBe("Soup");

      server.files.clear();
      expect(yield* Effect.flip(contentsOf(menu))).toMatchObject({ _tag: "SourceGone" });
      expect(yield* Effect.flip(Stream.runDrain(source.fetch({ kind: "image" })))).toMatchObject({
        _tag: "SourceGone",
      });
    }).pipe(Effect.scoped, Effect.provide(lumkinIn(folder, server))),
  ),
);
