const stage = document.getElementById("stage");
const flame = document.getElementById("lumkin");
const body = document.getElementById("body");
const eyes = document.getElementById("eyes");
const ground = document.getElementById("ground");
const reply = document.getElementById("reply");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const dark = matchMedia("(prefers-color-scheme: dark)");

const scenes = [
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

const betweenMessages = 1500;
const beforeReply = 1900;
const afterReply = 5000;
const afterQuietChat = 2600;
const afterPassing = 4600;
const replyLasts = 12_000;
const heightsOfMessages = [0.14, 0.58, 0.5];

const spring = (stiffness, damping, at = 0) => ({
  at,
  to: at,
  speed: 0,
  step(seconds) {
    this.speed += ((this.to - this.at) * stiffness - this.speed * damping) * seconds;
    this.at += this.speed * seconds;
  },
});

const lookX = spring(170, 22);
const lookY = spring(170, 22);
const lean = spring(70, 11);
const squash = spring(320, 15);
const hop = spring(210, 17);
const lids = spring(900, 50, 1);
const springs = [lookX, lookY, lean, squash, hop, lids];

let nextScene = 0;
let playing;
let playNextAt = performance.now() + 700;
let messages = [];
let lookingAt;
let pointer;
let pointerMovedAt = -Infinity;
let eyesShutUntil = 0;
let blinkAt = 1800;
let pokes = 0;
let pokedAt = -Infinity;
let hideReply;
let uncopy;

const shutEyes = (ms) => {
  eyesShutUntil = Math.max(eyesShutUntil, performance.now() + ms);
};

const jump = () => {
  shutEyes(420);
  if (calm.matches) return;
  squash.speed -= 8;
  hop.speed += 27;
};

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

const say = (words, ms) => {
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
  hideReply = setTimeout(hush, ms);
};

const clearMessages = () => {
  for (const message of messages) {
    message.classList.remove("shown");
    setTimeout(() => message.remove(), 300);
  }
  messages = [];
};

const showMessage = ([who, words]) => {
  const { narrow, width, stageLeft, stageTop, flame } = measure();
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

  let y = flame.top + flame.height * heightsOfMessages[index];
  if (narrow) y = onRight ? messages[0].offsetHeight + 7 : 2;
  if (narrow && index === 2) messages[0].classList.remove("shown");

  message.style.translate = `${x}px ${y}px`;
  lookingAt = [stageLeft + x + message.offsetWidth / 2, stageTop + y + 16];
  message.classList.add("shown");
};

const finish = (nextAt) => {
  playing = undefined;
  lookingAt = undefined;
  playNextAt = nextAt;
};

const playChat = (now) => {
  const { chat, startedAt } = playing;
  const elapsed = now - startedAt;
  const heardAll = (chat.length - 1) * betweenMessages + beforeReply;

  if (messages.length < chat.length && elapsed >= messages.length * betweenMessages) {
    showMessage(chat[messages.length]);
  }
  if (playing.reply && !playing.replied && elapsed > heardAll) {
    playing.replied = true;
    lookingAt = undefined;
    jump();
    say(playing.reply, replyLasts);
  }
  if (elapsed > heardAll + (playing.reply ? afterReply : afterQuietChat)) finish(now);
};

const playPassing = (now) => {
  const { object, size, startedAt } = playing;
  const { width, stageLeft, stageTop, flame } = measure();
  const progress = (now - startedAt) / (3000 + width * 2.2);
  const x = progress * (width + size + 24) - size - 12;
  const y = flame.top + flame.height * 0.62 + Math.sin(progress * 9) * 10 - size / 2;

  object.style.transform = `translate(${x}px, ${y}px) rotate(${Math.sin(progress * 7) * 7}deg)`;
  lookingAt = [stageLeft + x + size / 2, stageTop + y + size / 2];

  if (x + size / 2 >= flame.left + flame.width / 2) {
    object.remove();
    clearMessages();
    jump();
    say(playing.reply, replyLasts);
    finish(now + afterPassing);
  }
};

const play = (now) => {
  const scene = scenes[nextScene];
  nextScene = (nextScene + 1) % scenes.length;

  if (scene.chat) {
    clearMessages();
    hush();
    playing = { ...scene, startedAt: now };
  } else if (!calm.matches) {
    const object = document.getElementById(scene.passing).content.firstElementChild.cloneNode(true);
    stage.prepend(object);
    playing = { ...scene, object, size: object.getBoundingClientRect().width, startedAt: now };
  }
};

const look = (now) => {
  const target = pointer && now - pointerMovedAt < 1600 ? pointer : lookingAt;

  if (!target) {
    lookX.to = 0;
    lookY.to = 0;
    return;
  }

  const { left, top, width, height } = flame.getBoundingClientRect();
  const x = target[0] - (left + width / 2);
  const y = target[1] - (top + height * 0.75);
  const distance = Math.hypot(x, y) || 1;
  const pull = Math.min(1, distance / 160);

  lookX.to = (x / distance) * pull * 1.25;
  lookY.to = (y / distance) * pull * (y < 0 ? 1.3 : 0.75);
};

const blink = (now) => {
  if (now > blinkAt) {
    shutEyes(110);
    blinkAt = now + (Math.random() < 0.18 ? 260 : 2400 + Math.random() * 3600);
  }
  lids.to = now < eyesShutUntil ? 0.1 : 1;
};

const draw = () => {
  const tall = Math.max(0.7, 1 + squash.at * 0.28 + Math.min(0.08, hop.at * 0.05));
  const wide = 1 / tall;

  body.setAttribute(
    "transform",
    `translate(12 ${22.6 - hop.at * 2.6}) rotate(${lean.at}) scale(${wide} ${tall}) translate(-12 -22.6)`,
  );
  eyes.setAttribute(
    "transform",
    `translate(${lookX.at} ${18 + lookY.at}) scale(1 ${Math.max(0.08, lids.at)}) translate(0 -18)`,
  );
  ground.setAttribute("rx", (5.6 * wide) / (1 + hop.at * 0.35));
};

let drawnAt = performance.now();

const frame = (now) => {
  const seconds = Math.min(0.032, Math.max(0, now - drawnAt) / 1000);
  drawnAt = now;

  if (playing?.chat) playChat(now);
  else if (playing) playPassing(now);
  else if (now > playNextAt) play(now);

  look(now);
  blink(now);
  lean.to = calm.matches ? 0 : lookX.to * 2.6 + Math.sin(now / 1500) * 1.1;

  for (const each of springs) {
    each.step(seconds / 2);
    each.step(seconds / 2);
  }
  if (hop.at < 0) {
    squash.speed += hop.speed * 0.6;
    hop.at = 0;
    hop.speed = 0;
  }

  draw();
  requestAnimationFrame(frame);
};

const follow = (event) => {
  pointer = [event.clientX, event.clientY];
  pointerMovedAt = performance.now();
};

addEventListener("pointermove", follow, { passive: true });
addEventListener("pointerdown", follow, { passive: true });

body.addEventListener("pointerdown", () => {
  const now = performance.now();
  pokes = now - pokedAt < 900 ? pokes + 1 : 1;
  pokedAt = now;
  shutEyes(260);

  if (!calm.matches) {
    squash.speed -= 15;
    lean.speed += Math.random() < 0.5 ? -60 : 60;
  }
  if (pokes === 3) {
    pokes = 0;
    say("I’m busy keeping an eye on things.", 2200);
  }
});

document.getElementById("theme").addEventListener("click", () => {
  const { dataset } = document.documentElement;
  const isDark = dataset.theme ? dataset.theme === "dark" : dark.matches;

  dataset.theme = isDark ? "light" : "dark";
  localStorage.setItem("theme", dataset.theme);
  shutEyes(240);
});

document.getElementById("copy").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const message = document.getElementById("message");
  const copied = document.getElementById("copied");

  try {
    await navigator.clipboard.writeText(message.textContent.trim().replace(/\s+/g, " "));
  } catch {
    getSelection().selectAllChildren(message);
    return;
  }

  button.classList.add("done");
  copied.textContent = "Copied";
  jump();
  say("See you at home.", 2200);
  clearTimeout(uncopy);
  uncopy = setTimeout(() => {
    button.classList.remove("done");
    copied.textContent = "";
  }, 2200);
});

requestAnimationFrame(frame);
