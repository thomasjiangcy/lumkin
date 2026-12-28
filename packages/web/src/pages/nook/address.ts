const longest = 2000;

export const addressOf = (id: string, path: string) => {
  const home = `/nooks/${id}`;
  const base = new URL("https://nook.invalid");
  const url = URL.parse(`${home}${path.replaceAll(/%(?![0-9a-f]{2})/gi, "%25")}`, base);

  return url !== null &&
    path.startsWith("/") &&
    path.length <= longest &&
    url.origin === base.origin &&
    url.pathname.startsWith(`${home}/`)
    ? `${url.pathname === `${home}/` ? home : url.pathname}${url.search}`
    : undefined;
};

export const pathIn = (id: string, address: string) => {
  const path = address.slice(`/nooks/${id}`.length);

  return path.startsWith("/") ? path : `/${path}`;
};
