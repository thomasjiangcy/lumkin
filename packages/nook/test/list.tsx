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
              onTick={(done) => void call("tick", { id, done })}
              does={
                <button type="button" class="quiet" onClick={() => go(`/items/${id}`)}>
                  Open
                </button>
              }
            />
          ))}
        </ul>
      )}
      <Add />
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
    </>
  );
}
