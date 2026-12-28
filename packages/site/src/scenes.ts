type Message = readonly [who: "Nina" | "Omar" | "Gran" | "Leo", words: string];

export type Chat = { chat: ReadonlyArray<Message>; reply?: string };
export type Passing = { passing: "calendar" | "email"; reply: string };

export const scenes: ReadonlyArray<Chat | Passing> = [
  {
    chat: [
      ["Nina", "Who can get Leo on Tuesday?"],
      ["Omar", "Not me, I’m at work"],
    ],
    reply: "Gran said she’s free on Tuesdays.",
  },
  { passing: "calendar", reply: "Your dentist moved to three." },
  {
    chat: [
      ["Gran", "I’ll bring a cake on Sunday"],
      ["Leo", "chocolate??"],
      ["Nina", "Leo."],
    ],
  },
  {
    chat: [
      ["Nina", "The school form’s due Friday"],
      ["Omar", "We’ll never remember"],
    ],
    reply: "I’ll remind you both on Thursday.",
  },
  { passing: "email", reply: "Your passport runs out in March." },
  {
    chat: [
      ["Leo", "can we get a dog"],
      ["Omar", "Ask Nina"],
      ["Nina", "Ask Omar"],
    ],
  },
  {
    chat: [
      ["Omar", "Did we book the campsite?"],
      ["Nina", "I thought you did"],
    ],
    reply: "It’s not in the calendar yet.",
  },
];
