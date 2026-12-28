import { expect, it } from "@effect/vitest";

import type { Language } from "@lumkin/words/languages.ts";
import { eventWords, headed, parts } from "./format.ts";

it("turns Markdown into Telegram's HTML, with a plain copy", () => {
  const markdown = [
    "## Thursday",
    "I **booked** the *9am* slot at [Café Nord](https://example.com/?a=1&b=2). ~~No~~ `x < y`.",
    "- one\n- two\n  - deeper",
    "3. third\n4. fourth",
    "> quoted",
    "```ts\nconst a = 1 < 2;\n```",
    "| Day | Time |\n| --- | --- |\n| Thu | 9am |",
  ].join("\n\n");

  expect(parts(markdown)).toEqual([
    {
      html: [
        "<b>Thursday</b>",
        'I <b>booked</b> the <i>9am</i> slot at <a href="https://example.com/?a=1&amp;b=2">Café Nord</a>. <s>No</s> <code>x &lt; y</code>.',
        "• one\n• two\n   • deeper",
        "3. third\n4. fourth",
        "<blockquote>quoted</blockquote>",
        '<pre><code class="language-ts">const a = 1 &lt; 2;</code></pre>',
        "<b>Day | Time</b>\nThu | 9am",
      ].join("\n\n"),
      plain: [
        "Thursday",
        "I booked the 9am slot at Café Nord (https://example.com/?a=1&b=2). No x < y.",
        "• one\n• two\n   • deeper",
        "3. third\n4. fourth",
        "quoted",
        "const a = 1 < 2;",
        "Day | Time\nThu | 9am",
      ].join("\n\n"),
    },
  ]);
});

it("splits a long reply between paragraphs, and a long paragraph between lines", () => {
  const paragraph = "word ".repeat(300).trim();
  const split = parts([paragraph, paragraph, paragraph].join("\n\n"));

  expect(split.map(({ plain }) => plain)).toEqual([`${paragraph}\n\n${paragraph}`, paragraph]);

  const code = Array.from({ length: 600 }, (_, i) => `line ${i} & more`).join("\n");
  const long = parts(`\`\`\`\n${code}\n\`\`\``);

  expect(long.length).toBeGreaterThan(1);
  expect(long.every(({ html }) => html.length <= 4096)).toBe(true);
  expect(long.map(({ plain }) => plain).join("\n")).toBe(code);
  expect(long[0]?.html.startsWith("line 0 &amp; more\nline 1")).toBe(true);
});

it("sends Markdown the page can't read as it is, the way the page shows it", () => {
  expect(parts("Use <b>this</b> & **that**")).toEqual([
    { html: "Use &lt;b&gt;this&lt;/b&gt; &amp; **that**", plain: "Use <b>this</b> & **that**" },
  ]);
});

it("sends nothing for a reply with no text", () => {
  expect(parts("")).toEqual([]);
  expect(parts("  \n\n ")).toEqual([]);
});

it("heads a reminder with its event's title, whatever characters that has", () => {
  expect(parts(headed("Mum's *5_star* <b> plan", "Call **now**."))[0]?.html).toBe(
    "<b>Mum's *5_star* &lt;b&gt; plan</b>\n\nCall <b>now</b>.",
  );
});

it("words when and where an event is, in the owner's time", () => {
  const time = (local: string) =>
    Temporal.PlainDateTime.from(local).toZonedDateTime("Asia/Tokyo").epochMilliseconds;
  const words = (from: string, to: string, allDay = false, place = "", language: Language = "en") =>
    eventWords(
      language,
      { title: "x", place, from: time(from), to: time(to), allDay },
      "Asia/Tokyo",
      time("2026-12-25T09:00"),
    );

  expect(words("2026-12-25T15:00", "2026-12-25T16:00", false, "Ebisu*")).toBe(
    "15:00 to 16:00, at Ebisu\\*",
  );
  expect(words("2026-12-26T23:00", "2026-12-27T01:00")).toBe(
    "Sat 26 Dec, 23:00 to Sun 27 Dec, 01:00",
  );
  expect(words("2026-12-26T00:00", "2026-12-27T00:00", true)).toBe("Sat 26 Dec, all day");
  expect(words("2026-12-26T00:00", "2026-12-29T00:00", true)).toBe("Sat 26 Dec to Mon 28 Dec");
  expect(words("2026-12-26T23:00", "2026-12-27T01:00", false, "Ebisu", "zh-Hans")).toBe(
    "12月26日周六 23:00 至 12月27日周日 01:00，地点：Ebisu",
  );
  expect(words("2026-12-26T00:00", "2026-12-27T00:00", true, "", "zh-Hans")).toBe(
    "12月26日周六，全天",
  );
});
