---
name: designing-nooks
description: How a nook looks, reads and feels to use
---

# Its own look

Lumkin's base style is already on the page and already looks finished: spacing, type sizes, lists, forms, dialogs, dark mode. Start with plain elements and the classes below and no CSS at all. What you add is what makes this nook itself.

look.json decides most of it:

```json
{
  "subject": "the real things around it, such as seed packets, soil, a windowsill",
  "signature": "the one thing people would remember, which also shows the answer",
  "avoid": "what anyone would get for this by default",
  "colour": "#2f6b4f",
  "second": "#e0a030",
  "paper": "tinted",
  "type": "bookish",
  "corners": "soft"
}
```

- colour is the one main colour. You're given three to choose from with a new nook: take the one that a real thing in the subject has. If they said anything about the look, put it in "asked", and that decides instead. second is for drawings and tags, and sits well away from it. Every other colour is worked out from these for light and dark, and can always be read.
- paper, from the two you're given: plain, tinted or bold (the whole page takes the colour).
- type, from the two you're given: clean, friendly (rounded), bookish (serif headings), bold (heavy headings), sporty (narrow), playful, precise (monospaced headings), heritage (old serif).
- corners, from the two you're given: soft, round or sharp.

The signature is where the effort goes: a drawing in inline SVG made from their data, large, near the top. Draw it from simple solid shapes with var(--accent), var(--second), var(--tint), var(--second-tint) and var(--ink), few lines and no outlines around everything. One is enough, and everything around it stays quiet. Rows can carry a small version of it in before.

Classes that are ready:

- .hero is a coloured panel for the answer, .answer is the big number or few words in it, .meta is small quiet text anywhere.
- .bar puts a heading on the left and one quiet or icon-only button on the right. section holds a heading and what belongs to it.
- .rows with Row, .card for text or a drawing, .tag for a small label, .wrap for things side by side, .pair for two short fields.
- button is a soft button. Add .primary (one on a screen), .quiet, .danger, .icon-only (with an aria-label), or .add, which floats at the bottom right for the thing they do most.
- .choices on a fieldset turns radio or checkbox labels into buttons.

In page.css:

- Use the variables: --bg, --surface, --recessed, --line, --ink, --ink-2, --accent, --on-accent, --tint, --on-tint, --second, --second-tint, --on-second, --hero, --on-hero, --danger, --corner, --corner-control, --display and --sans.
- Leave the spacing, sizes, buttons, rows and fields as they are. Space comes from main and section, so don't add margins to make room.
- Don't box everything. A list is one panel, not a card for each item, and a card never holds another.

# Few words

Lumkin shows the nook's name in a bar above the page, so don't repeat it. People glance at this, they don't read it.

- The first screen on a phone has at most about 40 words with a full list, numbers included. Say the answer once, in a few words.
- Show instead of telling: length, position, size, fill and colour carry amounts, ratings, streaks and time. A chart or drawing gets the few labels it needs to be understood, no sentence describing it, and an aria-label that does.
- Drawings tell the truth: a full bar means all of it, so give amounts a scale from nothing to the most possible. If people need a key to read it, choose a simpler drawing. When two things are level, say both.
- A row is a name and one fact, and rows can be told apart. If the name is optional, show the date or whatever differs. Everything else is there when it's opened.
- No introductions, explanations, tips, disclaimers or "logged so far" counts. If something could truly mislead without a caution, it's a few words where it matters.
- No text smaller than 13 pixels.
- Buttons are one or two words, or a plus with an aria-label. Labels are one or two words. Use a unit once, not on every number.
- Then take out half of what's left, and check it can still be understood.

# Making it feel good

- The first screen shows the answer, and everything else is a step away.
- Rows show things, they don't hold forms. Tap a row to open it, and edit there. If a row has something else to do, it's one icon button.
- A screen for one thing starts with its name as h1 in a .bar, with edit as an icon. Removing it is inside editing.
- Say things the way people do: "today", "Fri 2 Jan", "3 days late", "1 plant", "2 plants". Never show 2026-12-28.
- Squint at the screen: one thing should clearly win, and it's the answer. If everything is bold or in its own box, nothing wins.
- With nothing in it yet, one line says what to add first, with the button to do it.
- Adding is quick: sensible defaults, the right keyboard (inputmode, type), Enter saves. What was added appears where they're looking.
- Let people undo instead of asking if they're sure. Never lose anything without a way back.
- Nothing jumps. A message that comes and goes has its space kept or sits over the page, a button keeps its width when its label changes, and update only what changed: keep the scroll position, and never redraw something being typed in or a dialog that's open.
- Buttons say what they do: "Add", not "Submit" or "OK", and can't be taken for how things are now: "Mark returned", not "Returned".
- If the answer needs something to be written down, ask for it where they already are, not on another screen they could miss. One form never loses what was put in because they tapped something else in it.
- Search finds everything people can see, tags included.
- Check a form when it's saved, not while someone types. Say each problem beside its field in words they'd use, keep what they typed, and clear it once it's fixed. Never show a raw error. Turn the button off while it saves, so two taps save once.
- Everything works by touch and keyboard: nothing appears only on hover.
- Things done many times a day don't animate. When something does move, it's to show where it came from or went: transform and opacity only, 150 to 250ms, var(--ease).
- It has to hold up at 320 pixels wide, with very long names, one item, and hundreds.
