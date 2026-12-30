export interface Self {
  readonly number: string;
  readonly lid: string | undefined;
}

const phones = "@s.whatsapp.net";
const people = "@lid";
const groups = "@g.us";

export const withoutDevice = (jid: string) => jid.replace(/:\d+(?=@)/, "");

export const tagOf = (jid: string) => `@${/^\d+/.exec(jid)?.[0] ?? ""}`;

export const numberIn = (jid: string) => `+${/^\d+/.exec(jid)?.[0] ?? ""}`;

export const isGroup = (jid: string) => jid.endsWith(groups);

export const isPerson = (jid: string) => jid.endsWith(people) || jid.endsWith(phones);

export const personIn = (...jids: ReadonlyArray<string | null | undefined>) => {
  const known = jids.flatMap((jid) => (jid ? [withoutDevice(jid)] : []));

  return known.find((jid) => jid.endsWith(people)) ?? known[0];
};

export const phoneIn = (...jids: ReadonlyArray<string | null | undefined>) => {
  const phone = jids.find((jid) => jid?.endsWith(phones));

  return phone ? numberIn(phone) : undefined;
};

export const isSelf = ({ number, lid }: Self, jid: string) => {
  const bare = withoutDevice(jid);

  return bare === lid || (bare.endsWith(phones) && numberIn(bare) === number);
};
