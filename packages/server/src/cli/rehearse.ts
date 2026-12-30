import { Effect } from "effect";

import { giveWay } from "#programs.ts";
import { rehearseOn } from "#releases/rehearsal.ts";

export const rehearse = (data: string) => Effect.andThen(giveWay, rehearseOn(data));
