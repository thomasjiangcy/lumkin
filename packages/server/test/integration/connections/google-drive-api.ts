import { createServer, type IncomingMessage } from "node:http";
import { Readable } from "node:stream";

import { Effect, Schema } from "effect";

export interface Kept {
  readonly id: string;
  readonly account: string;
  readonly name: string;
  readonly mimeType: string;
  readonly modifiedTime: string;
  readonly text?: string;
  readonly owner?: string;
  readonly folder?: string;
  readonly target?: string;
  readonly size?: number;
  readonly sheets?: Readonly<Record<string, ReadonlyArray<ReadonlyArray<string>>>>;
  readonly comments?: ReadonlyArray<object>;
  readonly tooLargeToConvert?: "markdown" | "everything";
  readonly withoutLinks?: true;
  readonly sizeUnknown?: true;
}

const UserInfo = Schema.Struct({ email: Schema.String });

const json = (status: number, body: unknown) => ({
  status,
  type: "application/json",
  body: JSON.stringify(body),
});

const no = (status: number, reason: string) =>
  json(status, { error: { code: status, message: reason, errors: [{ reason }] } });

const linkTo = ({ id }: Kept) => `https://drive.google.com/file/d/${id}/view`;

const exportsLinked = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

const shown = (file: Kept, all: ReadonlyArray<Kept>, url: string) => {
  const target = all.find(({ id }) => id === file.target);

  return {
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    modifiedTime: file.modifiedTime,
    webViewLink: linkTo(file),
    ...(file.sizeUnknown === true ? {} : { size: String(file.size ?? file.text?.length ?? 0) }),
    ...(file.tooLargeToConvert === undefined || file.withoutLinks === true
      ? {}
      : {
          exportLinks: Object.fromEntries(
            exportsLinked.map((type) => [type, `${url}/link/${file.id}?type=${type}`]),
          ),
        }),
    owners: [
      file.owner === undefined
        ? { displayName: file.account, me: true }
        : { displayName: file.owner, me: false },
    ],
    ...(target === undefined
      ? {}
      : { shortcutDetails: { targetId: target.id, targetMimeType: target.mimeType } }),
  };
};

const unquoted = (text = "") => text.replaceAll("\\'", "'").replaceAll("\\\\", "\\");

const startsAWord = (name: string, wanted: string) =>
  name
    .toLowerCase()
    .split(/\s+/)
    .some((word) => word.startsWith(wanted.toLowerCase()));

const matches = (file: Kept, condition: string): boolean => {
  if (condition.startsWith("(")) {
    return condition
      .slice(1, -1)
      .split(" or ")
      .some((each) => matches(file, each));
  }
  const [, value] = /'((?:[^'\\]|\\.)*)'/.exec(condition) ?? [];
  const wanted = unquoted(value);

  switch (condition.replace(/'(?:[^'\\]|\\.)*'/, "?")) {
    case "trashed = false":
      return true;
    case "fullText contains ?":
      return `${file.name} ${file.text ?? ""}`
        .toLowerCase()
        .includes(wanted.replaceAll('"', "").toLowerCase());
    case "name contains ?":
      return startsAWord(file.name, wanted);
    case "mimeType = ?":
      return file.mimeType === wanted;
    case "mimeType contains ?":
      return file.mimeType.startsWith(wanted);
    case "? in parents":
      return file.folder === wanted;
    case "sharedWithMe = true":
      return file.owner !== undefined;
    case "modifiedTime >= ?":
      return Date.parse(file.modifiedTime) >= Date.parse(wanted);
    case "modifiedTime < ?":
      return Date.parse(file.modifiedTime) < Date.parse(wanted);
    default:
      throw new Error(`Google doesn't know ${condition}`);
  }
};

const rowsIn = (
  sheets: NonNullable<Kept["sheets"]>,
  range: string,
): { readonly range: string; readonly values: ReadonlyArray<ReadonlyArray<string>> } => {
  const [, name = "", from, to] = /^'?(.+?)'?!(\d+):(\d+)$/.exec(range) ?? [];

  return { range, values: (sheets[name] ?? []).slice(Number(from) - 1, Number(to)) };
};

export class GoogleDriveApi {
  url = "";
  close: () => void = () => undefined;
  on = true;
  checksPermissionFirst = false;
  pageSize = 100;
  readonly asked: Array<string> = [];
  private readonly googleUrl: string;
  private readonly files: ReadonlyArray<Kept>;

  constructor(googleUrl: string, files: ReadonlyArray<Kept>) {
    this.googleUrl = googleUrl;
    this.files = files;
  }

  private async accountOf({ headers: { authorization = "" } }: IncomingMessage) {
    const ask = (path: string) => fetch(`${this.googleUrl}${path}`, { headers: { authorization } });
    const who = await ask("/oauth2/v2/userinfo");

    if (!who.ok) {
      return no(401, "authError");
    }
    const { email } = Schema.decodeUnknownSync(UserInfo)(await who.json());
    const off = this.on ? undefined : no(403, "accessNotConfigured");
    const notAllowed = (await ask("/drive/v3/files")).ok
      ? undefined
      : no(403, "insufficientPermissions");

    return (this.checksPermissionFirst ? (notAllowed ?? off) : (off ?? notAllowed)) ?? email;
  }

  async answer(request: IncomingMessage) {
    const { pathname, searchParams } = new URL(request.url ?? "", "http://drive");
    const account = await this.accountOf(request);

    this.asked.push(decodeURIComponent(request.url ?? ""));

    if (typeof account !== "string") {
      return account;
    }
    const mine = this.files.filter((file) => file.account === account);
    const [api, kind = "", id = "", action = ""] = pathname
      .replace("/drive/v3/", "drive/")
      .replace("/v4/", "sheets/")
      .split("/")
      .map(decodeURIComponent);

    if (kind === "files" && id === "") {
      return this.list(mine, searchParams);
    }
    if (pathname.startsWith("/link/")) {
      return this.linked(mine, pathname.slice("/link/".length), searchParams.get("type") ?? "");
    }
    const file = mine.find((each) => each.id === id.replace(/:.*$/, ""));

    if (file === undefined) {
      return no(404, "notFound");
    }
    if (api === "sheets") {
      return this.cells(file, action, searchParams, pathname);
    }
    if (action === "comments") {
      return json(200, { comments: file.comments ?? [] });
    }
    if (action === "export") {
      const as = searchParams.get("mimeType") ?? "";

      if (
        file.tooLargeToConvert === "everything" ||
        (file.tooLargeToConvert === "markdown" && as !== "text/plain")
      ) {
        return no(403, "exportSizeLimitExceeded");
      }
      return { status: 200, type: as, body: as.startsWith("text/") ? (file.text ?? "") : `${as}` };
    }
    return searchParams.get("alt") === "media"
      ? { status: 200, type: file.mimeType, body: this.contentsOf(file) }
      : json(200, shown(file, this.files, this.url));
  }

  sent = 0;

  private contentsOf({ text, size = 0 }: Kept) {
    if (text !== undefined) {
      return text;
    }
    const chunk = Buffer.alloc(1024 ** 2);
    const count = (bytes: number) => {
      this.sent += bytes;
    };

    return Readable.from(
      (function* () {
        for (let left = size; left > 0; left -= chunk.length) {
          count(chunk.length);
          yield chunk.subarray(0, Math.min(left, chunk.length));
        }
      })(),
    );
  }

  private linked(mine: ReadonlyArray<Kept>, id: string, type: string) {
    const file = mine.find((each) => each.id === id);

    return file?.tooLargeToConvert === "everything"
      ? { status: 200, type: "text/html", body: "Sign in" }
      : { status: 200, type, body: `linked ${type}` };
  }

  private list(mine: ReadonlyArray<Kept>, params: URLSearchParams) {
    const query = params.get("q") ?? "";

    if (query.includes("fullText") && params.has("orderBy")) {
      return no(403, "badRequest");
    }
    const conditions = query === "" ? [] : query.split(" and ");
    const from = Number(params.get("pageToken") ?? 0);
    const size = Math.min(Number(params.get("pageSize") ?? 100), this.pageSize);
    const found = mine
      .filter((file) => conditions.every((condition) => matches(file, condition)))
      .toSorted((one, other) => other.modifiedTime.localeCompare(one.modifiedTime));

    return json(200, {
      files: found.slice(from, from + size).map((file) => shown(file, this.files, this.url)),
      ...(from + size < found.length ? { nextPageToken: String(from + size) } : {}),
    });
  }

  private cells({ sheets = {} }: Kept, action: string, params: URLSearchParams, path: string) {
    if (action === "values:batchGet") {
      return json(200, {
        valueRanges: params.getAll("ranges").map((range) => rowsIn(sheets, range)),
      });
    }
    if (action === "values") {
      return json(200, rowsIn(sheets, decodeURIComponent(path.split("/").at(-1) ?? "")));
    }
    return json(200, {
      sheets: Object.entries(sheets).map(([title, rows]) => ({
        properties: { title, gridProperties: { rowCount: Math.max(rows.length, 1) } },
      })),
    });
  }
}

export const startGoogleDrive = (googleUrl: string, files: ReadonlyArray<Kept> = []) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<GoogleDriveApi>((started) => {
          const api = new GoogleDriveApi(googleUrl, files);
          const http = createServer((request, response) => {
            void api.answer(request).then(({ status, type, body }) => {
              response.writeHead(status, { "content-type": type });
              if (body instanceof Readable) {
                response.on("close", () => body.destroy());
                body.pipe(response);
              } else {
                response.end(body);
              }
            });
          });

          http.listen(0, "127.0.0.1", () => {
            const address = http.address();

            api.url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
            api.close = () => {
              http.closeAllConnections();
              http.close();
            };
            started(api);
          });
        }),
    ),
    (api) => Effect.sync(() => api.close()),
  );
