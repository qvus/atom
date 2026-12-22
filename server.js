import { createServer } from "node:http";
import fs from "node:fs";
import { WebSocketServer } from "ws";
import { randomUUID } from "node:crypto";
import { networkInterfaces } from "node:os";
import { z } from "zod";
import { cursor } from "./schema.js";
import {
  access,
  create,
  execute,
  hash,
  load,
  secret,
  snapshot,
} from "./boards.js";
import { ensure } from "./operations.js";

const port = Number(process.env.PORT || 3210);
const lan = Object.values(networkInterfaces())
  .flat()
  .find(
    (i) =>
      !i.internal &&
      i.family === "IPv4" &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address),
  )?.address;
const files = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/dist.js", ["dist.js", "text/javascript"]],
  ["/style.css", ["style.css", "text/css"]],
]);
const main = load("main");
function identity(req, res) {
  if (req.headers.origin)
    ensure(
      new URL(req.headers.origin).host === req.headers.host,
      403,
      "origin_denied",
    );
  const url = new URL(req.url, "http://localhost");
  const id = url.searchParams.get("board") ?? "main";
  const token =
    req.headers.authorization?.replace(/^Bearer /, "") ||
    req.headers["sec-websocket-protocol"]?.match(
      /^atom\.([a-f0-9]{64})$/,
    )?.[1] ||
    "";
  const room = id === "main" ? main : load(id);
  const role = access(room, token);
  let client =
    req.headers["x-atom-client"] ||
    req.headers.cookie?.match(
      /(?:^|; *)atom_client=([a-f0-9]{64})(?:;|$)/,
    )?.[1];
  if (!client) {
    client = secret();
    res?.setHeader(
      "Set-Cookie",
      "atom_client=" +
        client +
        "; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000",
    );
  }
  ensure(/^[a-zA-Z0-9_-]{16,128}$/.test(client));
  return {
    room,
    modern: url.searchParams.get("v") === "2" || url.searchParams.has("board"),
    token,
    who: { role, id: hash(JSON.stringify([token, client])) },
    op: url.pathname.slice(1),
  };
}
function broadcast(room, event) {
  const raw = JSON.stringify(event);
  for (const c of ws.clients)
    if (c.room === room && c.readyState === 1) {
      if (c.bufferedAmount > 8 * 1024 * 1024) c.terminate();
      else c.send(raw);
    }
}
function initial(c) {
  const state = snapshot(c.room, c.who);
  if (!c.modern) {
    const visible = new Set(
      state.items
        .filter((o) => ["note", "text", "draw", "image"].includes(o.type))
        .map((o) => o.id),
    );
    state.items = state.items.filter(
      (o) =>
        visible.has(o.id) ||
        (o.type === "link" && visible.has(o.a) && visible.has(o.b)),
    );
  }
  return {
    ...state,
    id: c.id,
    lan,
    peers: [...ws.clients]
      .filter((p) => p.room === c.room && p.peer)
      .map((p) => p.peer),
  };
}
function update(room, prior, op) {
  const s = room.state;
  if (
    s.items !== prior.items &&
    ["note", "text", "draw", "image", "edit", "move", "remove"].includes(op)
  ) {
    const old = new Map(prior.items.map((o) => [o.id, o]));
    const changed = s.items.filter((o) => old.get(o.id) !== o);
    const ids = new Set(s.items.map((o) => o.id));
    const deleted = prior.items.filter((o) => !ids.has(o.id)).map((o) => o.id);
    if (
      !changed.length ||
      (changed.length === 1 &&
        ["note", "text", "image", "draw"].includes(changed[0].type))
    ) {
      broadcast(room, { rev: s.rev, obj: changed[0], deleted });
      return;
    }
  }
  for (const c of ws.clients) {
    if (c.room !== room || c.readyState !== 1) continue;
    if (c.bufferedAmount > 8 * 1024 * 1024) {
      c.terminate();
      continue;
    }
    if (op === "revoke") {
      try {
        access(room, c.token);
      } catch {
        c.close(4003, "revoked");
        continue;
      }
    }
    if (s.items !== prior.items) c.send(JSON.stringify(initial(c)));
    else
      c.send(
        JSON.stringify({
          rev: s.rev,
          event: op,
          name: s.name,
          ...(s.comments !== prior.comments ? { comments: s.comments } : {}),
        }),
      );
  }
}
const http = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET") {
      const f = files.get(url.pathname);
      ensure(f, 404);
      if (
        f[0] === "index.html" &&
        !/(?:^|; *)atom_client=[a-f0-9]{64}(?:;|$)/.test(
          req.headers.cookie || "",
        )
      )
        res.setHeader(
          "Set-Cookie",
          "atom_client=" +
            secret() +
            "; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000",
        );
      res.setHeader("Content-Type", f[1]);
      res.end(fs.readFileSync(f[0]));
      return;
    }
    res.setHeader("Content-Type", "application/json");
    ensure(
      req.method === "POST" &&
        req.headers["content-type"]?.split(";")[0] === "application/json",
      415,
    );
    const { room, who, op, token } = identity(req, res);
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      raw += chunk;
      ensure(raw.length <= 34000000, 413);
    }
    const data = JSON.parse(raw);
    ensure(data && typeof data === "object" && !Array.isArray(data));
    access(room, token);
    const prior = room.state;
    let result;
    if (op === "boards") {
      const known = z
        .array(z.object({ board: z.uuid(), token: z.string().max(256) }))
        .max(100)
        .parse(data.known ?? []);
      result = [];
      for (const entry of known) {
        try {
          const target = load(entry.board);
          const role = access(target, entry.token);
          result.push({
            board: entry.board,
            name: target.state.name,
            role,
            rev: target.state.rev,
          });
        } catch (e) {
          if (![403, 404].includes(e.status)) throw e;
        }
      }
    } else if (op === "create") {
      ensure(["owner", "editor"].includes(who.role), 403);
      result = create(data.name);
    } else
      result = execute(room, who, op, data, req.headers["x-atom-revision"]);
    res.setHeader("X-Atom-Revision", String(room.state.rev));
    if (prior !== room.state) update(room, prior, op);
    res.end(JSON.stringify(result));
  } catch (e) {
    const code =
      e.status ||
      (e instanceof z.ZodError ||
      e instanceof SyntaxError ||
      e instanceof TypeError
        ? 400
        : 500);
    if (code === 500) console.error(e.code || e.name);
    res.writeHead(code, { "Content-Type": "application/json" }).end(
      JSON.stringify({
        error: e.status
          ? e.message
          : code === 500
            ? "server_error"
            : "invalid_request",
      }),
    );
  }
});
const ws = new WebSocketServer({ noServer: true, maxPayload: 4096 });
http.on("upgrade", (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  try {
    const auth = identity(req);
    ws.handleUpgrade(req, socket, head, (c) => {
      Object.assign(c, auth, { id: randomUUID() });
      c.send(JSON.stringify(initial(c)));
      c.on("error", () => c.terminate());
      c.on("message", (raw) => {
        try {
          if (c.readyState !== 1) return;
          const peer = cursor.parse(JSON.parse(raw));
          c.peer = {
            ...peer,
            name: c.room.state.profiles[c.who.id]?.name ?? peer.name,
            id: c.id,
            role: c.who.role,
            avatar: c.room.state.profiles[c.who.id]?.avatar,
          };
          const { avatar, ...summary } = c.peer;
          const changed = avatar !== c.lastAvatar;
          c.lastAvatar = avatar;
          broadcast(c.room, {
            peer: changed ? { ...summary, avatar: avatar ?? null } : summary,
          });
        } catch {}
      });
      c.on("close", () => broadcast(c.room, { left: c.id }));
    });
  } catch {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
  }
});
http.listen(port, process.env.HOST || "0.0.0.0", () =>
  console.log("Atom", lan, http.address().port),
);
