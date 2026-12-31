const definition = /^\[([^\]\n]+)\]: <?data:image\/[^>\s]+>?[ \t]*$/gmu;
const shown = /!\[([^\]\n]*)\](?:\[([^\]\n]+)\]|\(<?data:image\/[^)>\s]+>?\))/gu;

export const withPicturesMarked = (markdown: string) => {
  const defined = new Set(Array.from(markdown.matchAll(definition), ([, name = ""]) => name));
  const numbers = new Map<string, number>();
  let count = 0;

  return markdown
    .replace(definition, "")
    .replace(shown, (whole, about: string, name: string | undefined) => {
      if (name !== undefined && !defined.has(name)) {
        return whole;
      }
      const number = (name === undefined ? undefined : numbers.get(name)) ?? ++count;

      if (name !== undefined) {
        numbers.set(name, number);
      }
      return about === "" ? `[picture ${number}]` : `[picture ${number}: ${about}]`;
    })
    .trimEnd();
};
