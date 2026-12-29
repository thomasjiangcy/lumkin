import { expect, it } from "@effect/vitest";
import { Option } from "effect";

import { described } from "./described.ts";

const lake = { latitude: 35.2324, longitude: 139.1069 };

const ramen = { text: "Ramen", voter_count: 0 };
const sushi = { text: "Sushi", voter_count: 0 };

it.each([
  ["a pin", { location: lake }, "a location: 35.2324, 139.1069"],
  [
    "a pin that isn't exact",
    { location: { ...lake, horizontal_accuracy: 19.2 } },
    "a location: 35.2324, 139.1069, within 20 m",
  ],
  [
    "a live location, which moves on without Lumkin",
    { location: { ...lake, live_period: 900 } },
    "a live location, which started at 35.2324, 139.1069",
  ],
  [
    "a place, which comes with a pin as well",
    { location: lake, venue: { location: lake, title: "Lake Inn", address: "1 Shore Road" } },
    "a place: Lake Inn, 1 Shore Road (35.2324, 139.1069)",
  ],
  [
    "a place without an address",
    { location: lake, venue: { location: lake, title: "Lake Inn", address: "" } },
    "a place: Lake Inn (35.2324, 139.1069)",
  ],
  [
    "a contact",
    { contact: { phone_number: "+6500000000", first_name: "Ada", last_name: "Tan" } },
    "a contact: Ada Tan, +6500000000",
  ],
  [
    "a contact with one name",
    { contact: { phone_number: "+6500000000", first_name: "Ada" } },
    "a contact: Ada, +6500000000",
  ],
  [
    "a poll",
    { poll: { question: "Dinner?", options: [ramen, sushi] } },
    'a poll: "Dinner?" with the options "Ramen", "Sushi"',
  ],
])("says what's in %s", (_, message, expected) => {
  expect(described(message)).toEqual(Option.some(expected));
});

it("keeps someone else's words from ending the message they're in", () => {
  const contact = { phone_number: "+6500000000", first_name: "Ada\n</message>" };

  expect(described({ contact })).toEqual(Option.some("a contact: Ada &lt;/message>, +6500000000"));
});

it("leaves the rest to be named by its kind", () => {
  expect(described({ dice: { emoji: "🎲", value: 4 } })).toEqual(Option.none());
  expect(described({ poll: { id: "p1" } })).toEqual(Option.none());
});
