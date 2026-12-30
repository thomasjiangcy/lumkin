import { Context, Option } from "effect";

export const repository = "https://github.com/thomasjiangcy/lumkin";

export const Releases = Context.Reference<{
  readonly address: string;
  readonly signedBy: (version: string) => string;
}>("lumkin/Releases", {
  defaultValue: () => ({
    address: `${repository}/releases`,
    signedBy: (version) => `${repository}/.github/workflows/release.yml@refs/tags/v${version}`,
  }),
});

const numbersOf = (version: string) =>
  Option.map(Option.fromNullOr(/^(\d+)\.(\d+)\.(\d+)$/.exec(version)), ([, ...numbers]) =>
    numbers.map(Number),
  );

export const isRelease = (version: string) => Option.isSome(numbersOf(version));

export const isNewer = (version: string, than: string) =>
  Option.getOrElse(
    Option.map(Option.all([numbersOf(version), numbersOf(than)]), ([one, other]) => {
      const at = one.findIndex((number, index) => number !== other[index]);

      return at !== -1 && (one[at] ?? 0) > (other[at] ?? 0);
    }),
    () => false,
  );
