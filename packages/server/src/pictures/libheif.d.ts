declare module "libheif-js/wasm-bundle.js" {
  type Pixels = {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
  };

  type Image = {
    readonly is_primary: () => boolean;
    readonly get_width: () => number;
    readonly get_height: () => number;
    readonly display: (into: Pixels, done: (drawn: Pixels | null) => void) => void;
  };

  const libheif: {
    readonly HeifDecoder: new () => { readonly decode: (file: Uint8Array) => ReadonlyArray<Image> };
  };

  export default libheif;
}
