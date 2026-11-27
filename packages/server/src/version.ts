// The build replaces this with the release, such as `0.1.0`. Run from source, there is none.
declare const LUMKIN_VERSION: string | undefined;

/** Which release this is, or `dev` when run from source. */
export const version = typeof LUMKIN_VERSION === "string" ? LUMKIN_VERSION : "dev";
