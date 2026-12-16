declare const LUMKIN_VERSION: string | undefined;

export const version = typeof LUMKIN_VERSION === "string" ? LUMKIN_VERSION : "dev";
