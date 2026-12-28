export const find = <E extends Element>(
  selector: string,
  kind: new () => E,
  within: ParentNode = document,
): E => {
  const found = within.querySelector(selector);

  if (!(found instanceof kind)) {
    throw new Error(`The page has no ${selector}.`);
  }
  return found;
};
