import { type ComponentChildren, createContext, type TargetedSubmitEvent } from "preact";
import { useContext, useEffect, useId, useRef, useState } from "preact/hooks";

import { fieldOf, messageOf } from "./bridge.ts";

type Values = Record<string, string>;
type Found = Record<string, string | undefined | false>;

const wholeForm = "";
const Problems = createContext<Values>({});

const valuesOf = (form: HTMLFormElement) => {
  const names = [...form.elements].flatMap((element) =>
    "name" in element && typeof element.name === "string" && element.name !== ""
      ? [element.name]
      : [],
  );
  const data = new FormData(form);

  return Object.fromEntries(
    names.map((name) => [
      name,
      data
        .getAll(name)
        .map((value) => (typeof value === "string" ? value.trim() : value.name))
        .join(","),
    ]),
  );
};

const focusOn = (form: HTMLFormElement, name: string) => {
  const found = form.elements.namedItem(name);
  const element = found instanceof RadioNodeList ? found[0] : found;

  if (element instanceof HTMLElement) {
    element.focus();
  }
};

export const Form = ({
  check,
  save,
  children,
  class: more,
}: {
  check?: (values: Values) => Found;
  save: (values: Values) => unknown;
  children?: ComponentChildren;
  class?: string;
}) => {
  const saving = useRef(false);
  const [problems, setProblems] = useState<Values>({});
  const said = useRef<HTMLParagraphElement>(null);
  const whole = problems[wholeForm];

  useEffect(() => said.current?.scrollIntoView({ block: "nearest" }), [whole]);

  const submit = async (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;

    if (saving.current) {
      return;
    }
    const values = valuesOf(form);
    const point = (found: ReadonlyArray<readonly [name: string, problem: string]>) => {
      setProblems(
        Object.fromEntries(
          found.map(([name, problem]) => [name in values ? name : wholeForm, problem]),
        ),
      );
      focusOn(form, found[0]?.[0] ?? wholeForm);
    };
    const found = Object.entries(check?.(values) ?? {}).flatMap(([name, problem]) =>
      typeof problem === "string" && problem !== "" ? [[name, problem] as const] : [],
    );

    if (found.length > 0) {
      return point(found);
    }
    setProblems({});

    const focused = document.activeElement;
    const buttons = [...form.querySelectorAll<HTMLButtonElement>("button:not([type=button])")];
    const hold = (held: boolean) => {
      saving.current = held;
      buttons.forEach((button) => {
        button.disabled = held;
      });
    };

    hold(true);
    try {
      await save(values);
    } catch (error) {
      point([[fieldOf(error) ?? wholeForm, messageOf(error)]]);
    } finally {
      hold(false);
      if (focused instanceof HTMLElement && document.activeElement === document.body) {
        focused.focus();
      }
    }
  };

  return (
    <Problems.Provider value={problems}>
      <form
        noValidate
        class={more}
        onSubmit={submit}
        onInput={({ target }) => {
          const name = target instanceof Element ? target.getAttribute("name") : null;

          setProblems((all) =>
            Object.fromEntries(
              Object.entries(all).filter(([each]) => each !== name && each !== wholeForm),
            ),
          );
        }}
      >
        {children}
        {whole === undefined ? null : (
          <p class="error" role="alert" ref={said}>
            {whole}
          </p>
        )}
      </form>
    </Problems.Provider>
  );
};

export const Field = ({
  label,
  name,
  children,
}: {
  label: string;
  name: string;
  children: ComponentChildren;
}) => {
  const problem = useContext(Problems)[name];
  const box = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<string>();
  const [several, setSeveral] = useState(false);
  const id = useId();

  useEffect(() => {
    const input = box.current?.querySelector("input,select,textarea");

    if (input === null || input === undefined) {
      return;
    }
    input.id ||= `${id}-input`;
    setLabels(input.id);
    setSeveral((box.current?.querySelectorAll("input").length ?? 0) > 1);

    if (problem === undefined) {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    } else {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", `${id}-problem`);
    }
  });

  return (
    <div
      class="field"
      ref={box}
      {...(several ? { role: "group", "aria-labelledby": `${id}-label` } : {})}
    >
      {several ? (
        <span class="label" id={`${id}-label`}>
          {label}
        </span>
      ) : (
        <label for={labels}>{label}</label>
      )}
      {children}
      {problem === undefined ? null : (
        <span class="error" id={`${id}-problem`} role="alert">
          {problem}
        </span>
      )}
    </div>
  );
};
