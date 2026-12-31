import libheif from "libheif-js/wasm-bundle.js";

export const pixelsIn = async (heic: Uint8Array) => {
  const images = new libheif.HeifDecoder().decode(heic);
  const image = images.find((each) => each.is_primary()) ?? images[0];

  if (image === undefined) {
    throw new Error("There's no picture in it");
  }
  const width = image.get_width();
  const height = image.get_height();
  const data = new Uint8ClampedArray(width * height * 4);
  const drawn = await new Promise((resolve) => image.display({ data, width, height }, resolve));

  if (drawn === null) {
    throw new Error("It can't be drawn");
  }

  return { data, width, height };
};
