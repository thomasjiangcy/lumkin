export const askedAgain = (message: string, answer: object, problems: ReadonlyArray<string>) =>
  `${message}

# Your last answer

${JSON.stringify(answer)}

# What's wrong with it

${problems.join("\n")}

Fix these, and give the whole answer again.`;
