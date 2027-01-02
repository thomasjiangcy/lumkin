import { Component, Mount } from "@effect/ui";
import { Effect } from "effect";

export const SlidesToFit = Mount.make("SlidesToFit", {}, (drawer: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      let height = drawer.offsetHeight;
      let sliding: { readonly from: number; readonly animation: Animation } | null = null;

      const observer = new ResizeObserver(() => {
        const grew = drawer.offsetHeight - height;
        const open = drawer.closest("dialog")?.open === true;

        height = drawer.offsetHeight;
        if (grew === 0 || !open || matchMedia("(prefers-reduced-motion: reduce)").matches) {
          return;
        }
        const progress = sliding?.animation.effect?.getComputedTiming().progress ?? 1;
        const from = grew + (sliding?.from ?? 0) * (1 - progress);
        const style = getComputedStyle(drawer);

        sliding?.animation.cancel();
        sliding = {
          from,
          animation: drawer.animate(
            [{ transform: `translateY(${from}px)` }, { transform: "translateY(0)" }],
            {
              duration: parseFloat(style.getPropertyValue("--time-arrive")),
              easing: style.getPropertyValue("--ease-drawer"),
              composite: "add",
            },
          ),
        };
      });

      observer.observe(drawer, { box: "border-box" });
      return observer;
    }),
    (observer) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.as(Component.noop)),
);
