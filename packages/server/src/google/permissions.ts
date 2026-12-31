import type { Permission } from "@lumkin/api/providers.ts";
import type { Permission as CalendarPermission } from "#calendar/services.ts";
import type { Permission as DocumentPermission } from "#documents/services.ts";
import type { Permission as EmailPermission } from "#email/services.ts";

const at = (name: string) => `https://www.googleapis.com/auth/${name}`;

const identity = ["openid", "email"];

const needed: Record<typeof Permission.Type, ReadonlyArray<string>> = {
  read_email: [at("gmail.readonly")],
  write_drafts: [at("gmail.compose")],
  organize_email: [at("gmail.modify")],
  read_calendars: [at("calendar.calendarlist.readonly"), at("calendar.events.readonly")],
  change_events: [at("calendar.events")],
  read_files: [at("drive.readonly")],
};

export const scopesFor = (...permissions: ReadonlyArray<typeof Permission.Type>) => [
  ...identity,
  ...permissions.flatMap((permission) => needed[permission]),
];

export const reading = scopesFor("read_email", "read_calendars");

export const everything = scopesFor(
  "read_email",
  "write_drafts",
  "organize_email",
  "read_calendars",
  "change_events",
);

export const emailPermissions = (
  granted: ReadonlyArray<string>,
): ReadonlyArray<EmailPermission> => {
  const has = (name: string) => granted.includes(at(name));
  const organize = has("gmail.modify");

  return [
    ...(organize || has("gmail.readonly") ? ["read_email" as const] : []),
    ...(organize || has("gmail.compose") ? ["write_drafts" as const] : []),
    ...(organize ? ["organize_email" as const] : []),
  ];
};

export const calendarPermissions = (
  granted: ReadonlyArray<string>,
): ReadonlyArray<CalendarPermission> => {
  const has = (name: string) => granted.includes(at(name));
  const edit = has("calendar.events");

  return [
    ...(has("calendar.calendarlist.readonly") && (edit || has("calendar.events.readonly"))
      ? ["read_calendars" as const]
      : []),
    ...(edit ? ["change_events" as const] : []),
  ];
};

export const documentPermissions = (
  granted: ReadonlyArray<string>,
): ReadonlyArray<DocumentPermission> =>
  granted.includes(at("drive.readonly")) || granted.includes(at("drive")) ? ["read_files"] : [];

export const permissionsIn = (granted: ReadonlyArray<string>) => [
  ...emailPermissions(granted),
  ...calendarPermissions(granted),
  ...documentPermissions(granted),
];
