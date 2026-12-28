import type { ComponentChildren, JSX } from "preact";

type Functions = typeof import("nook/functions");
type Name = {
  [K in keyof Functions]: Functions[K] extends NookFunction<any, any> ? K : never;
}[keyof Functions];
type Input<K extends Name> = Functions[K] extends NookFunction<infer I, any> ? I : never;
type Sent<T> = T extends undefined | void ? null : T;
type Output<K extends Name> =
  Functions[K] extends NookFunction<any, infer O> ? Sent<Awaited<O>> : never;
type Arguments<K extends Name> = {} extends Input<K> ? [input?: Input<K>] : [input: Input<K>];

export declare function useQuery<K extends Name>(
  name: K,
  ...input: Arguments<K>
): Output<K> | undefined;
export declare function call<K extends Name>(name: K, ...input: Arguments<K>): Promise<Output<K>>;
export declare function useRoute(): string;
export declare function go(path: string): void;
export declare function showUndo(text: string, undo?: () => unknown): void;

export declare function Dialog(props: {
  open: boolean;
  onClose: () => void;
  label: string;
  children?: ComponentChildren;
  class?: string;
}): JSX.Element;

export declare function Form(props: {
  check?: (values: Record<string, string>) => Record<string, string | undefined | false>;
  save: (values: Record<string, string>) => unknown;
  children?: ComponentChildren;
  class?: string;
}): JSX.Element;

export declare function Field(props: {
  label: string;
  name: string;
  children: ComponentChildren;
}): JSX.Element;

export declare function Icon(props: {
  name: IconName;
  class?: string;
  label?: string;
}): JSX.Element;

export declare function Tabs(props: {
  items: { to: string; name: string; also?: RegExp }[];
  label?: string;
}): JSX.Element;

export declare function Row(props: {
  title: ComponentChildren;
  note?: ComponentChildren;
  side?: ComponentChildren;
  before?: ComponentChildren;
  does?: ComponentChildren;
  onOpen?: () => void;
  ticked?: boolean;
  onTick?: (ticked: boolean) => unknown;
  class?: string;
  key?: string | number;
}): JSX.Element;

export declare function Empty(props: { children: ComponentChildren }): JSX.Element;
