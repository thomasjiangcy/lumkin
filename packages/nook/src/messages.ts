export type FromNook =
  | { readonly type: "ready" }
  | { readonly type: "call"; readonly id: number; readonly name: string; readonly input: unknown }
  | { readonly type: "go"; readonly path: string }
  | { readonly type: "hold" }
  | { readonly type: "release" }
  | { readonly type: "broke"; readonly message: string };

export type ToNook =
  | { readonly type: "route"; readonly path: string }
  | { readonly type: "returned"; readonly id: number; readonly value: unknown }
  | {
      readonly type: "refused";
      readonly id: number;
      readonly message: string;
      readonly field?: string | undefined;
    }
  | { readonly type: "changed" };
