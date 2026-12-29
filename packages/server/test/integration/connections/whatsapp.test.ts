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
