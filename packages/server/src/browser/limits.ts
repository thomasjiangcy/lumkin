import { Clock, Context, Data, Duration, Effect, Layer, Schema, Semaphore } from "effect";
import { SqlSchema } from "effect/sql";

import { Control } from "#control/control.ts";

const day = Duration.toMillis(Duration.days(1));
const betweenPages = Duration.toMillis(Duration.seconds(3));
const mostADay = 100;

export type Visited = { readonly address: string; readonly refused: boolean };

export class HeldBack extends Data.TaggedError("HeldBack")<{
  readonly why: "refused" | "too-many";
  readonly site: string;
  readonly place: string;
  readonly triedAnyway: boolean;
  readonly notElsewhere?: string;
}> {}

export const siteOf = (address: string) => new URL(address).hostname.replace(/^www\./, "");

const Recent = Schema.Struct({
  visits: Schema.Int,
  last: Schema.NullOr(Schema.Int),
  refused: Schema.NullOr(Schema.Int),
});

export const makeLimits = Effect.gen(function* () {
  const control = yield* Control;
  const turns = new Map<string, Semaphore.Semaphore>();
  const triedFor = new Set<string>();

  const turnAt = (place: string, site: string) => {
    const key = `${place} ${site}`;
    const turn = turns.get(key) ?? Semaphore.makeUnsafe(1);

    turns.set(key, turn);

    return turn;
  };

  const recent = SqlSchema.findOne({
    Request: Schema.Struct({ place: Schema.String, site: Schema.String, since: Schema.Int }),
    Result: Recent,
    execute: ({ place, site, since }) => control`
      select count(*) as visits, max(opened_at) as last, (
        select refused from site_visits
        where place = ${place} and site = ${site} and opened_at >= ${since} and refused is not null
        order by opened_at desc, rowid desc limit 1
      ) as refused
      from site_visits where place = ${place} and site = ${site} and opened_at >= ${since}
    `,
  });

  const record = Effect.fnUntraced(function* (
    place: string,
    site: string,
    refused: boolean | undefined,
  ) {
    const now = yield* Clock.currentTimeMillis;

    yield* control`delete from site_visits where opened_at < ${now - day}`;
    yield* control`insert into site_visits ${control.insert({
      place,
      site,
      opened_at: now,
      refused: refused === undefined ? null : Number(refused),
    })}`;
  }, Effect.orDie);

  const ready = Effect.fnUntraced(function* (
    place: string,
    site: string,
    opening: { readonly anyway: string | undefined } | undefined,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const { visits, last, refused } = yield* Effect.orDie(
      recent({ place, site, since: now - day }),
    );
    const why =
      refused === 1
        ? "refused"
        : opening !== undefined && visits >= mostADay
          ? "too-many"
          : undefined;

    if (why !== undefined) {
      const anyway = opening?.anyway;

      if (anyway === undefined || triedFor.has(anyway)) {
        return yield* new HeldBack({ why, site, place, triedAnyway: anyway !== undefined });
      }
      triedFor.add(anyway);
    }
    yield* Effect.sleep(Duration.millis(Math.max(0, (last ?? 0) + betweenPages - now)));
  });

  return {
    opening: <A extends Visited, E, R, E2, R2>(
      place: string,
      address: string,
      anyway: string | undefined,
      start: Effect.Effect<unknown, E2, R2>,
      open: Effect.Effect<A, E, R>,
    ) => {
      const site = siteOf(address);

      return Effect.andThen(
        Effect.andThen(ready(place, site, { anyway }), start),
        open.pipe(
          Effect.onError(() => record(place, site, undefined)),
          Effect.tap((seen) => {
            const endedAt = siteOf(seen.address);

            return endedAt === site
              ? record(place, site, seen.refused)
              : Effect.andThen(record(place, site, false), record(place, endedAt, seen.refused));
          }),
        ),
      ).pipe((visit) => turnAt(place, site).withPermit(visit));
    },
    letIn: (place: string, address: string) => record(place, siteOf(address), false),
    acting: <A extends Visited, E, R>(
      place: string,
      address: string,
      act: Effect.Effect<A, E, R>,
    ) => {
      const site = siteOf(address);

      return Effect.andThen(
        ready(place, site, undefined),
        Effect.tap(act, (seen) =>
          seen.address === address && !seen.refused
            ? Effect.void
            : record(place, siteOf(seen.address), seen.refused),
        ),
      ).pipe((visit) => turnAt(place, site).withPermit(visit));
    },
  };
});

export class SiteLimits extends Context.Service<SiteLimits, Effect.Success<typeof makeLimits>>()(
  "lumkin/browser/SiteLimits",
) {
  static readonly layer = Layer.effect(SiteLimits, makeLimits);
}
