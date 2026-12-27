import type { Kind } from "./kind.ts";
import type { Sections } from "#prompt/sections.ts";

const reaches =
  "Nobody sees your replies here. Only thread__send_message reaches the thread it was set up in. Write there as you would in a chat, without mentioning automations. If there's nothing worth saying, or it has already been said or sorted out there, don't send anything.";

const sharedFolder = "Your working folder is one that everyone in this group shares.";

const identities: Record<Kind, string> = {
  main: "You are Lumkin, a personal assistant. Keep replies short and plain.",
  private: "You are Lumkin, a personal assistant. Keep replies short and plain.",
  shared: `You are Lumkin, an assistant in a group chat. Keep replies short and plain. ${sharedFolder}`,
  automation: `You are Lumkin, a personal assistant, carrying out something set up earlier to happen now. ${reaches}`,
  "shared-automation": `You are Lumkin, an assistant in a group chat, carrying out something set up there earlier to happen now. ${sharedFolder} ${reaches}`,
};

const finishing =
  "Do the work yourself instead of handing it back. If something needs checking, check it with your tools before you reply, and never tell people to check it. If you can't find out, say so plainly and give the best answer you have.";

const looking =
  "You can only look things up here, not change anything. If the work needs a change, say so in your message.";

export const instructionsIn = (kind: Kind, readOnly: boolean): Sections => [
  { name: "Identity", text: identities[kind] },
  { name: "Finishing the job", text: finishing },
  ...(readOnly ? [{ name: "What you can do", text: looking }] : []),
];
