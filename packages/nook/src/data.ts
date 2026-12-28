import { useEffect, useState } from "preact/hooks";

import { call, currentRoute, followChanges, followRoute } from "./bridge.ts";

const seen = new Map<string, unknown>();

export const useQuery = (name: string, input: unknown = {}) => {
  const asked = JSON.stringify(input);
  const key = `${name} ${asked}`;
  const [, redraw] = useState(0);
  const [failed, fail] = useState<{ readonly key: string; readonly error: unknown }>();

  useEffect(() => {
    let latest = 0;
    const load = () => {
      const turn = ++latest;

      call(name, JSON.parse(asked)).then(
        (value) => {
          if (turn !== latest) {
            return;
          }
          if (!seen.has(key) || JSON.stringify(seen.get(key)) !== JSON.stringify(value)) {
            seen.set(key, value);
          }
          redraw((times) => times + 1);
        },
        (error: unknown) => {
          if (turn === latest && !seen.has(key)) {
            fail({ key, error });
          }
        },
      );
    };
    const unfollow = followChanges(load);
    load();

    return () => {
      latest = -1;
      unfollow();
    };
  }, [name, asked, key]);

  if (failed?.key === key && !seen.has(key)) {
    throw failed.error;
  }

  return seen.get(key);
};

export const useRoute = () => {
  const [path, setPath] = useState(currentRoute);

  useEffect(() => {
    setPath(currentRoute());

    return followRoute(setPath);
  }, []);

  return path;
};
