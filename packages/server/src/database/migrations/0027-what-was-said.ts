interface Settled {
  readonly id: string;
  readonly action: {
    readonly kind: "email" | "invitation" | "share";
    readonly group?: { readonly name: string | null };
    readonly from?: ReadonlyArray<{ readonly kind: string; readonly id: string }>;
  };
  readonly state: "done" | "dropped" | "failed" | "unsure" | "outdated";
  readonly answer: string | null;
  readonly problem: string | null;
}

const alwaysAllowed = (id: string, { group, from = [] }: Settled["action"], answer: string) => {
  const what = from.map((source) => `${source.kind} ${source.id}`).join(", ");
  const name = group?.name ?? "the group";

  return answer === "calendar"
    ? `The owner pressed Always allow on card ${id}, for the whole calendar ${what} is on. ${name} can see all of that calendar from now on, until it's taken back with calendar__share.`
    : `The owner pressed Always allow on card ${id}. ${name} can use ${what} itself from now on, later changes included, until it's taken back with thread__stop_sharing.`;
};

const aboutSharing = ({ id, action, state, answer, problem }: Settled) => {
  switch (state) {
    case "done":
      return answer === null
        ? `The owner allowed card ${id}. You're telling the group now, if it still helps there.`
        : alwaysAllowed(id, action, answer);
    case "failed":
      return `The owner allowed card ${id}, but nothing was shared. What went wrong: "${problem}". They can still press Try again. Tell them what went wrong, and fix it if you can.`;
    case "unsure":
      return `The owner allowed card ${id}, but it isn't certain whether the group was told. What went wrong: "${problem}". Tell them so.`;
    case "outdated":
      return `Card ${id} was closed because it's out of date. Nothing was shared.`;
    case "dropped":
      return `The owner didn't allow card ${id}, so nothing was shared. Don't bring it up again unless they do.`;
  }
};

export const aboutCard = (settled: Settled) => {
  const { id, action, state, problem } = settled;

  if (action.kind === "share") {
    return aboutSharing(settled);
  }
  const place = action.kind === "email" ? "in their sent email" : "on their calendar";

  switch (state) {
    case "done":
      return `Card ${id} was sent.`;
    case "failed":
      return `Card ${id} wasn't sent. What went wrong: "${problem}". The owner can still press Send again. Tell them what went wrong, and fix it if you can.`;
    case "unsure":
      return `It isn't certain whether card ${id} was sent. What went wrong: "${problem}". Look ${place} before anything else, then tell the owner whether it went. Show it again only if it didn't.`;
    case "dropped":
    case "outdated":
      return `Card ${id} was discarded, so it wasn't sent. Leave it at that unless the owner asks.`;
  }
};

interface FromNook {
  readonly name: string;
  readonly state: "asking" | "published" | "failed";
  readonly text: string;
  readonly link: string;
  readonly error: { readonly reason?: string; readonly provider?: string } | null;
}

const services: Readonly<Record<string, string>> = {
  claude_plan: "Claude",
  chatgpt_plan: "ChatGPT",
  anthropic_api: "Anthropic",
  openai_api: "OpenAI",
};

const english = {
  between: " ",
  open: (name: string) => `Open ${name}`,
  unfinished: (name: string) => `${name} didn't finish.`,
  model: "The model couldn't answer this.",
  noAnswer: (service: string) => `${service} couldn't answer this.`,
  planUsedUp: (service: string) => `You've reached your ${service} plan's usage limit.`,
  planSignedOut: (service: string) => `Lumkin isn't signed in to your ${service} plan any more.`,
  because: {
    QuotaExhaustedError: (service: string) =>
      `Your ${service} account is out of credit or over its limit.`,
    AuthenticationError: (service: string) => `${service} didn't accept Lumkin's connection.`,
    RateLimitError: (service: string) => `${service} has had too many requests.`,
    InternalProviderError: (service: string) => `${service} had a problem on its side.`,
    NetworkError: (service: string) => `Lumkin couldn't reach ${service}.`,
    TimeoutError: (service: string) => `${service} took too long to reply.`,
    ContentPolicyError: (service: string) => `${service}'s content filter stopped the reply.`,
  },
};

const chinese: typeof english = {
  between: "",
  open: (name) => `打开${name}`,
  unfinished: (name) => `“${name}”没有完成。`,
  model: "模型没能回答。",
  noAnswer: (service) => `${service} 没能回答。`,
  planUsedUp: (service) => `你的 ${service} 套餐用量已达上限。`,
  planSignedOut: (service) => `Lumkin 的 ${service} 套餐登录已失效。`,
  because: {
    QuotaExhaustedError: (service) => `你的 ${service} 账户余额不足或已超出限额。`,
    AuthenticationError: (service) => `${service} 拒绝了 Lumkin 的连接。`,
    RateLimitError: (service) => `${service} 收到的请求太多了。`,
    InternalProviderError: (service) => `${service} 那边出了问题。`,
    NetworkError: (service) => `Lumkin 无法连接 ${service}。`,
    TimeoutError: (service) => `${service} 太久没有回复。`,
    ContentPolicyError: (service) => `${service} 的内容审核拦下了这条回复。`,
  },
};

const isKnown = (reason: string | undefined): reason is keyof typeof english.because =>
  reason !== undefined && reason in english.because;

const escaped = (words: string) => words.replace(/[\\`*_[\]<>#~|]/g, "\\$&");

const whyFailed = (words: typeof english, { reason, provider }: NonNullable<FromNook["error"]>) => {
  if (provider === undefined) {
    return words.model;
  }
  const service = services[provider] ?? provider;

  if (provider.endsWith("_plan") && reason === "QuotaExhaustedError") {
    return words.planUsedUp(service);
  }
  if (provider.endsWith("_plan") && reason === "AuthenticationError") {
    return words.planSignedOut(service);
  }
  return isKnown(reason) ? words.because[reason](service) : words.noAnswer(service);
};

const together = (...parts: ReadonlyArray<string>) =>
  parts.filter((part) => part !== "").join("\n\n");

export const fromNook = (
  language: string | undefined,
  { name, state, text, link, error }: FromNook,
) => {
  const words = language === "zh-Hans" ? chinese : english;

  switch (state) {
    case "asking":
      return `**${escaped(name)}**\n\n${text}`;
    case "published":
      return together(text, `[${escaped(words.open(name))}](${link})`);
    case "failed":
      return together(
        escaped(
          [words.unfinished(name), ...(error === null ? [] : [whyFailed(words, error)])].join(
            words.between,
          ),
        ),
        text,
      );
  }
};
