const held = "held";
const settles = 50;

export const travel = () => {
  let releasing: ReturnType<typeof setTimeout> | undefined;
  const isHeld = () => history.state === held;

  return {
    go: (address: string) => {
      clearTimeout(releasing);
      if (isHeld()) {
        history.replaceState("in-nook", "", address);
      } else {
        history.pushState("in-nook", "", address);
      }
    },
    hold: () => {
      clearTimeout(releasing);
      if (!isHeld()) {
        history.pushState(held, "");
      }
    },
    release: () => {
      clearTimeout(releasing);
      releasing = setTimeout(() => {
        if (isHeld()) {
          history.back();
        }
      }, settles);
    },
  };
};
