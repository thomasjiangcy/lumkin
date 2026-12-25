type Forms = Readonly<Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }>;

export const pluralIn = (language: string) => {
  const rules = new Intl.PluralRules(language);

  return (count: number, forms: Forms) => forms[rules.select(count)] ?? forms.other;
};
