const hour = 3;

export const lastNight = (now: number, zone: string) => {
  const today = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone).toPlainDate();
  const nightOf = (day: Temporal.PlainDate) =>
    day.toZonedDateTime({ timeZone: zone, plainTime: { hour } }).epochMilliseconds;
  const tonight = nightOf(today);

  return tonight <= now ? tonight : nightOf(today.subtract({ days: 1 }));
};
