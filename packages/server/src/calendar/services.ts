import { Context, Data, Effect, Layer, type Option, Schema } from "effect";

import type { CalendarPermission } from "@lumkin/api/providers.ts";
import type { Times } from "./times.ts";

export class ServiceUnavailable extends Data.TaggedError("CalendarServiceUnavailable") {}

export class ServiceSignedOut extends Data.TaggedError("CalendarServiceSignedOut") {}

export class ServiceRefused extends Data.TaggedError("CalendarServiceRefused")<{
  readonly why: string;
}> {}

export type Permission = typeof CalendarPermission.Type;

export const permissionWords: Record<Permission, string> = {
  read_calendars: "read calendars",
  change_events: "change events",
};

export class ServiceNotAllowed extends Data.TaggedError("CalendarServiceNotAllowed")<{
  readonly permission: Permission;
}> {}

export class BookmarkExpired extends Data.TaggedError("CalendarBookmarkExpired") {}

export class ChangedMeanwhile extends Data.TaggedError("CalendarChangedMeanwhile") {}

export type ServiceFailed =
  | ServiceUnavailable
  | ServiceSignedOut
  | ServiceRefused
  | ServiceNotAllowed;

export const Response = Schema.Literals(["needsAction", "declined", "tentative", "accepted"]);
export type Response = typeof Response.Type;

export const Guest = Schema.Struct({
  email: Schema.String,
  name: Schema.String,
  response: Response,
});
export type Guest = typeof Guest.Type;

export interface Account {
  readonly service: string;
  readonly account: string;
}

export interface CalendarRef {
  readonly account: string;
  readonly externalId: string;
}

export interface ListedCalendar {
  readonly externalId: string;
  readonly name: string;
  readonly canEdit: boolean;
}

export const Visibility = Schema.Literals(["default", "public", "private"]);
export type Visibility = typeof Visibility.Type;

export interface Fields extends Times {
  readonly title: string;
  readonly place: string;
  readonly notes: string;
  readonly busy: boolean;
  readonly visibility: Visibility;
  readonly recurrence: ReadonlyArray<string>;
}

export interface DateOf {
  readonly series: string;
  readonly originalStart: number | string;
}

export interface ServiceEvent extends Fields {
  readonly kind: "kept";
  readonly externalId: string;
  readonly etag: string;
  readonly uid: string;
  readonly status: "confirmed" | "tentative";
  readonly response: Response | null;
  readonly guests: ReadonlyArray<Guest>;
  readonly videoLink: string;
  readonly creator: string | null;
  readonly dateOf: DateOf | null;
}

export interface Gone {
  readonly kind: "gone";
  readonly externalId: string;
  readonly dateOf: DateOf | null;
}

export type Changed = ServiceEvent | Gone;

export interface Changes {
  readonly changed: ReadonlyArray<Changed>;
  readonly bookmark: string;
}

export interface Target {
  readonly externalId: string;
  readonly date: { readonly originalStart: string; readonly timeZone: string | null } | null;
  readonly etag: string | null;
}

export interface Besides {
  readonly addGuests?: ReadonlyArray<string>;
  readonly removeGuests?: ReadonlyArray<string>;
  readonly videoCall?: boolean;
  readonly response?: Response;
}

export type Write =
  | {
      readonly kind: "add";
      readonly id: string;
      readonly fields: Fields;
      readonly besides: Besides;
    }
  | {
      readonly kind: "change";
      readonly target: Target;
      readonly fields: Partial<Fields>;
      readonly besides: Besides;
    }
  | { readonly kind: "remove"; readonly target: Target };

export interface Channel {
  readonly id: string;
  readonly resourceId: string;
}

export interface CalendarService {
  readonly service: string;
  readonly name: string;
  readonly accounts: Effect.Effect<ReadonlyArray<string>>;
  readonly allowed: (account: string, permission: Permission) => Effect.Effect<void, ServiceFailed>;
  readonly calendars: (
    account: string,
  ) => Effect.Effect<ReadonlyArray<ListedCalendar>, ServiceFailed>;
  readonly changes: (
    calendar: CalendarRef,
    bookmark: string | null,
  ) => Effect.Effect<Changes, ServiceFailed | BookmarkExpired>;
  readonly write: (
    calendar: CalendarRef,
    write: Write,
    tellGuests: boolean,
  ) => Effect.Effect<Option.Option<ServiceEvent>, ServiceFailed | ChangedMeanwhile>;
  readonly watch: (
    calendar: CalendarRef,
    channel: { readonly id: string; readonly token: string },
  ) => Effect.Effect<
    Option.Option<{ readonly resourceId: string; readonly expiresAt: number }>,
    ServiceFailed
  >;
  readonly unwatch: (account: string, channel: Channel) => Effect.Effect<void, ServiceFailed>;
}

export class CalendarServices extends Context.Service<
  CalendarServices,
  ReadonlyMap<string, CalendarService>
>()("lumkin/CalendarServices") {
  static readonly layerFrom = <R>(
    ...services: ReadonlyArray<Effect.Effect<CalendarService, never, R>>
  ) =>
    Layer.effect(
      CalendarServices,
      Effect.map(Effect.all(services), (all) => new Map(all.map((each) => [each.service, each]))),
    );
}

export const serviceNames = Effect.map(
  CalendarServices,
  (services) => (service: string) => services.get(service)?.name ?? service,
);
