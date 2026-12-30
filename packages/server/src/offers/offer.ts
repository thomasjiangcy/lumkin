import { Schema } from "effect";

export const Offer = Schema.Literals([
  "email",
  "calendar",
  "phone",
  "schedule",
  "nook",
  "ambient_mode",
  "backups",
]);
export type Offer = typeof Offer.Type;

export const youCould: Record<Offer, string> = {
  email: "Read their email, so they don't have to copy it to you, and tell them what matters in it",
  calendar: "See their calendar and add to it, so you know what's on without being told",
  phone: "Reach them on their phone when something can't wait, instead of only here",
  schedule: "Do something by yourself at set times, such as every week",
  nook: "Make them a small page with its own data, for something they keep track of or plan",
  ambient_mode: "Answer in this group without being tagged",
  backups:
    "Keep a copy of everything they've given you somewhere safe, since it's only on one server now and would be lost if that broke",
};
