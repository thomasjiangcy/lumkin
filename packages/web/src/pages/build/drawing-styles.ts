const pencil = `
  --sans: "Shantell Sans", "Chalkboard SE", "Comic Neue", "Instrument Sans", sans-serif;
  --serif: var(--sans);
  --bg: #fdfcf8; --surface: #ffffff; --recessed: #faf8f2; --recessed-2: #efece3; --line: #a9a79f;
  --ink: #3b3a36; --ink-2: #6b6962; --placeholder: #6b6962; --accent: #5b5953; --on-accent: #ffffff;
  --flame: #d5d1c5; --flame-heart: #f4f1e8; --flame-eye: #5b5953; --warm: #c9c5b9; --danger: #6b6962;
  --lift: #00000000; --screen: #f1eee4; --screen-ink: #3b3a36; --raised: 0 0 0 1.5px #a9a79f;
`;

const real = `
  --sans: "Instrument Sans", system-ui, sans-serif;
  --serif: "Instrument Serif", georgia, serif;
  --bg: #dbe8ef; --surface: #f7fafb; --recessed: #eaf2f6; --recessed-2: #e3edf3; --line: #c5d6df;
  --ink: #2f4157; --ink-2: #4f6379; --placeholder: #5a6e83; --accent: #2f4157; --on-accent: #f7fafb;
  --flame: #d9714d; --flame-heart: #f3c27a; --flame-eye: #3b2a25; --warm: #e58f6e; --danger: #a4452f;
  --lift: #1e324b24; --screen: #161b26; --screen-ink: #d8dde8;
  --raised: inset 0 1px 0 #ffffffe6, inset 0 0 0 1px #c5d6dfb3, 0 1px 0 #1e324b29, 0 2px 5px -1px #1e324b24;
`;

export const drawingStyles = `
  :host { all: initial; display: block; position: absolute; inset: 0; contain: strict; color-scheme: light; }
  .drawing {
    --mono: ui-monospace, "SF Mono", menlo, consolas, monospace;
    container-type: inline-size; box-sizing: border-box; height: 100%; overflow: auto;
    overscroll-behavior: contain; background: var(--bg); color: var(--ink);
    font: 400 16px/1.5 var(--sans); -webkit-font-smoothing: antialiased;
  }
  .drawing.sketch { ${pencil} }
  .drawing.mockup { ${real} }
  *, ::before, ::after { box-sizing: border-box; }
  h1, h2, h3, p, ul, ol, pre { overflow-wrap: anywhere; }
  button, input, textarea, select { font: inherit; color: inherit; }
  button { cursor: pointer; }
  img, svg { max-width: 100%; }
  [id] { scroll-margin: 96px; }
  [data-changed] { animation: changed 2.4s cubic-bezier(0.22, 0.9, 0.3, 1); }
  [data-picked] { outline: 2px solid var(--warm); outline-offset: 3px; border-radius: 6px; }
  @media (hover: hover) { [id]:hover:not(:has([id]:hover)) { outline: 1px dashed var(--line); outline-offset: 3px; } }
  [data-picked]:hover:not(:has([id]:hover)) { outline: 2px solid var(--warm); }
  @keyframes changed { from { box-shadow: 0 0 0 6px var(--warm); } to { box-shadow: 0 0 0 6px transparent; } }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;
