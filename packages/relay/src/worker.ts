import type { Env } from "./env.ts";
import { challenge, register } from "./register.ts";
import { send } from "./send.ts";

export { AppleToken } from "./apple-token.ts";

export default {
  fetch(request, env) {
    switch (`${request.method} ${new URL(request.url).pathname}`) {
      case "GET /v1/challenge":
        return challenge(env);
      case "POST /v1/register":
        return register(request, env);
      case "POST /v1/send":
        return send(request, env);
      default:
        return new Response(null, { status: 404 });
    }
  },
} satisfies ExportedHandler<Env>;
