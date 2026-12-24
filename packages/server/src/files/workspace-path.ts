export const workspacePath = ({
  hash,
  name,
}: {
  readonly hash: string;
  readonly name?: string;
}) => {
  const safe = Array.from(name ?? "", (character) =>
    character < " " || character === "/" || character === "\\" ? "_" : character,
  ).join("");

  return `attachments/${hash.slice(0, 8)}/${safe === "" || safe === "." || safe === ".." ? "file" : safe}`;
};
