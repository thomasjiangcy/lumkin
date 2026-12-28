import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { around, gap } from "@lumkin/words/around.ts";
import { Flame } from "#components/flame.ts";
import { words } from "#words.ts";

export const Info = Schema.Literals(["about", "privacy"]);

const source = "https://github.com/thomasjiangcy/lumkin";
const googleAccount = "https://myaccount.google.com/connections";
const googlePolicy = "https://developers.google.com/terms/api-services-user-data-policy";

interface Link {
  readonly href: string;
  readonly text: string;
}

type Paragraph = ReadonlyArray<string | Link>;

interface Text {
  readonly title: string;
  readonly lead: string;
  readonly sections: ReadonlyArray<readonly [heading: string, ...ReadonlyArray<Paragraph>]>;
  readonly links: ReadonlyArray<Link>;
}

const signIn: Link = { href: "/", text: words.buttonsSignIn };

const texts: Record<typeof Info.Type, Text> = {
  about: {
    title: words.aboutPageTitle,
    lead: words.aboutPageLead,
    sections: [
      [words.aboutPageEmail, [words.aboutPageEmailText]],
      [words.aboutPageCalendar, [words.aboutPageCalendarText]],
      [words.aboutPageAhead, [words.aboutPageAheadText]],
      [words.aboutPageGoogle, [words.aboutPageGoogleText]],
      [words.aboutPageWho, [words.aboutPageWhoText]],
    ],
    links: [
      signIn,
      { href: "/privacy", text: words.privacyPageTitle },
      { href: source, text: words.aboutPageSource },
    ],
  },
  privacy: {
    title: words.privacyPageTitle,
    lead: words.privacyPageLead,
    sections: [
      [words.aboutPageWho, [words.privacyPageWhoText]],
      [words.privacyPageReads, [words.privacyPageReadsText], [words.privacyPageChangesText]],
      [words.privacyPageUse, [words.privacyPageUseText]],
      [words.privacyPageKept, [words.privacyPageKeptText]],
      [words.privacyPageOthers, [words.privacyPageOthersText], [words.privacyPageGroupsText]],
      [
        words.privacyPageStop,
        [words.privacyPageStopText],
        around(words.privacyPageStopAtGoogle({ account: gap }), {
          href: googleAccount,
          text: words.privacyPageGoogleAccount,
        }),
      ],
      [
        words.privacyPageRules,
        around(words.privacyPageRulesText({ policy: gap }), {
          href: googlePolicy,
          text: words.privacyPageGooglePolicy,
        }),
      ],
    ],
    links: [{ href: "/about", text: words.privacyPageAbout }, signIn],
  },
};

export const infoTitle = (page: typeof Info.Type) => texts[page].title;

const LinkTo = <M>(h: Html.H<M>, { href, text }: Link) => h.a.attr("href", href).children(text);

export const InfoPage = Html.component({
  name: "InfoPage",
  props: Schema.Struct({ page: Info }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { title, lead, sections, links } = texts[h.props.page];

    return h.main
      .class("info-page")
      .children(
        Flame(h),
        h.h1.children(title),
        h.p.class("lead").children(lead),
        h.div
          .class("paper")
          .children(
            ...sections.map(([heading, ...paragraphs]) =>
              h.section.children(
                h.h2.children(heading),
                ...paragraphs.map((parts) =>
                  h.p.children(
                    ...parts.map((part) => (typeof part === "string" ? part : LinkTo(h, part))),
                  ),
                ),
              ),
            ),
          ),
        h.nav.children(...links.map((link) => LinkTo(h, link))),
      );
  },
});
