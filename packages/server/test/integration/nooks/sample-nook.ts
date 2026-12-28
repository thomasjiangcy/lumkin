import type { Files } from "#nooks/check.ts";
import type { Offer } from "#nooks/look.ts";

export const offer: Offer = {
  colours: ["leaf green"],
  type: ["clean", "bold"],
  paper: ["plain", "tinted"],
  corners: ["soft", "round"],
};

export const things: Files = {
  "migrations/0001.sql": `create table items (
  id integer primary key,
  title text not null,
  note text,
  added_on text not null,
  done integer not null default 0
) strict;
`,
  "functions.ts": `export const items = query({
  description: "Lists items, oldest first",
  input: { type: "object", properties: { done: { type: "boolean" } }, required: ["done"] },
}, ({ done }, { db }) =>
  db.all("select id, title, note, added_on from items where done = ? order by id", done ? 1 : 0));

export const item = query({
  description: "One item",
  input: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
}, ({ id }, { db }) => db.all("select id, title, note from items where id = ?", id)[0] ?? null);

export const addItem = mutation({
  description: "Adds one item",
  input: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
}, ({ title }, { db, today }) =>
  db.run("insert into items (title, added_on) values (?, ?)", title, today));

export const setDone = mutation({
  description: "Ticks one off, or puts it back",
  input: {
    type: "object",
    properties: { id: { type: "integer" }, done: { type: "boolean" } },
    required: ["id", "done"],
  },
}, ({ id, done }, { db }) => {
  if (db.run("update items set done = ? where id = ?", done ? 1 : 0, id).changes === 0) {
    throw new Error("That item is gone");
  }
});
`,
  "page.tsx": `import { useState } from "preact/hooks";
import { call, Dialog, Field, Form, go, Icon, Row, showUndo, useQuery, useRoute } from "nook";

export default function App() {
  const path = useRoute();
  const id = path.match(/^\\/items\\/(\\d+)$/)?.[1];
  return id ? <Item id={Number(id)} /> : <List />;
}

function List() {
  const items = useQuery("items", { done: false });
  const [adding, setAdding] = useState(false);
  if (!items) return null;
  return (
    <main>
      <ul class="rows">
        {items.map((item) => (
          <Row key={item.id} title={item.title} onOpen={() => go(\`/items/\${item.id}\`)} />
        ))}
      </ul>
      <button class="add" onClick={() => setAdding(true)}>
        <Icon name="plus" />Add
      </button>
      <Dialog open={adding} onClose={() => setAdding(false)} label="Add an item">
        <Form
          check={(values) => ({ title: !values.title && "Give it a name" })}
          save={async (values) => {
            await call("addItem", { title: values.title ?? "" });
            setAdding(false);
          }}
        >
          <Field label="Name" name="title">
            <input name="title" />
          </Field>
          <button class="primary">Save</button>
        </Form>
      </Dialog>
    </main>
  );
}

function Item({ id }: { id: number }) {
  const item = useQuery("item", { id });
  if (!item) return null;
  const finish = async () => {
    await call("setDone", { id, done: true });
    go("/");
    showUndo("Done", () => call("setDone", { id, done: false }));
  };
  return (
    <main>
      <h1>{item.title}</h1>
      <p>{item.note ?? "No note"}</p>
      <button onClick={finish}>Finish</button>
    </main>
  );
}
`,
  "page.css": "/* Nothing of its own */\n",
  "look.json": JSON.stringify({
    subject: "Things to do",
    signature: "One line each",
    avoid: "Clutter",
    colour: "#2f6b4f",
    paper: "tinted",
    type: "clean",
    corners: "soft",
  }),
  "notes.md": "A list of things to do.\n",
};
