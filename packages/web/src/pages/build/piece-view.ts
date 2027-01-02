import { ArrowUp, Square, X } from "lucide";
import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import { LumkinApi } from "@lumkin/api";
import { Id } from "@lumkin/api/ids.ts";
import { Front, type Piece, Spot } from "@lumkin/api/work.ts";

import { Icon } from "#components/icons.ts";
import { ReadPiece } from "#queries/read-work.ts";
import { Inside } from "./inside.ts";
import { ShowDrawing } from "./show-drawing.ts";
import { countsOf, doingWords, type Face, labelOf, words } from "./words.ts";

export const saying = Html.ref("saying", "textarea");

const Site = Schema.Union([
  Schema.TaggedStruct("Opened", { version: Schema.Int, address: Schema.String }),
  Schema.TaggedStruct("Failed", { version: Schema.Int, message: Schema.String }),
]);

export const PieceViewMessage = UiSchema.TaggedEnum({
  ReadWork: {},
  Typed: { text: Schema.String },
  Pressed: { spot: Spot },
  Unpicked: {},
  Said: {},
  SaidThis: { text: Schema.String },
  Sent: { text: Schema.String, sent: Schema.Boolean },
  Stopped: {},
  Dismissed: {},
  Faced: { face: Front },
  Looked: { look: Schema.NullOr(Schema.String) },
  OpenedSide: { open: Schema.Boolean },
  LookedInside: { open: Schema.Boolean },
  WentBack: {},
  FoundSite: { site: Site },
  StillThere: {},
  OpenedPullRequest: { version: Schema.Int },
  AnsweredPullRequest: { problem: Schema.NullOr(Schema.String) },
});

const PieceViewEvent = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Went: { id: Id },
});

export class SayTo extends Command.Service<SayTo>()("work/SayTo", {
  args: { id: Id, text: Schema.String, spot: Schema.NullOr(Spot) },
  success: PieceViewMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return ({ id, text, spot }) =>
        work.say({ params: { id }, payload: { text, spot, key: crypto.randomUUID() } }).pipe(
          Effect.match({
            onSuccess: () => PieceViewMessage.Sent({ text, sent: true }),
            onFailure: () => PieceViewMessage.Sent({ text, sent: false }),
          }),
        );
    }),
  );
}

export class StopWork extends Command.Service<StopWork>()("work/StopWork", {
  args: { id: Id },
  success: Schema.Void,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { threads } = yield* HttpApiClient.make(LumkinApi);

      return ({ id }) => Effect.ignore(threads.stop({ params: { id } }));
    }),
  );
}

export class OpenSite extends Command.Service<OpenSite>()("work/OpenSite", {
  args: { id: Id, version: Schema.Int },
  success: PieceViewMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return ({ id, version }) =>
        work.open({ params: { id } }).pipe(
          Effect.match({
            onSuccess: ({ address }) =>
              PieceViewMessage.FoundSite({ site: { _tag: "Opened", version, address } }),
            onFailure: (error) =>
              PieceViewMessage.FoundSite({
                site: {
                  _tag: "Failed",
                  version,
                  message: error._tag === "NotStarted" ? error.message : words.failed,
                },
              }),
          }),
        );
    }),
  );
}

export class OpenPullRequest extends Command.Service<OpenPullRequest>()("work/OpenPullRequest", {
  args: { id: Id, version: Schema.Int },
  success: PieceViewMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return ({ id, version }) =>
        work.openPullRequest({ params: { id }, payload: { version } }).pipe(
          Effect.match({
            onSuccess: () => PieceViewMessage.AnsweredPullRequest({ problem: null }),
            onFailure: (error) =>
              PieceViewMessage.AnsweredPullRequest({
                problem: error._tag === "NotOpened" ? error.message : words.failed,
              }),
          }),
        );
    }),
  );
}

type Asking = { readonly version: number; readonly problem: string | null };

type H = Html.H<typeof PieceViewMessage.Type>;
type Found = typeof Piece.Type;

const facesOf = ({ drawing, ran }: Found): ReadonlyArray<Face> => [
  "notes",
  ...(drawing === null ? [] : ["drawing" as const]),
  ...(ran === null ? [] : ["running" as const]),
];

const nameOfFace = (face: Face, { drawing }: Found) =>
  face === "running"
    ? words.now
    : face === "notes"
      ? words.notes
      : drawing?.look === "sketch"
        ? "Sketch"
        : drawing?.shows === "screen"
          ? "Mockup"
          : "Drawing";

const Lines = (h: H, title: string, lines: ReadonlyArray<string>, kind = "") =>
  lines.length > 0 &&
  h.section
    .key(title)
    .class(kind)
    .children(
      h.h2.children(title),
      h.ul.children(...lines.map((line) => h.li.key(line).children(line))),
    );

const Questions = (h: H, { open }: Found) =>
  open.length > 0 &&
  h.section.key("open").children(
    h.h2.children(words.open),
    h.ul.children(
      ...open.map(({ id, text }) =>
        h.li.key(String(id)).children(
          h.button
            .attrs({ type: "button" })
            .on("click", PieceViewMessage.Pressed({ spot: { id: `question-${id}`, words: text } }))
            .children(text),
        ),
      ),
    ),
  );

const Notes = (h: H, piece: Found) =>
  h.article
    .key("notes")
    .class("notes")
    .children(
      h.h1.children(piece.purpose),
      piece.notes.length > 0 &&
        h.ul.class("noted").children(...piece.notes.map((note) => h.li.key(note).children(note))),
      Lines(h, words.decided, piece.decided),
      Questions(h, piece),
    );

const Running = (h: H, { ran }: Found, site: typeof Site.Type | null) => {
  if (ran === null) {
    return null;
  }
  if (ran.output !== null) {
    return h.div
      .key(`output-${ran.version}`)
      .class("printed")
      .attrs({ tabindex: "0", "data-theme": "dark" })
      .children(
        h.p.children(`$ ${ran.command}`),
        h.pre.children(ran.output === "" ? words.nothingPrinted : ran.output),
      );
  }
  if (site === null || site.version !== ran.version) {
    return h.p.key("starting").class("instead").attr("role", "status").children(words.starting);
  }
  return site._tag === "Failed"
    ? h.div
        .key("failed")
        .class("instead")
        .attr("role", "alert")
        .children(
          h.pre.children(site.message),
          h.button
            .class("button")
            .attr("type", "button")
            .on("click", PieceViewMessage.StillThere())
            .children(words.again),
        )
    : h.iframe.key(`site-${ran.version}`).attrs({
        title: words.now,
        src: site.address,
        sandbox:
          "allow-scripts allow-forms allow-same-origin allow-popups allow-modals allow-downloads",
        referrerpolicy: "no-referrer",
      });
};

const PullRequest = (h: H, { pullRequest }: Found, asking: Asking | null) => {
  if (pullRequest === null) {
    return null;
  }
  const { version, repository, title, opened, isBehind } = pullRequest;
  const mine = asking?.version === version ? asking : null;
  const isOpening = mine !== null && mine.problem === null && (opened === null || isBehind);

  return h.section
    .key("pull-request")
    .class("pull-request")
    .children(
      h.h2.children(words.pullRequest),
      h.p.children(title),
      opened === null
        ? h.p.key("repository").class("where").children(repository)
        : h.a
            .key("opened")
            .class("where")
            .attrs({ href: opened.url, target: "_blank", rel: "noreferrer" })
            .children(words.numbered(repository, opened.number)),
      mine !== null &&
        mine.problem !== null &&
        h.p.key("problem").class("bad").attr("role", "alert").children(mine.problem),
      (opened === null || isBehind) &&
        h.button
          .key("open")
          .class("button", "primary")
          .attr("type", "button")
          .disabled(isOpening)
          .on("click", PieceViewMessage.OpenedPullRequest({ version }))
          .children(
            isOpening
              ? words.openingPullRequest
              : opened === null
                ? words.openPullRequest
                : words.updatePullRequest,
          ),
    );
};

const Side = (h: H, piece: Found, asking: Asking | null) => {
  const { handOver } = piece;

  return [
    handOver !== null && Lines(h, words.eye, handOver.eye, "eye"),
    handOver !== null && Lines(h, words.unsure, handOver.unsure),
    handOver !== null && Lines(h, words.checked, handOver.checked),
    Questions(h, piece),
    Lines(h, words.decided, piece.decided),
    PullRequest(h, piece, asking),
  ];
};

const again = "10 minutes";

export const PieceView = Html.component({
  name: "PieceView",
  props: Schema.Struct({ id: Id, draft: Schema.String, enterSends: Schema.Boolean }),
  model: Schema.Struct({
    spot: Schema.NullOr(Spot),
    sending: Schema.NullOr(Schema.String),
    unsent: Schema.NullOr(Schema.String),
    arrived: Schema.Boolean,
    dismissed: Schema.NullOr(Schema.Int),
    face: Schema.NullOr(Front),
    front: Schema.NullOr(Schema.String),
    shown: Schema.NullOr(Schema.String),
    look: Schema.NullOr(Schema.String),
    side: Schema.Boolean,
    inside: Schema.Boolean,
    site: Schema.NullOr(Site),
    asked: Schema.NullOr(Schema.Int),
    sentTo: Schema.NullOr(Schema.Int),
    asking: Schema.NullOr(
      Schema.Struct({ version: Schema.Int, problem: Schema.NullOr(Schema.String) }),
    ),
  }),
  message: PieceViewMessage,
  events: PieceViewEvent,
  queries: {
    piece: {
      query: ReadPiece,
      args: ({ props }) => ({ id: props.id }),
      onChange: () => PieceViewMessage.ReadWork(),
    },
  },
}).make({
  init: () => ({
    spot: null,
    sending: null,
    unsent: null,
    arrived: true,
    dismissed: null,
    face: null,
    front: null,
    shown: null,
    look: null,
    side: false,
    inside: false,
    site: null,
    asked: null,
    sentTo: null,
    asking: null,
  }),
  subscriptions: ({ model }) => [
    model.site?._tag === "Opened" &&
      Subscription.make("still-there", model.site.version, () =>
        Stream.tick(again).pipe(
          Stream.drop(1),
          Stream.map(() => PieceViewMessage.StillThere()),
        ),
      ),
  ],
  update: {
    ReadWork: ($) => {
      const { piece } = $.queries;

      if (!AsyncResult.isSuccess(piece) || piece.value === "gone") {
        return $.model;
      }
      const { sentTo, working, drawing, ran, front, started } = piece.value;
      const shown = `${drawing?.version}-${ran?.version}`;
      const kind = `${front}-${drawing?.look}`;
      const first = $.model.front === null;
      const isNew = !first && $.model.shown !== shown;
      const turns = !first && $.model.front !== kind;
      const starts = ran !== null && ran.path !== null && $.model.asked !== ran.version;
      const moved = sentTo !== null && $.model.sentTo !== sentTo.version;
      const isEmpty = drawing === null && ran === null && piece.value.name === null;
      const step = $.evolve({
        front: kind,
        shown,
        face: (face) => (isNew ? null : face),
        look: (look) => (isNew ? null : look),
        arrived: (arrived) => arrived && !working && started === null,
        sending: (sending) =>
          sending !== null && piece.value !== "gone" && piece.value.said?.text === sending
            ? null
            : sending,
        asked: starts ? ran.version : $.model.asked,
        sentTo: sentTo?.version ?? $.model.sentTo,
      });
      const shownStep = turns ? step.viewTransition(["changed"]) : step;
      const running = starts
        ? shownStep.run(OpenSite.make({ id: $.props.id, version: ran.version }))
        : shownStep;

      return moved && (!first || isEmpty) ? running.emit({ _tag: "Went", id: sentTo.id }) : running;
    },
    Typed: ($, { text }) => $.emit({ _tag: "Typed", text }),
    Pressed: ($, { spot }) =>
      $.evolve({
        spot: (before) => (before?.id === spot.id ? null : spot),
        side: false,
      }).run(HtmlCommand.focus(saying, () => Component.noop)),
    Unpicked: ($) => $.evolve({ spot: null }),
    Said: ($) => {
      const text = $.props.draft.trim();

      return text === ""
        ? $.model
        : $.evolve({ sending: text, unsent: null, spot: null, arrived: false, side: false })
            .run(SayTo.make({ id: $.props.id, text, spot: $.model.spot }))
            .emit({ _tag: "Typed", text: "" });
    },
    SaidThis: ($, { text }) =>
      $.evolve({ sending: text, unsent: null, arrived: false }).run(
        SayTo.make({ id: $.props.id, text, spot: null }),
      ),
    Sent: ($, { text, sent }) => (sent ? $.model : $.evolve({ sending: null, unsent: text })),
    Stopped: ($) => $.run(StopWork.make({ id: $.props.id }).pipe(Command.asNoop)),
    Dismissed: ($) => {
      const { piece } = $.queries;
      const at =
        AsyncResult.isSuccess(piece) && piece.value !== "gone"
          ? (piece.value.reply?.at ?? piece.value.said?.at ?? null)
          : null;

      return $.evolve({ dismissed: at, arrived: false, unsent: null });
    },
    Faced: ($, { face }) => $.evolve({ face, spot: null, look: null }).viewTransition(["changed"]),
    Looked: ($, { look }) => $.evolve({ look }),
    OpenedSide: ($, { open }) => $.evolve({ side: open }),
    LookedInside: ($, { open }) => $.evolve({ inside: open }),
    WentBack: ($) => $.evolve({ inside: false, face: null }),
    OpenedPullRequest: ($, { version }) =>
      $.evolve({ asking: { version, problem: null } }).run(
        OpenPullRequest.make({ id: $.props.id, version }),
      ),
    AnsweredPullRequest: ($, { problem }) =>
      $.evolve({ asking: (asking) => (asking === null ? null : { ...asking, problem }) }),
    FoundSite: ($, { site }) => $.evolve({ site }),
    StillThere: ($) => {
      const { piece } = $.queries;

      return AsyncResult.isSuccess(piece) && piece.value !== "gone" && piece.value.ran !== null
        ? $.evolve({ site: (site) => (site?._tag === "Failed" ? null : site) }).run(
            OpenSite.make({ id: $.props.id, version: piece.value.ran.version }),
          )
        : $.model;
    },
  },
  view: (h, model) => {
    const { draft, enterSends, id } = h.props;
    const read = h.queries.piece;

    if (!AsyncResult.isSuccess(read)) {
      return h.div.class("piece");
    }
    if (read.value === "gone") {
      return h.div.class("piece").children(h.p.class("instead").children(words.gone));
    }
    const piece = read.value;
    const faces = facesOf(piece);
    const face = model.face ?? piece.front;
    const { drawing } = piece;
    const isBusy = piece.working || model.sending !== null;
    const other = drawing?.looks.find(({ name }) => name === model.look);
    const counts = countsOf(piece);
    const hasSide =
      face !== "notes" && (piece.handOver !== null || piece.pullRequest !== null || counts !== "");
    const note =
      piece.reply !== null && !model.arrived && !isBusy && piece.reply.at !== model.dismissed
        ? piece.reply.text
        : null;
    const label = labelOf(face, {
      look: drawing?.look ?? null,
      shows: drawing?.shows ?? null,
    });

    return h.div.class("piece", isBusy && "working", hasSide && "sided").children(
      h.header
        .class("what")
        .children(
          h.p.class("name").children(piece.name ?? ""),
          h.p
            .class("label")
            .children(face === "running" && piece.ran?.output !== null ? words.printed : label),
        ),
      h.button
        .class("button", "quiet", "look-inside")
        .attrs({ type: "button", "aria-expanded": String(model.inside) })
        .on("click", PieceViewMessage.LookedInside({ open: !model.inside }))
        .children(model.inside ? words.close : words.lookInside),
      h.div
        .class("work", face)
        .attr("data-theme", "light")
        .children(
          model.inside &&
            Inside(h, {
              key: "inside",
              props: {
                id,
                at: piece.reply?.at ?? piece.said?.at ?? 0,
                shown: drawing?.version ?? null,
              },
              onEmit: { WentBack: () => PieceViewMessage.WentBack() },
            }),
          h.div
            .key("sheet")
            .class("sheet")
            .attr("inert", model.inside ? "" : undefined)
            .children(
              face === "notes" && Notes(h, piece),
              face === "drawing" &&
                drawing !== null &&
                h.div
                  .key("drawing")
                  .class("host")
                  .onMount(
                    ShowDrawing({
                      piece: id,
                      version: drawing.version,
                      look: drawing.look,
                      html: drawing.html,
                      css: other === undefined ? drawing.css : `${drawing.css}\n${other.css}`,
                      changed: drawing.changed,
                      picked: model.spot?.id ?? null,
                    }).pipe(Mount.map((spot) => PieceViewMessage.Pressed({ spot }))),
                  ),
              face === "running" && Running(h, piece, model.site),
            ),
        ),
      hasSide &&
        h.aside
          .key("side")
          .class("side", model.side && "up")
          .children(...Side(h, piece, model.asking)),
      h.footer.children(
        h.div.class("switches").children(
          hasSide &&
            h.button
              .class("counts")
              .attrs({ type: "button", "aria-expanded": String(model.side) })
              .on("click", PieceViewMessage.OpenedSide({ open: !model.side }))
              .children(model.side ? words.close : piece.handOver !== null ? words.eye : counts),
          face === "running" &&
            model.site?._tag === "Opened" &&
            piece.ran?.path !== null &&
            h.a
              .class("own-tab")
              .attrs({ href: model.site.address, target: "_blank", rel: "noreferrer" })
              .children(words.ownTab),
          face === "drawing" &&
            drawing !== null &&
            drawing.looks.length > 0 &&
            h.div
              .class("flip", "looks")
              .attr("role", "group")
              .children(
                ...[null, ...drawing.looks.map(({ name }) => name)].map((name) =>
                  h.button
                    .key(name ?? "")
                    .attrs({ type: "button", "aria-pressed": String(model.look === name) })
                    .on("click", PieceViewMessage.Looked({ look: name }))
                    .children(name ?? words.asItWas),
                ),
              ),
          face === "drawing" &&
            other !== undefined &&
            h.button
              .key("keep")
              .class("button", "keep")
              .attr("type", "button")
              .disabled(isBusy)
              .on("click", PieceViewMessage.SaidThis({ text: words.keeping(other.name) }))
              .children(words.keep),
          faces.length > 1 &&
            h.div
              .class("flip", "faces")
              .attr("role", "group")
              .children(
                ...faces.map((each) =>
                  h.button
                    .key(each)
                    .attrs({ type: "button", "aria-pressed": String(each === face) })
                    .on("click", PieceViewMessage.Faced({ face: each }))
                    .children(nameOfFace(each, piece)),
                ),
              ),
        ),
        h.div
          .class("row")
          .attr("role", "status")
          .children(
            isBusy
              ? h.p
                  .key("busy")
                  .children(
                    h.span.class("heard").children(model.sending ?? piece.said?.text ?? ""),
                    h.span.class("doing").children(doingWords(piece.doing)),
                  )
              : model.unsent !== null || (piece.failed && piece.said !== null && !model.arrived)
                ? h.p.key("failed").children(
                    h.span
                      .class("bad")
                      .children(model.unsent !== null ? words.notSent : words.failed),
                    h.button
                      .class("link")
                      .attr("type", "button")
                      .on(
                        "click",
                        PieceViewMessage.SaidThis({
                          text: model.unsent ?? piece.said?.text ?? "",
                        }),
                      )
                      .children(words.again),
                  )
                : piece.needs === "github"
                  ? h.div
                      .key("needs-github")
                      .class("note", "needs")
                      .children(
                        h.div.children(h.p.children(piece.reply?.text ?? words.needsGitHub)),
                        h.a
                          .class("button", "primary")
                          .attr("href", `/work/github/start?piece=${id}`)
                          .children(words.connectGitHub),
                      )
                  : note !== null
                    ? h.div
                        .key(`note-${piece.reply?.at ?? 0}`)
                        .class("note")
                        .children(
                          h.div.children(
                            h.p.children(note),
                            piece.started !== null &&
                              h.a
                                .attr("href", `/build/${piece.started.id}`)
                                .children(words.started(piece.started.name)),
                          ),
                          h.button
                            .class("dismiss")
                            .attrs({ type: "button", "aria-label": words.dismiss })
                            .on("click", PieceViewMessage.Dismissed())
                            .children(Icon(h, X)),
                        )
                    : model.arrived && piece.said !== null
                      ? h.p
                          .key("arrived")
                          .children(h.span.class("heard").children(words.lastTime(piece.said.text)))
                      : null,
          ),
        model.spot !== null &&
          h.div
            .class("about")
            .children(
              h.span.children(words.about(model.spot.words || model.spot.id)),
              h.button
                .attrs({ type: "button", "aria-label": words.dismiss })
                .on("click", PieceViewMessage.Unpicked())
                .children(Icon(h, X)),
            ),
        SayBox(h, {
          draft,
          enterSends,
          label: face === "drawing" ? words.askHere : words.askNotes,
          typed: (text) => PieceViewMessage.Typed({ text }),
          said: PieceViewMessage.Said(),
          stop: isBusy && draft.trim() === "" ? PieceViewMessage.Stopped() : null,
        }),
      ),
    );
  },
});

export const SayBox = <M>(
  h: Html.H<M>,
  {
    draft,
    enterSends,
    label,
    typed,
    said,
    stop,
    closed = false,
  }: {
    readonly draft: string;
    readonly enterSends: boolean;
    readonly label: string;
    readonly typed: (text: string) => M;
    readonly said: M;
    readonly stop: M | null;
    readonly closed?: boolean;
  },
) =>
  h.form
    .class("say")
    .on("submit", said)
    .children(
      h.div
        .class("grows")
        .attr("data-text", `${draft} `)
        .children(
          h.textarea
            .ref(saying)
            .attrs({ rows: "1", placeholder: label, "aria-label": label, autocomplete: "off" })
            .value(draft)
            .disabled(closed)
            .on("input", ({ value }) => typed(value))
            .on(
              "keydown",
              ({ key, shift, composing }) =>
                enterSends && key === "Enter" && !shift && !composing ? said : undefined,
              { preventDefault: true },
            ),
        ),
      h.button
        .class("button", "primary", "send")
        .attrs({
          type: stop === null ? "submit" : "button",
          "aria-label": stop === null ? words.send : words.stop,
        })
        .disabled(stop === null && (closed || draft.trim() === ""))
        .on("click", () => stop ?? undefined)
        .children(stop === null ? Icon(h, ArrowUp) : Icon(h, Square).class("filled")),
    );
