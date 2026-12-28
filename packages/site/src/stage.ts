import { find } from "./find.ts";
import { calm, flame, jump, lookAt } from "./flame.ts";
import { type Chat, type Passing, scenes } from "./scenes.ts";

type Playing =
  | { chat: Chat["chat"]; reply: string | undefined; replied: boolean; startedAt: number }
  | { object: SVGSVGElement; size: number; reply: string; startedAt: number };

const betweenMessages = 1500;
const beforeReply = 1900;
const afterReply = 5000;
const afterQuietChat = 2600;
const afterPassing = 4600;
const replyLasts = 12_000;
const heightsOfMessages = [0.14, 0.58, 0.5];

const stage = find("#stage", HTMLElement);
const reply = find("#reply", HTMLElement);

let nextScene = 0;
let playing: Playing | undefined;
let playNextAt = performance.now() + 700;
let messages: Array<HTMLElement> = [];
let hideReply: number | undefined;

const measure = () => {
  const within = stage.getBoundingClientRect();
  const { left, right, top, width, height } = flame.getBoundingClientRect();

  return {
    narrow: within.width < 700,
    width: within.width,
    stageLeft: within.left,
    stageTop: within.top,
    flame: {
      left: left - within.left,
      right: right - within.left,
      top: top - within.top,
      width,
      height,
    },
  };
};

const hush = () => {
  clearTimeout(hideReply);
  reply.classList.remove("shown");
};

export const say = (words: string, ms: number) => {
  const { narrow, width, flame } = measure();
  const beside = flame.right - (narrow ? 6 : flame.width * 0.14);

  reply.textContent = words;
  reply.style.maxWidth = `${Math.min(300, width - beside - 10)}px`;

  const x = Math.min(beside, width - reply.offsetWidth - 10);
  const y = narrow
    ? flame.top + flame.height * 0.58 - reply.offsetHeight / 2
    : flame.top + flame.height * 0.36 - reply.offsetHeight;

  reply.style.translate = `${x}px ${Math.max(8, y)}px`;
  reply.classList.add("shown");
  clearTimeout(hideReply);
  hideReply = window.setTimeout(hush, ms);
};

const clearMessages = () => {
  for (const message of messages) {
    message.classList.remove("shown");
    setTimeout(() => message.remove(), 300);
  }
  messages = [];
};

const showMessage = ([who, words]: Chat["chat"][number]) => {
  const { narrow, width, stageLeft, stageTop, flame } = measure();
  const [first] = messages;
  const index = messages.length;
  const onRight = index % 2 === 1;
  const message = document.createElement("div");
  const name = document.createElement("b");

  name.textContent = who;
  message.className = `bubble said ${who.toLowerCase()} ${onRight ? "right" : "left"}`;
  message.append(name, words);
  if (!narrow) message.style.maxWidth = `${Math.min(300, flame.left - 36)}px`;
  stage.append(message);
  messages.push(message);

  let x = narrow ? 12 : flame.left - message.offsetWidth - 24;
  if (onRight) x = narrow ? width - message.offsetWidth - 12 : flame.right + 24;

  let y = flame.top + flame.height * (heightsOfMessages[index] ?? 0);
  if (narrow) y = first && onRight ? first.offsetHeight + 7 : 2;
  if (narrow && index === 2) first?.classList.remove("shown");

  message.style.translate = `${x}px ${y}px`;
  lookAt([stageLeft + x + message.offsetWidth / 2, stageTop + y + 16]);
  message.classList.add("shown");
};

const finish = (nextAt: number) => {
  playing = undefined;
  lookAt(undefined);
  playNextAt = nextAt;
};

const playChat = (now: number, scene: Extract<Playing, { chat: unknown }>) => {
  const { chat } = scene;
  const elapsed = now - scene.startedAt;
  const heardAll = (chat.length - 1) * betweenMessages + beforeReply;
  const message = chat[messages.length];

  if (message && elapsed >= messages.length * betweenMessages) {
    showMessage(message);
  }
  if (scene.reply !== undefined && !scene.replied && elapsed > heardAll) {
    scene.replied = true;
    lookAt(undefined);
    jump();
    say(scene.reply, replyLasts);
  }
  if (elapsed > heardAll + (scene.reply === undefined ? afterQuietChat : afterReply)) finish(now);
};

const playPassing = (now: number, scene: Extract<Playing, { object: unknown }>) => {
  const { object, size } = scene;
  const { width, stageLeft, stageTop, flame } = measure();
  const progress = (now - scene.startedAt) / (3000 + width * 2.2);
  const x = progress * (width + size + 24) - size - 12;
  const y = flame.top + flame.height * 0.62 + Math.sin(progress * 9) * 10 - size / 2;

  object.style.transform = `translate(${x}px, ${y}px) rotate(${Math.sin(progress * 7) * 7}deg)`;
  lookAt([stageLeft + x + size / 2, stageTop + y + size / 2]);

  if (x + size / 2 >= flame.left + flame.width / 2) {
    object.remove();
    clearMessages();
    jump();
    say(scene.reply, replyLasts);
    finish(now + afterPassing);
  }
};

const passBy = (now: number, scene: Passing) => {
  const { content } = find(`#${scene.passing}`, HTMLTemplateElement);
  stage.prepend(document.importNode(content, true));

  const object = find(".passing", SVGSVGElement, stage);
  const size = object.getBoundingClientRect().width;
  playing = { object, size, reply: scene.reply, startedAt: now };
};

const startNext = (now: number) => {
  const scene = scenes[nextScene];
  nextScene = (nextScene + 1) % scenes.length;

  if (scene && "chat" in scene) {
    clearMessages();
    hush();
    playing = { chat: scene.chat, reply: scene.reply, replied: false, startedAt: now };
  } else if (scene && !calm.matches) {
    passBy(now, scene);
  }
};

export const play = (now: number) => {
  if (!playing) {
    if (now > playNextAt) startNext(now);
  } else if ("chat" in playing) {
    playChat(now, playing);
  } else {
    playPassing(now, playing);
  }
};
