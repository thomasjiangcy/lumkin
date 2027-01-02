import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";

import { expect, it } from "vitest";

import { entryTo, passingOn } from "./showing.ts";

const listening = async (server: Server) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  return typeof address === "object" && address !== null ? address.port : 0;
};

it("passes a tried site on, without ever giving it Lumkin's cookies or taking them from it", async () => {
  const heard: Array<{ readonly cookie: string | undefined; readonly host: string | undefined }> =
    [];
  const site = createServer(({ headers }, response) => {
    heard.push({ cookie: headers.cookie, host: headers.host });
    response.setHeader("set-cookie", ["__Host-lumkin_session=theirs; Path=/", "theme=dark"]);
    response.end("The site");
  });

  site.on("upgrade", ({ headers }, socket) => {
    heard.push({ cookie: headers.cookie, host: headers.host });
    socket.end(
      "HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\nhello",
    );
  });
  const port = await listening(site);
  const front = passingOn((key) => (key === "hers" ? `http://127.0.0.1:${port}` : null));
  const at = await listening(front);
  const cookie =
    "theme=light; __Host-lumkin_session=secret; __Host-lumkin_visitor=secret; lumkin_site=hers";

  const reply = await fetch(`http://127.0.0.1:${at}/`, { headers: { cookie } });

  expect(await reply.text()).toBe("The site");
  expect(reply.headers.getSetCookie()).toEqual(["theme=dark"]);

  const socket = connect(at, "127.0.0.1");
  let said = "";

  socket.on("data", (chunk) => (said += String(chunk)));
  socket.write(
    `GET / HTTP/1.1\r\nhost: outside\r\nconnection: Upgrade\r\nupgrade: websocket\r\ncookie: ${cookie}\r\n\r\n`,
  );
  await once(socket, "close");

  expect(said).toContain("101 Switching Protocols");
  expect(said).toContain("hello");
  expect(heard).toEqual([
    { cookie: "theme=light", host: `127.0.0.1:${port}` },
    { cookie: "theme=light", host: `127.0.0.1:${port}` },
  ]);

  const without = await fetch(`http://127.0.0.1:${at}/`);
  const entering = (key: string, path: string) =>
    fetch(`http://127.0.0.1:${at}${entryTo({ key, path })}`, { redirect: "manual" });
  const [hers, guessed, elsewhere] = await Promise.all([
    entering("hers", "/start?a=1"),
    entering("guessed", "/"),
    entering("hers", "//example.com"),
  ]);

  expect([without.status, hers.status, guessed.status, elsewhere.status]).toEqual([
    404, 302, 404, 404,
  ]);
  expect(hers.headers.get("location")).toBe("/start?a=1");
  expect(hers.headers.get("set-cookie")).toContain("lumkin_site=hers; Path=/; HttpOnly");
  front.close();
  site.close();
});
