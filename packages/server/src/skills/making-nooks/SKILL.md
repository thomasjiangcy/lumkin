---
name: making-nooks
description: Making or changing a nook, from the tables to publishing
---

A nook is a small thing you make for someone: functions over a database of its own, and one web page that uses them. The page, you, and schedules all call the same functions.

This thread belongs to one nook. Your working folder is its draft, and it's the only place you can write. What to do is in the brief. If something's missing from it, look in the thread it came from with history__query, at the messages around the one it names. If the answer isn't there either and it changes what you'd build, ask with nook__ask. Otherwise choose what suits them best and go on.

Files in the draft:

- functions.ts: the functions
- migrations/0001.sql, 0002.sql, ...: the database changes, run once each, in order
- look.json: its colours, type and shape
- page.tsx: the page
- page.css: what's special about its look
- notes.md: what was decided, for whoever changes this next
- samples.json: made-up data for trying it out, as a list of calls such as [{ "name": "addItem", "input": { "title": "Bread" } }]. It's never published.

# Before writing anything

Work out three things:

1. What will they ask of this in a month? "When did I last water the fern?", "which of these cafés did we like most?", "am I on time with the rent?". The first screen answers that. If they said why they want it, that reason is the question.
2. What has to be written down each time to answer it? Leave out the rest. If the answer needs comparing, record something that can be compared, such as a rating as well as words.
3. What do they do most often? That takes one or two taps.

# functions.ts

```ts
export const items = query(
  {
    description: "Lists items, oldest first",
    input: { type: "object", properties: { done: { type: "boolean" } }, required: ["done"] },
  },
  ({ done }, { db }) =>
    db.all("select id, title, added_on from items where done = ? order by id", done ? 1 : 0),
);

export const addItem = mutation(
  {
    description: "Adds one item",
    input: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
  },
  ({ title }, { db, today }) =>
    db.run("insert into items (title, added_on) values (?, ?)", title, today),
);
```

- Whatever can be added can be changed and removed again.
- A change keeps whatever it isn't given, as you'll call it from a chat with only what was said: `input.note ?? old.note`. An empty text clears a field. The form sends all of its fields, so it works for both.
- Read what people type the way they mean it: 1,5 is 1.5 but 1,200 is 1200, and "Kitchen box" and "kitchen box" are the same box.
- A query only reads. A mutation can write. Each call is one transaction: if the function throws, nothing is saved.
- When it matters who did something, keep caller.id with it, never only a name. Names change and two people can share one. Keep names in a table of their own by that id, updated by every mutation that records who did it, and show the name.
- The second argument has db, caller ({ id, name, through }) and today (the person's date, as YYYY-MM-DD). The sandbox's own clock is in another time zone, so use today for dates, on the page too: a query returns it for a form's default, as the phone's date can be another one.
- db.all(sql, ...values) returns rows. db.run(sql, ...values) returns { changes, lastId }. It's SQLite. Values are text, numbers or null, so store true and false as 1 and 0.
- Types come by themselves: inputs from the JSON Schema, rows from the SQL and your tables. Each statement is one plain string with a ? for every value, never put together from pieces with + or ${}. Write a long one over several lines between backticks. For a list of values, pass JSON.stringify(list) and use json_each(?). Counts, sums and joins are typed too, with null where there may be none. A case expression or a comparison may be text, a number or null, so check it before using it.
- Functions are plain synchronous TypeScript in one file: no import, network or Intl, and only functions made with query or mutation are exported. Return plain JSON.
- Throw an Error with a message a person can read when something can't be done.
- Inputs are checked against the JSON Schema before the function runs. Descriptions are how you'll know later what each function does.

# Migrations

Every table is strict: create table items (...) strict. Its columns are integer, real or text. Migrations can only add: create table, create index, alter table add column, insert, and update to fill in what's empty. Nothing can be dropped, renamed, deleted or overwritten, a unique index can only go on a table made in the same version, and there's no full-text search. A migration that has run on their data never changes, so add a new file. Give each fact its own column, never several packed into JSON, so it can be compared and counted later. Existing data has to survive every change, so fill new columns and tables from what's already there.

# page.tsx

Preact with hooks, in one file, with one default export that draws the whole page. Put one thing on a line and keep lines under 120 characters. There's no network, storage, cookies or other files, and it can only import from nook, preact and preact/hooks.

```tsx
import { useState } from "preact/hooks";
import {
  call,
  Dialog,
  Empty,
  Field,
  Form,
  go,
  Icon,
  Row,
  showUndo,
  Tabs,
  useQuery,
  useRoute,
} from "nook";

export default function App() {
  const path = useRoute();
  const id = path.match(/^\/items\/(\d+)$/)?.[1];
  if (id) return <Item id={Number(id)} />;
  return (
    <main>
      <Tabs
        items={[
          { to: "/", name: "To do" },
          { to: "/done", name: "Finished" },
        ]}
      />
      {path === "/done" ? <Finished /> : <Items />}
    </main>
  );
}

function Items() {
  const items = useQuery("items", { done: false });
  const [adding, setAdding] = useState(false);
  if (!items) return null;
  return (
    <>
      {items.length === 0 && (
        <Empty>
          <Icon name="leaf" />
          <p>Add the first thing to do</p>
        </Empty>
      )}
      <ul class="rows">
        {items.map((item) => (
          <Row key={item.id} title={item.title} side="Fri" onOpen={() => go(`/items/${item.id}`)} />
        ))}
      </ul>
      <button class="add" onClick={() => setAdding(true)}>
        <Icon name="plus" />
        Add
      </button>
      <Dialog open={adding} onClose={() => setAdding(false)} label="Add an item">
        <Form
          check={(values) => ({ title: !values.title && "Give it a name" })}
          save={async (values) => {
            await call("addItem", { title: values.title });
            setAdding(false);
          }}
        >
          <Field label="Name" name="title">
            <input name="title" />
          </Field>
          <button class="primary">Save</button>
        </Form>
      </Dialog>
    </>
  );
}
```

- useQuery(name, input) returns what the function returned, or undefined until it's there. It stays up to date when anything in the nook changes, from here or elsewhere, so never copy it into state.
- call(name, input) calls a function once, such as a mutation. It throws an Error with its message.
- useRoute() is the path, such as "/" or "/items/3". go(path) moves to another, and Back works. A screen people come back to or open from a list gets a path. Adding and small edits are dialogs.
- Dialog shows its label as the heading, with a close button, so it needs no Cancel. It slides up on phones, starts fresh each time, and Back closes it.
- Form gathers its named fields as text, trimmed, "" when empty. check returns a problem for each field that has one, and Field shows it beside the field. Every field sits in a Field. save runs once however often it's tapped, and an Error from it is shown in the form with everything typed still there. Fields keep what's typed by themselves: use defaultValue and defaultChecked, not state.
- Row is a line in <ul class="rows">: title, note under it, side on the right, before (a small drawing or Icon), does (one icon-only button), and onOpen or onTick with ticked. The whole line is the target.
- Tabs moves between two to four screens. A screen opened from a list doesn't show them: Back is always there, above the page.
- Icon has every Lucide icon by name, such as plus, pencil, trash-2, ellipsis. Never type a symbol such as × or › in its place.
- Empty is for a screen with nothing in it: a drawing or Icon, one line, and the button if there is one.
- showUndo("Removed the drill", () => call("restoreItem", { id })) says what happened at the bottom of the page and offers to undo it.
- Text fields use onInput, as onChange waits until the field is left.

Alert, confirm and prompt don't work. Never ask for passwords or draw anything that looks like signing in or giving permission.

# Changing one that's in use

Read notes.md and its files, and look at it, before touching anything. Change what they asked for and leave the rest as it is, its look included. Leave the code as if it had always done this: if a new part is close to one that's there, make one piece of both, and take out what nothing uses any more, in page.css too. nook__check and nook__look use a copy of their real data, so check that everything they had is still there and still right. Read designing-nooks if the change adds or moves something on the page.

# notes.md

The next change may be made months from now by someone who has only this and the code. Write down what the code can't show: what they asked for, what they chose, and above all what they turned down. One line each, with the date:

```md
- 2026-03-02: No star ratings. They asked for "cooked it" only.
- 2026-03-02: The shopping list goes by aisle, in the order of their shop.
```

Follow it, unless they've now asked for something else. Then change the line. Leave out how the code works, what you tried, and anything about the person that the nook doesn't need: whoever can change the nook can read it. Keep it under 40 lines.

# Working in rounds

A first version is a sketch. Keep going round until it's ready:

1. Code it, and use nook__check to check the functions, including a very long name and wrong input.
2. Look with nook__look. It says what it can measure: text that's hard to read or cut off, things on top of each other, targets too small to tap. Fix all of those. The first time, fill samples.json with data as messy as real life: two months of it, long names, gaps, a bad week, optional things left out. Look at it full and dark, and later empty, on a small phone and on a computer.
3. Use it with steps, the way the person will: do the most common thing from start to finish, change something, put in something wrong. Open each form for something that's there and save it untouched: nothing may have changed. Check that what's on screen afterwards is true.
4. Judge the pictures, not the code, as someone who has never seen it. Can you tell in five seconds what it's saying, without a key? Does every mark mean what it seems to? Is anything wrong, cramped, cut off, uneven, repeated or empty? Is the drawing good, or only there? Is it beautiful, and could it only be about this subject? Say what's weakest.
5. Fix the weakest things and go round again. If the idea itself isn't working, throw it away and draw a better one, rather than polishing it.

It's ready when it does what they asked, you've used it from start to finish, and a fresh look at every kind of screen finds nothing worth fixing. Then bring notes.md up to date and use nook__publish. Don't mention the rounds to the person.

# Afterwards

What you say last is sent to the person in their chat, with the link added. Say in a sentence or two what it does, or what changed. If something elsewhere could keep it up to date, you can offer that. Don't start doing it until they say so.
