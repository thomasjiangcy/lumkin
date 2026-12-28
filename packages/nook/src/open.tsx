import * as preact from "preact";
import * as hooks from "preact/hooks";
import * as jsx from "preact/jsx-runtime";

import { broke, connect, followRoute } from "./bridge.ts";
import { type Icons, setIcons } from "./icon.tsx";
import * as nook from "./nook.ts";
import { Undo } from "./undo.tsx";
import { setWords, type Words, words } from "./words.ts";

const modules = new Map<string, unknown>([
  ["preact", preact],
  ["preact/hooks", hooks],
  ["preact/jsx-runtime", jsx],
  ["nook", nook],
]);

const load = (name: string) => {
  if (!modules.has(name)) {
    throw new Error(`There's no module called ${name}.`);
  }
  return modules.get(name);
};

class Boundary extends preact.Component<
  { children: preact.ComponentChildren },
  { broken: boolean }
> {
  override state = { broken: false };

  unfollow = () => {};

  override componentDidMount() {
    this.unfollow = followRoute(() => this.setState({ broken: false }));
  }

  override componentWillUnmount() {
    this.unfollow();
  }

  override componentDidCatch(error: unknown) {
    this.setState({ broken: true });
    broke(error);
  }

  override render() {
    return this.state.broken ? (
      <main>
        <div class="empty">
          <p>{words().broke}</p>
          <button type="button" onClick={() => this.setState({ broken: false })}>
            {words().retry}
          </button>
        </div>
      </main>
    ) : (
      this.props.children
    );
  }
}

type Page = { default?: preact.ComponentType };

export const open = ({
  icons,
  words: chosen,
  page,
}: {
  icons: Icons;
  words: Words;
  page: (load: (name: string) => unknown, exports: Page) => void;
}) => {
  setIcons(icons);
  setWords(chosen);

  const exported: Page = {};
  const unfollow = followRoute(() => {
    const App = exported.default;

    unfollow();
    if (App !== undefined) {
      preact.render(
        <>
          <Boundary>
            <App />
          </Boundary>
          <Undo />
        </>,
        document.body,
      );
    }
  });

  connect();
  page(load, exported);
};
