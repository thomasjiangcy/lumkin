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
} from "../src/nook.ts";

type Item = { readonly id: number; readonly title: string; readonly done: boolean };

const isItem = (value: unknown): value is Item =>
  typeof value === "object" && value !== null && "title" in value;

const useItems = () => {
  const found = useQuery("items");

  return Array.isArray(found) ? found.filter(isItem) : undefined;
};

const Add = () => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" class="add" onClick={() => setOpen(true)}>
        <Icon name="plus" />
        Add
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} label="Add an item">
        <Form
          check={({ title }) => ({ title: title === "" && "Give it a name" })}
          save={async ({ title, size }) => {
            await call("add", { title, size });
            setOpen(false);
          }}
        >
          <Field label="Name" name="title">
            <input name="title" />
          </Field>
          <Field label="Size" name="size">
            <select name="size">
              <option>Small</option>
              <option>Large</option>
            </select>
          </Field>
          <button class="primary">Save</button>
        </Form>
      </Dialog>
    </>
  );
};

const List = () => {
  const items = useItems();

  if (items === undefined) {
    return null;
  }

  return (
    <main>
      <h1>Things</h1>
      {items.length === 0 ? (
        <Empty>
          <p>Nothing yet</p>
        </Empty>
      ) : (
        <ul class="rows">
          {items.map(({ id, title, done }) => (
            <Row
              key={id}
              title={title}
              ticked={done}
              onTick={(done) => call("tick", { id, done })}
              side={
                <button type="button" class="quiet" onClick={() => showUndo(`About ${title}`)}>
                  About
                </button>
              }
              does={
                <button type="button" class="quiet" onClick={() => go(`/items/${id}`)}>
                  Open
                </button>
              }
            />
          ))}
        </ul>
      )}
      <Edit items={items} />
    </main>
  );
};

const One = ({ id }: { id: number }) => {
  const item = useItems()?.find((each) => each.id === id);

  return item === undefined ? null : (
    <main>
      <h1>{item.title}</h1>
      <button
        type="button"
        class="danger"
        onClick={async () => {
          await call("remove", { id });
          go("/");
          showUndo("Removed", () => call("add", { title: item.title }));
        }}
      >
        Remove
      </button>
    </main>
  );
};

const Edit = ({ items }: { items: ReadonlyArray<Item> }) => {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState<number>();
  const item = items.find((each) => each.id === id);

  return (
    <>
      {items.slice(0, 2).map(({ id, title }) => (
        <button
          type="button"
          key={id}
          onClick={() => {
            setId(id);
            setOpen(true);
          }}
        >
          Edit {title}
        </button>
      ))}
      <Dialog open={open} onClose={() => setOpen(false)} label="Edit it">
        <Form check={() => ({ total: "It's too much altogether" })} save={() => {}}>
          <Field label="New name" name="name">
            <input name="name" defaultValue={item?.title} />
          </Field>
          <Field label="Mood" name="mood">
            <div class="choices">
              <label>
                <input type="radio" name="mood" value="good" />
                Good
              </label>
              <label>
                <input type="radio" name="mood" value="bad" />
                Bad
              </label>
            </div>
          </Field>
          <button class="primary">Change</button>
        </Form>
      </Dialog>
    </>
  );
};

const Broken = () => {
  const found = useQuery("broken");

  return <main>{String(found)}</main>;
};

export default function App() {
  const path = useRoute();
  const one = /^\/items\/(\d+)$/.exec(path);

  return (
    <>
      <Tabs
        label="Sections"
        items={[
          { to: "/", name: "List", also: /^\/items/ },
          { to: "/broken", name: "Broken" },
        ]}
      />
      {path === "/broken" ? <Broken /> : one === null ? <List /> : <One id={Number(one[1])} />}
      <Add />
    </>
  );
}
