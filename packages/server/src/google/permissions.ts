import type { Permission as CalendarPermission } from "#calendar/services.ts";
import type { Permission as EmailPermission } from "#email/services.ts";

const at = (name: string) => `https://www.googleapis.com/auth/${name}`;

export const scopes = [
  "openid",
  "email",
  at("gmail.readonly"),
  at("gmail.compose"),
  at("gmail.modify"),
  at("calendar.calendarlist.readonly"),
  at("calendar.events.readonly"),
  at("calendar.events"),
];

export const emailPermissions = (
  granted: ReadonlyArray<string>,
): ReadonlyArray<EmailPermission> => {
  const has = (name: string) => granted.includes(at(name));
  const organize = has("gmail.modify");

  return [
    ...(organize || has("gmail.readonly") ? ["read" as const] : []),
    ...(organize || has("gmail.compose") ? ["draft" as const] : []),
    ...(organize ? ["organize" as const] : []),
  ];
};

export const calendarPermissions = (
  granted: ReadonlyArray<string>,
): ReadonlyArray<CalendarPermission> => {
  const has = (name: string) => granted.includes(at(name));
  const edit = has("calendar.events");

  return [
    ...(has("calendar.calendarlist.readonly") && (edit || has("calendar.events.readonly"))
      ? ["read" as const]
      : []),
    ...(edit ? ["edit" as const] : []),
  ];
};
