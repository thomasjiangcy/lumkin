export const siteOf = (address: string) => {
  const host = URL.parse(address)?.host.replace(/^www\./, "") ?? "";

  return host === "" ? null : host;
};
