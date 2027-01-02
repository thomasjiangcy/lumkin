import { Mount } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schedule, Schema, Stream } from "effect";

const near = 24;
const ease = "cubic-bezier(0.22, 0.9, 0.3, 1)";

export const Counting = Mount.makeStream("Counting", {}, () =>
  Stream.fromSchedule(Schedule.spaced("1 second")).pipe(Stream.map((count) => count + 1)),
);

export const NearEarlier = Mount.makeStream("NearEarlier", {}, (element: HTMLElement) =>
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries.some(({ isIntersecting }) => isIntersecting)) {
              Queue.offerUnsafe(queue, undefined);
            }
          },
          { root: element.closest(".scroller"), rootMargin: "150% 0px 0px" },
        );
        observer.observe(element);
        return observer;
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ),
  ),
);

export const FollowLatest = Mount.makeStream(
  "FollowLatest",
  { args: { sent: Schema.NullOr(Schema.String), unread: Schema.NullOr(Schema.String) } },
  (scroller: HTMLElement, _args, changes) =>
    Stream.callback<boolean>(
      Effect.fnUntraced(function* (queue) {
        const column = scroller.querySelector<HTMLElement>(":scope > .column");
        if (column === null) {
          return;
        }
        const still = matchMedia("(prefers-reduced-motion: reduce)");
        const topOf = (element: HTMLElement) =>
          scroller.scrollTop +
          element.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top;
        const end = () => scroller.scrollHeight - scroller.clientHeight;
        const above = () => parseFloat(getComputedStyle(scroller).scrollPaddingTop);
        const startOf = (element: HTMLElement) => Math.max(0, topOf(element) - above());
        let followedTo = end();
        const distance = () => Math.min(followedTo, end()) - scroller.scrollTop;
        const replyStart = () => {
          const last = lastExchange();
          const yours = last?.querySelectorAll<HTMLElement>(":scope > .you");
          const start =
            yours === undefined || yours.length === 0
              ? last?.firstElementChild
              : yours[yours.length - 1]?.nextElementSibling;
          return start instanceof HTMLElement ? start : null;
        };

        let stuck = true;
        const stick = (next: boolean) => {
          stuck = next;
          scroller.style.overflowAnchor = next ? "none" : "auto";
        };
        let atLatest = true;
        let held: number | null = null;
        let sent: string | null = null;
        let unread: string | null = null;
        let placing = false;
        let toggled: {
          readonly message: Element;
          readonly still: Element;
          readonly top: number;
          readonly folds: boolean;
        } | null = null;
        const firstMessage = () =>
          column.querySelector<HTMLElement>(":scope > .exchange > :not(.day, .new-rule)");
        const placeOf = (element: HTMLElement | null) =>
          element === null
            ? { inView: 0, inThread: 0 }
            : { inView: element.getBoundingClientRect().top, inThread: topOf(element) };
        const lastExchange = () => {
          const exchanges = column.querySelectorAll<HTMLElement>(":scope > .exchange");

          return exchanges[exchanges.length - 1] ?? null;
        };
        let first = firstMessage();
        let was = placeOf(first);
        let last = lastExchange();
        let lastWas = placeOf(last);

        const remember = () => {
          first = firstMessage();
          was = placeOf(first);
          last = lastExchange();
          lastWas = placeOf(last);
        };
        const isEarlier = (node: Node) =>
          first !== null &&
          first.isConnected &&
          (node.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        const keepPlace = () => {
          const [still, before] = first?.isConnected === true ? [first, was] : [last, lastWas];

          if (still?.isConnected === true && first !== firstMessage()) {
            const { inView, inThread } = placeOf(still);
            const added = inThread - before.inThread;
            followedTo += added;
            held = held === null ? null : held + added;
            scroller.scrollTop += inView - before.inView;
          }
          remember();
        };
        const report = () => {
          const now = distance() < near;
          if (now !== atLatest) {
            atLatest = now;
            Queue.offerUnsafe(queue, now);
          }
        };
        const settle = () => {
          remember();
          stick(distance() < near || (held !== null && Math.abs(scroller.scrollTop - held) < 1));
          report();
        };
        const place = () => {
          const rule = column.querySelector<HTMLElement>(":scope .new-rule");
          if (rule === null) {
            return;
          }
          placing = false;
          const top = startOf(rule);
          if (top < end()) {
            stick(false);
            held = null;
            scroller.scrollTop = top;
          }
          report();
        };
        const topInView = (element: Element) =>
          element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        const toggleFold = ({ target }: Event) => {
          const button =
            target instanceof Element
              ? target.closest(".long-words > .show-all, .letter [aria-expanded]")
              : null;
          const message = button?.closest(".you, .letter") ?? null;
          if (button === null || message === null || !scroller.contains(message)) {
            return;
          }
          const folds = button.getAttribute("aria-expanded") === "true";
          const still = folds && topInView(message) < 0 ? button : message;
          stick(false);
          held = null;
          toggled = { message, still, top: topInView(still), folds };
        };
        const keepToggled = () => {
          if (toggled === null) {
            return;
          }
          const { message, still, top, folds } = toggled;
          toggled = null;
          scroller.scrollTop += topInView(still) - top;
          if (folds) {
            scroller.scrollTop += Math.min(0, topInView(message) - above());
          }
          stick(end() - scroller.scrollTop < near);
        };
        const follow = () => {
          keepToggled();
          catchUp();
          remember();
        };
        const catchUp = () => {
          followedTo = end();
          if (placing) {
            place();
            return;
          }
          if (stuck) {
            const start = replyStart();
            const hold = start === null ? null : startOf(start);
            const readOn = hold === null || scroller.scrollTop > hold + 1;
            const top = readOn ? end() : Math.min(end(), hold);

            held = !readOn && hold < end() ? hold : null;
            if (top > scroller.scrollTop) {
              scroller.scrollTop = top;
            }
          }
          report();
        };
        const rise = (records: ReadonlyArray<MutationRecord>) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              const parent = node.parentElement;
              if (
                node instanceof HTMLElement &&
                !isEarlier(node) &&
                (parent === column || parent?.parentElement === column)
              ) {
                node.animate(
                  [
                    { opacity: 0, transform: still.matches ? "none" : "translateY(0.5rem)" },
                    { opacity: 1, transform: "none" },
                  ],
                  { duration: 420, easing: ease },
                );
              }
            }
          }
        };

        stick(true);
        scroller.scrollTop = scroller.scrollHeight;
        const resized = new ResizeObserver(follow);
        resized.observe(column);
        resized.observe(scroller);
        const arrived = new MutationObserver((records) => {
          rise(records);
          keepPlace();
        });
        arrived.observe(column, { childList: true, subtree: true });
        scroller.addEventListener("scroll", settle, { passive: true });
        window.addEventListener("click", toggleFold, { capture: true });

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            resized.disconnect();
            arrived.disconnect();
            scroller.removeEventListener("scroll", settle);
            window.removeEventListener("click", toggleFold, { capture: true });
          }),
        );

        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            if (args.sent !== null && args.sent !== sent) {
              stick(true);
              held = null;
              scroller.scrollTop = end();
            }
            sent = args.sent;
            if (args.unread !== null && args.unread !== unread) {
              placing = true;
              place();
            }
            unread = args.unread;
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

export const latest = Html.ref("latest", "div");
