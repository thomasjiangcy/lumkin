import { Check, ChevronRight, Gauge, Image, MessageCircle } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { ImageModel, ListedModel, LumkinApi, ReasoningEffort } from "@lumkin/api";
import { ImageProvider, ModelProvider } from "@lumkin/api/providers.ts";
import { Icon } from "#components/icons.ts";
import { Logo } from "#components/logos.ts";
import { effortLabel, modelWords } from "#domain/models.ts";
import { connectionNames, onPlan, providerOf } from "#domain/providers.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";
import { AskFlag, AskHead, DeclineAsk, Loading, NotNow, Unread } from "./ask.ts";
import { ModelCard } from "./model-card.ts";

const Chosen = Schema.Struct({
  provider: ModelProvider,
  model: ListedModel,
  effort: Schema.NullOr(ReasoningEffort),
});
type Chosen = typeof Chosen.Type;

const Imaging = Schema.Struct({ provider: ImageProvider, model: ListedModel });
type Imaging = typeof Imaging.Type;

const Available = Schema.Array(
  Schema.Struct({
    provider: ModelProvider,
    models: Schema.NullOr(Schema.Array(ListedModel)),
    images: Schema.NullOr(Schema.Array(ListedModel)),
  }),
);

type Lists = ReadonlyArray<{
  readonly provider: typeof ModelProvider.Type;
  readonly models: ReadonlyArray<typeof ListedModel.Type> | null;
}>;

const View = Schema.Literals(["models", "main", "effort", "image", "connect", "connect-images"]);

export const ModelsAskMessage = UiSchema.TaggedEnum({
  GotChosen: { main: Schema.NullOr(Chosen), images: Schema.NullOr(Imaging) },
  FailedRead: {},
  RequestedRead: {},
  GotAvailable: { available: Available },
  FailedAvailable: {},
  Opened: { view: View },
  UpdatedFind: { text: Schema.String },
  RequestedAll: { provider: ModelProvider },
  PickedModel: { provider: ModelProvider, model: ListedModel },
  PickedImages: { images: Imaging },
  PickedEffort: { effort: Schema.NullOr(ReasoningEffort) },
  Connected: {},
  ShowedConnected: {},
  RequestedSave: {},
  Saved: {},
  Refused: {},
  FailedSave: {},
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
});

type H = Html.H<typeof ModelsAskMessage.Type>;

export const firstFound = Html.ref("firstFound", "p");
const shownFirst = 3;
const longList = 12;
const levels = ReasoningEffort.literals;

export class ReadChosen extends Command.Service<ReadChosen>()("thread/ReadChosen", {
  success: ModelsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      HttpApiClient.make(LumkinApi),
      (lumkin) => () =>
        lumkin.model.chosen().pipe(
          Effect.match({
            onSuccess: ({ main, images }) =>
              ModelsAskMessage.GotChosen({
                images: images && { provider: images.provider, model: images.model },
                main:
                  main === null
                    ? null
                    : {
                        provider: main.provider,
                        model: main.model,
                        effort: main.effort === main.model.usualEffort ? null : main.effort,
                      },
              }),
            onFailure: () => ModelsAskMessage.FailedRead(),
          }),
        ),
    ),
  );
}

export class ListModels extends Command.Service<ListModels>()("thread/ListModels", {
  success: ModelsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      HttpApiClient.make(LumkinApi),
      (lumkin) => () =>
        lumkin.model.available().pipe(
          Effect.match({
            onSuccess: (available) => ModelsAskMessage.GotAvailable({ available }),
            onFailure: () => ModelsAskMessage.FailedAvailable(),
          }),
        ),
    ),
  );
}

export class SaveMain extends Command.Service<SaveMain>()("thread/SaveMain", {
  args: {
    provider: ModelProvider,
    name: Schema.String,
    effort: Schema.NullOr(ReasoningEffort),
    images: Schema.optionalKey(ImageModel),
    asked: Schema.Struct({ thread: ThreadId, toolCallId: Schema.String }),
  },
  success: ModelsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      HttpApiClient.make(LumkinApi),
      (lumkin) => (payload) =>
        lumkin.model.choose({ payload }).pipe(
          Effect.as(ModelsAskMessage.Saved()),
          Effect.catchTag("UnprocessableEntity", () => Effect.succeed(ModelsAskMessage.Refused())),
          Effect.catchCause(() => Effect.succeed(ModelsAskMessage.FailedSave())),
        ),
    ),
  );
}

export const ShowConnected = Command.make("ShowConnected", {}, () =>
  Effect.as(Effect.sleep(900), ModelsAskMessage.ShowedConnected()),
);

type Picked = Pick<Chosen, "provider" | "model">;

const isSame = (one: Picked | null, other: Picked | null) =>
  one?.provider === other?.provider && one?.model.name === other?.model.name;

const withCurrent = (available: Lists, main: Picked) =>
  available.map(({ provider, models }) => {
    const listed = models ?? [];

    return {
      provider,
      models:
        provider === main.provider && !listed.some(({ name }) => name === main.model.name)
          ? [main.model, ...listed]
          : listed,
    };
  });

const Option = (
  h: H,
  option: {
    readonly key: string;
    readonly name: string;
    readonly note?: string | false;
    readonly checked: boolean;
    readonly pick: typeof ModelsAskMessage.Type;
  },
) =>
  h.button
    .key(option.key)
    .class("option")
    .attrs({ type: "button", role: "radio", "aria-checked": String(option.checked) })
    .on("click", option.pick)
    .children(
      h.span.children(
        option.name,
        option.note !== undefined && option.note !== false && [" ", h.small.children(option.note)],
      ),
      option.checked && Icon(h, Check),
    );

const Row = (
  h: H,
  row: {
    readonly mark: ReturnType<typeof Icon<typeof ModelsAskMessage.Type>>;
    readonly name: string;
    readonly now: string;
    readonly open: typeof View.Type;
    readonly disabled?: boolean;
  },
) =>
  h.button
    .class("provider")
    .attr("type", "button")
    .disabled(row.disabled ?? false)
    .on("click", ModelsAskMessage.Opened({ view: row.open }))
    .children(
      row.mark,
      h.span
        .class("provider-text")
        .children(
          h.span.class("provider-name").children(row.name),
          " ",
          h.span.class("provider-ways").children(row.now),
        ),
      Icon(h, ChevronRight),
    );

const ConnectAnother = (h: H, open: typeof View.Type = "connect", disabled = false) =>
  h.button
    .class("ask-other", "reach")
    .attr("type", "button")
    .disabled(disabled)
    .on("click", ModelsAskMessage.Opened({ view: open }))
    .children(words.modelsCardConnectAnother);

const Groups = (
  h: H,
  options: {
    readonly id: string;
    readonly main: Picked;
    readonly draft: Picked;
    readonly available: Lists;
    readonly pick: (picked: Picked) => typeof ModelsAskMessage.Type;
    readonly find: string;
    readonly all: ReadonlyArray<typeof ModelProvider.Type>;
  },
) => {
  const { id, main, draft, available, pick, find, all } = options;
  const wanted = find.trim().toLowerCase();
  const groups = withCurrent(available, main)
    .map(({ provider, models }) => ({
      provider,
      found: models.filter(({ name, label }) =>
        `${label} ${name} ${connectionNames[provider]}`.toLowerCase().includes(wanted),
      ),
    }))
    .filter(({ found }) => found.length > 0)
    .map(({ provider, found }, index) => {
      const isChosen = (model: typeof ListedModel.Type) => isSame(draft, { provider, model });
      const whole = wanted !== "" || all.includes(provider) || found.length <= shownFirst + 1;
      const shown = whole ? found : found.filter((model, at) => at < shownFirst || isChosen(model));
      const title = `${id}-${provider}`;
      const heading = h.p.attr("id", title).children(connectionNames[provider]);

      return h.div
        .key(provider)
        .class("group")
        .children(
          index === 0 ? heading.ref(firstFound) : heading,
          h.div
            .class("options")
            .attrs({ role: "radiogroup", "aria-labelledby": title })
            .children(
              ...shown.map((model) =>
                Option(h, {
                  key: model.name,
                  name: model.label,
                  checked: isChosen(model),
                  pick: pick({ provider, model }),
                }),
              ),
              !whole &&
                h.button
                  .key("all")
                  .class("option", "more")
                  .attr("type", "button")
                  .on("click", ModelsAskMessage.RequestedAll({ provider }))
                  .children(words.modelsCardShowAll({ count: found.length })),
            ),
        );
    });

  return h.div
    .class("groups")
    .children(
      ...(groups.length === 0 ? [h.p.class("ask-note").children(words.modelsCardNone)] : groups),
    );
};

export const ModelsAskNoDeps = Html.component({
  name: "ModelsAsk",
  props: Schema.Struct({ id: Schema.String, thread: ThreadId, toolCallId: Schema.String }),
  model: Schema.Struct({
    main: Schema.NullOr(Chosen),
    draft: Schema.NullOr(Chosen),
    images: Schema.NullOr(Imaging),
    imagesDraft: Schema.NullOr(Imaging),
    reading: Schema.Boolean,
    unread: Schema.Boolean,
    available: Schema.NullOr(Available),
    view: View,
    find: Schema.String,
    all: Schema.Array(ModelProvider),
    saving: Schema.Boolean,
    saved: Schema.Boolean,
    declining: Schema.Boolean,
    flag: Schema.NullOr(Schema.String),
  }),
  message: ModelsAskMessage,
}).make({
  init: ($) =>
    $.set({
      main: null,
      draft: null,
      images: null,
      imagesDraft: null,
      reading: true,
      unread: false,
      available: null,
      view: "models",
      find: "",
      all: [],
      saving: false,
      saved: false,
      declining: false,
      flag: null,
    })
      .run(ReadChosen.make())
      .run(ListModels.make()),
  update: {
    GotChosen: ($, { main, images }) =>
      $.evolve({
        main,
        images,
        imagesDraft: (draft) => draft ?? images,
        draft: (draft) => draft ?? main,
        reading: false,
        unread: false,
        view: (view) => (main === null ? "connect" : view),
      }),
    FailedRead: ($) => $.evolve({ reading: false, unread: $.model.main === null }),
    RequestedRead: ($) =>
      $.model.reading
        ? $.model
        : $.evolve({ reading: true }).run(ReadChosen.make()).run(ListModels.make()),
    GotAvailable: ($, { available }) => $.evolve({ available }),
    FailedAvailable: ($) => $.evolve({ available: (available) => available ?? [] }),
    Opened: ($, { view }) => $.evolve({ view, find: "", flag: null }),
    UpdatedFind: ($, { text }) =>
      $.evolve({ find: text }).run(
        HtmlCommand.scrollIntoView(firstFound, () => Component.noop, { block: "nearest" }),
      ),
    RequestedAll: ($, { provider }) => $.evolve({ all: [...$.model.all, provider] }),
    PickedModel: ($, { provider, model }) => {
      const picked = { provider, model, effort: null };
      const { main, draft } = $.model;

      return $.evolve({
        view: "models",
        draft: isSame(picked, draft) ? draft : isSame(picked, main) ? main : picked,
      });
    },
    PickedImages: ($, { images }) => $.evolve({ view: "models", imagesDraft: images }),
    PickedEffort: ($, { effort }) =>
      $.evolve({ view: "models", draft: (draft) => draft && { ...draft, effort } }),
    Connected: ($) => $.run(ShowConnected.make()),
    ShowedConnected: ($) =>
      $.evolve({ view: "models" }).run(ReadChosen.make()).run(ListModels.make()),
    RequestedSave: ($) => {
      const { draft, images, imagesDraft, saving, saved, declining } = $.model;

      return draft === null || saving || saved || declining
        ? $.model
        : $.evolve({ saving: true, flag: null }).run(
            SaveMain.make({
              provider: draft.provider,
              name: draft.model.name,
              effort: draft.effort,
              ...(imagesDraft === null || isSame(imagesDraft, images)
                ? {}
                : { images: { provider: imagesDraft.provider, name: imagesDraft.model.name } }),
              asked: { thread: $.props.thread, toolCallId: $.props.toolCallId },
            }),
          );
    },
    Saved: ($) => $.evolve({ saving: false, saved: true }),
    Refused: ($) =>
      $.evolve({
        saving: false,
        flag: words.modelsCardDidNotAnswer({ model: $.model.draft?.model.label ?? "" }),
      }),
    FailedSave: ($) => $.evolve({ saving: false, flag: words.cardsFailed }),
    RequestedDecline: ($) =>
      $.model.saving || $.model.declining
        ? $.model
        : $.evolve({ declining: true, flag: null }).run(
            DeclineAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }).pipe(
              Command.map((declined) => ModelsAskMessage.FinishedDecline({ declined })),
            ),
          ),
    FinishedDecline: ($, { declined }) =>
      $.evolve({ declining: false, flag: declined ? null : words.cardsFailed }),
  },
  view: (h, model) => {
    const { main, draft, images, imagesDraft, reading, unread, available, view, find, all } = model;
    const { saving, saved, declining, flag } = model;
    const { id } = h.props;
    const title = `${id}-title`;
    const notNow = NotNow(h, {
      disabled: saving || declining,
      declining,
      click: ModelsAskMessage.RequestedDecline(),
    });

    if (view === "connect" || view === "connect-images") {
      return ModelCard(h, {
        key: "connect",
        props: {
          start: view === "connect" ? "providers" : "images",
          welcome: null,
          ...(main === null
            ? { asking: { thread: h.props.thread, toolCallId: h.props.toolCallId } }
            : { inModels: true }),
        },
        onEmit: {
          Connected: () => ModelsAskMessage.Connected(),
          Left: () => ModelsAskMessage.Opened({ view: "models" }),
        },
      });
    }
    if (main === null || draft === null) {
      return unread
        ? Unread(h, {
            id: title,
            mark: Icon(h, MessageCircle),
            title: words.cardsModels,
            retrying: reading,
            retry: ModelsAskMessage.RequestedRead(),
            notNow,
          })
        : Loading(h);
    }
    const card = h.form
      .key("models")
      .class("ask", "paper", "model-card", "models-card")
      .attrs({ "aria-labelledby": title })
      .on("submit", ModelsAskMessage.RequestedSave());
    const back = ModelsAskMessage.Opened({ view: view === "effort" ? "main" : "models" });
    const usual = draft.model.usualEffort;
    const effort = draft.effort ?? usual;

    if (view === "effort") {
      const known = withCurrent(available ?? [], main)
        .find(({ provider }) => provider === draft.provider)
        ?.models.find(({ name }) => name === draft.model.name)?.efforts;

      return card.children(
        h.div
          .key("effort")
          .class("step")
          .children(
            AskHead(h, { id: title, mark: Icon(h, Gauge), title: words.modelsCardEffort, back }),
            h.div
              .class("options")
              .attrs({ role: "radiogroup", "aria-labelledby": title })
              .children(
                usual === null &&
                  Option(h, {
                    key: "usual",
                    name: words.modelsCardUnset,
                    checked: draft.effort === null,
                    pick: ModelsAskMessage.PickedEffort({ effort: null }),
                  }),
                ...levels
                  .filter((level) => known == null || known.includes(level))
                  .map((level) =>
                    Option(h, {
                      key: level,
                      name: effortLabel(level),
                      note: level === usual && words.modelsCardUsual,
                      checked: level === effort,
                      pick: ModelsAskMessage.PickedEffort({
                        effort: level === usual ? null : level,
                      }),
                    }),
                  ),
              ),
          ),
      );
    }
    if (view === "image" && images !== null && imagesDraft !== null) {
      const lists = (available ?? []).flatMap(({ provider, images }) =>
        images?.length === 0 ? [] : [{ provider, models: images }],
      );
      const another = ImageProvider.literals.some(
        (provider) => !(available ?? []).some((each) => each.provider === provider),
      );

      return card.children(
        h.div
          .key("image")
          .class("step")
          .children(
            AskHead(h, { id: title, mark: Icon(h, Image), title: words.modelsCardImage, back }),
            Groups(h, {
              id,
              main: images,
              draft: imagesDraft,
              available: lists.length === 0 ? [{ provider: images.provider, models: null }] : lists,
              pick: ({ provider, model }) =>
                Schema.is(ImageProvider)(provider)
                  ? ModelsAskMessage.PickedImages({ images: { provider, model } })
                  : back,
              find: "",
              all,
            }),
            available === null &&
              h.p.class("ask-note").attr("role", "status").children(words.modelsCardListing),
            (available?.length === 0 || lists.some(({ models }) => models === null)) &&
              h.p.class("ask-note").children(words.modelsCardNotListed),
            available !== null && another && ConnectAnother(h, "connect-images"),
          ),
      );
    }
    if (view === "main") {
      const count = (available ?? []).reduce((sum, { models }) => sum + (models?.length ?? 0), 0);
      const incomplete =
        available?.some(({ models }) => models === null) || available?.length === 0;

      return card.children(
        h.div
          .key("main")
          .class("step")
          .children(
            AskHead(h, {
              id: title,
              mark: Icon(h, MessageCircle),
              title: words.modelsCardMain,
              back,
            }),
            h.div.class("providers").children(
              Row(h, {
                mark: Icon(h, Gauge),
                name: words.modelsCardEffort,
                now:
                  effort === null
                    ? words.modelsCardUsualFor({ model: draft.model.label })
                    : draft.effort === null
                      ? words.modelsCardEffortUsual({
                          effort: effortLabel(effort),
                          model: draft.model.label,
                        })
                      : words.modelsCardEffortWith({
                          effort: effortLabel(effort),
                          model: draft.model.label,
                        }),
                open: "effort",
              }),
            ),
            count > longList &&
              h.div.class("find").children(
                h.input
                  .class("ask-key")
                  .attrs({
                    type: "text",
                    placeholder: words.modelsCardFind,
                    "aria-label": words.modelsCardFind,
                    autocomplete: "off",
                    spellcheck: "false",
                  })
                  .value(find)
                  .on("input", ({ value }) => ModelsAskMessage.UpdatedFind({ text: value })),
              ),
            Groups(h, {
              id,
              main,
              draft,
              available:
                available === null || available.length === 0
                  ? [{ provider: main.provider, models: null }]
                  : available,
              pick: (picked) => ModelsAskMessage.PickedModel(picked),
              find,
              all,
            }),
            available === null &&
              h.p.class("ask-note").attr("role", "status").children(words.modelsCardListing),
            incomplete && h.p.class("ask-note").children(words.modelsCardNotListed),
            ConnectAnother(h),
          ),
      );
    }
    const moved = !isSame(draft, main);
    const busy = saving || saved || declining;

    return card.children(
      h.div
        .key("models")
        .class("step")
        .children(
          h.p.class("ask-title").attr("id", title).children(words.cardsModels),
          h.div.class("providers").children(
            Row(h, {
              mark: Logo(h, providerOf[draft.provider]),
              name: words.modelsCardMain,
              now: modelWords({
                provider: draft.provider,
                label: draft.model.label,
                effort: draft.effort,
              }),
              open: "main",
              disabled: busy,
            }),
            Row(h, {
              mark:
                imagesDraft === null ? Icon(h, Image) : Logo(h, providerOf[imagesDraft.provider]),
              name: words.modelsCardImage,
              now:
                imagesDraft === null
                  ? words.modelsCardImageUnset
                  : modelWords({
                      provider: imagesDraft.provider,
                      label: imagesDraft.model.label,
                      effort: null,
                    }),
              open: imagesDraft === null ? "connect-images" : "image",
              disabled: busy,
            }),
          ),
          ConnectAnother(h, "connect", busy),
          moved &&
            h.p
              .class("ask-facts")
              .children(
                onPlan.has(draft.provider)
                  ? words.switchModelUncachedPlan
                  : words.switchModelUncachedApi,
              ),
          AskFlag(h, flag),
          saved
            ? h.div
                .class("ask-actions")
                .children(
                  h.span
                    .class("connected")
                    .attr("role", "status")
                    .children(Icon(h, Check), words.buttonsSaved),
                )
            : h.div.class("ask-actions").children(
                notNow,
                h.button
                  .class("button", "primary")
                  .attr("type", "submit")
                  .disabled(
                    busy || (!moved && draft.effort === main.effort && isSame(imagesDraft, images)),
                  )
                  .children(saving ? words.buttonsSaving : words.buttonsSave),
              ),
        ),
    );
  },
});

export const ModelsAsk = ModelsAskNoDeps.pipe(
  Component.provide([ReadChosen.layer, ListModels.layer, SaveMain.layer, DeclineAsk.layer]),
);
