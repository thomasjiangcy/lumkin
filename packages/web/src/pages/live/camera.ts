export type Size = { readonly width: number; readonly height: number };
export type Place = { readonly x: number; readonly y: number };
export type Camera = Place & { readonly scale: number };

const narrow = 700;
const wide = 900;
const edgeWhenWide = 48;
const upClose = 0.62;
const closest = 1.6;
const barelyCloser = 1.05;

const held = (at: number, room: number, size: number) =>
  size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, at));

export const placed = (room: Size, screen: Size, { scale, x, y }: Camera): Camera => ({
  scale,
  x: held(x, room.width, screen.width * scale),
  y: held(y, room.height, screen.height * scale),
});

export const wholeScale = (room: Size, screen: Size) => {
  const edge = room.width > wide ? edgeWhenWide : 0;

  return Math.min((room.width - edge) / screen.width, (room.height - edge) / screen.height);
};

export const closeScale = (room: Size, screen: Size) =>
  room.width < narrow ? Math.max(upClose, wholeScale(room, screen)) : wholeScale(room, screen);

export const isCloser = (scale: number, than: number) => scale > than * barelyCloser;

export const whole = (room: Size, screen: Size) =>
  placed(room, screen, { scale: wholeScale(room, screen), x: 0, y: 0 });

export const around = (room: Size, screen: Size, { x, y }: Place) => {
  const scale = closeScale(room, screen);

  return placed(room, screen, {
    scale,
    x: room.width / 2 - x * scale,
    y: room.height / 2 - y * scale,
  });
};

export const moved = (
  room: Size,
  screen: Size,
  from: Camera,
  {
    scale: wanted,
    at,
    to = at,
  }: { readonly scale: number; readonly at: Place; readonly to?: Place },
) => {
  const scale = Math.min(closest, Math.max(wholeScale(room, screen), wanted));

  return placed(room, screen, {
    scale,
    x: to.x - ((at.x - from.x) / from.scale) * scale,
    y: to.y - ((at.y - from.y) / from.scale) * scale,
  });
};

const roomBelow = 24;

export const filled = (room: Size, screen: Size, typingAbove: number | null): Camera => {
  const scale =
    typingAbove === null
      ? Math.min(room.width / screen.width, room.height / screen.height)
      : room.width / screen.width;
  const furthest = Math.max(0, screen.height * scale - room.height);
  const wanted = typingAbove === null ? 0 : typingAbove * scale + roomBelow - room.height;

  return {
    scale,
    x: Math.max(0, (room.width - screen.width * scale) / 2),
    y: 0 - Math.min(furthest, Math.max(0, wanted)),
  };
};
