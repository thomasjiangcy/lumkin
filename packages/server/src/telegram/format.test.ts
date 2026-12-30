import { expect, it } from "@effect/vitest";
import { Option } from "effect";

import type { Language } from "@lumkin/words/languages.ts";
import { eventWords, headed } from "#external/markdown.ts";
import { parts, withTable } from "./format.ts";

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
        "<b>Day: Thu</b>\nTime: 9am",
      ].join("\n\n"),
      plain: [
        "Thursday",
        "I booked the 9am slot at Café Nord (https://example.com/?a=1&b=2). No x < y.",
        "• one\n• two\n   • deeper",
        "3. third\n4. fourth",
        "quoted",
        "const a = 1 < 2;",
        "Day: Thu\nTime: 9am",
      ].join("\n\n"),
    },
  ]);
});

it("writes a reply with a table as a rich message, with labelled rows to send instead", () => {
  const markdown = [
    "## Trip\nBefore *costs* & <fees\\>,\nroughly.",
    "| | Cash | OA |\n| --- | ---: | :---: |\n| **Today** | S$1,200 | S$340 |\n| After | | S$56 |",
    "3. third\n4. fourth",
    "---",
    "```ts\na < b\nc\n```",
  ].join("\n\n");

  expect(Option.getOrThrow(withTable(markdown))).toEqual({
    rich: [
      "<h2>Trip</h2>",
      "<p>Before <i>costs</i> &amp; &lt;fees&gt;,<br>roughly.</p>",
      "<table bordered striped>",
      '<tr><th align="left"></th><th align="right">Cash</th><th align="center">OA</th></tr>',
      '<tr><td align="left"><b>Today</b></td><td align="right">S$1,200</td><td align="center">S$340</td></tr>',
      '<tr><td align="left">After</td><td align="right"></td><td align="center">S$56</td></tr>',
      "</table>",
      '<ol start="3"><li><p>third</p></li><li><p>fourth</p></li></ol>',
      "<hr/>",
      '<pre><code class="language-ts">a &lt; b\nc</code></pre>',
    ].join(""),
    instead: [
      {
        html: expect.stringContaining(
          "<b><b>Today</b></b>\nCash: S$1,200\nOA: S$340\n\n<b>After</b>\nOA: S$56",
        ),
        plain: expect.stringContaining("Today\nCash: S$1,200\nOA: S$340\n\nAfter\nOA: S$56"),
      },
    ],
  });
});

it("finds a table inside a list or a quote, and none in text that only has pipes", () => {
  const table = ["| a | b |", "| --- | --- |", "| 1 | 2 |"];

  expect(Option.isSome(withTable(`- ${table.join("\n  ")}`))).toBe(true);
  expect(Option.isSome(withTable(table.map((line) => `> ${line}`).join("\n")))).toBe(true);
  expect(Option.isNone(withTable("this | that"))).toBe(true);
  expect(Option.isNone(withTable(`\`\`\`\n${table.join("\n")}\n\`\`\``))).toBe(true);
  expect(Option.isNone(withTable("| a | b |\n| 1 | 2 |"))).toBe(true);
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

it("leaves an email address as it was written, for Telegram to link", () => {
  expect(parts("**Send to** cy@example.com, or [write](mailto:cy@example.com)")).toEqual([
    {
      html: '<b>Send to</b> cy@example.com, or <a href="mailto:cy@example.com">write</a>',
      plain: "Send to cy@example.com, or write (mailto:cy@example.com)",
    },
  ]);
});

const nooks = [
  { name: "Soup & bread", opens: "Open Soup & bread", url: "https://lumkin.test/nooks/7" },
];

const beside = (markdown: string) =>
  parts(markdown, nooks).map(({ withButtons }) => withButtons ?? "as it is");

it("takes links to nooks out of the words, to put them on buttons", () => {
  const [soup] = nooks.map(({ name, opens, url }) => ({ name, text: opens, url }));

  expect(beside("It's **ready**.\n\n[Open it](https://lumkin.test/nooks/7)")).toEqual([
    { html: "It's <b>ready</b>.", links: [soup] },
  ]);
  expect(
    beside("Your [list](https://lumkin.test/nooks/7), at https://lumkin.test/nooks/7"),
  ).toEqual([{ html: "Your list, at Soup &amp; bread", links: [soup] }]);
  expect(beside("https://lumkin.test/nooks/7")).toEqual([{ html: "", links: [soup] }]);
  expect(beside("- Try [Leek soup](https://lumkin.test/nooks/7/recipes/2?by=day)")).toEqual([
    {
      html: "• Try Leek soup",
      links: [{ ...soup, text: "Leek soup", url: "https://lumkin.test/nooks/7/recipes/2?by=day" }],
    },
  ]);
  for (const other of ["nooks/77", "nooks/8", "asks/7"]) {
    expect(beside(`[Look](https://lumkin.test/${other})`)).toEqual(["as it is"]);
  }
});

it("puts each button with the words it belongs to, and keeps the link for when it can't", () => {
  const paragraph = "word ".repeat(700).trim();
  const split = parts(
    [paragraph, "[Soup](https://lumkin.test/nooks/7)", paragraph].join("\n\n"),
    nooks,
  );

  expect(split.map(({ withButtons }) => withButtons?.html)).toEqual([paragraph, undefined]);
  expect(split[0]?.html).toBe(`${paragraph}\n\n<a href="https://lumkin.test/nooks/7">Soup</a>`);
});

it("takes links to nooks out of tables too", () => {
  const table = "| What |\n| --- |\n| [Soup](https://lumkin.test/nooks/7) |";
  const { rich, withButtons } = Option.getOrThrow(withTable(table, nooks));

  expect(rich).toContain('<a href="https://lumkin.test/nooks/7">Soup</a>');
  expect(withButtons?.html).toContain('<td align="left">Soup</td>');
  expect(withButtons?.links).toHaveLength(1);
});

it("tags people by their account, except inside code and links", () => {
  const tags = [
    { written: "@Ana", account: "7" },
    { written: "@Ana & Lim", account: "8" },
  ];
  const [part] = parts("**@Ana** and @Ana & Lim, not `@Ana`, @Anabel or me@Ana", [], tags);

  expect(part?.html).toBe(
    '<b><a href="tg://user?id=7">@Ana</a></b> and <a href="tg://user?id=8">@Ana &amp; Lim</a>, not <code>@Ana</code>, @Anabel or me@Ana',
  );
  expect(part?.plain).toBe("@Ana and @Ana & Lim, not @Ana, @Anabel or me@Ana");
});
