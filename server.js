import { createServer } from "node:http";
import fs from "node:fs";
import { WebSocketServer } from "ws";
import { randomUUID } from "node:crypto";
import { networkInterfaces } from "node:os";
import { z } from "zod";
import { rules, cursor } from "./schema.js";
const file = process.env.BOARD || "board.json",
  port = Number(process.env.PORT || 3210);
let items = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : [];
const lan = Object.values(networkInterfaces())
  .flat()
  .find(
    (i) =>
      !i.internal &&
      i.family === "IPv4" &&
      i.address.match(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/),
  )?.address;
function send(event) {
  const msg = JSON.stringify(event);
  for (const c of ws.clients) if (c.readyState === 1) c.send(msg);
}
function apply(type, data) {
  if (!Object.hasOwn(rules, type)) throw Error();
  const p = z.object(rules[type]).parse(data);
  if (type === "list") return items;
  const find = (id) => items.find((o) => o.id === id && o.type !== "link");
  let obj,
    deleted = [];
  if (type === "remove")
    deleted = items
      .filter((o) => [o.id, o.a, o.b].includes(p.id))
      .map((o) => o.id);
  else if (p.id) {
    const old = find(p.id);
    if (!old || (type === "edit" && !["text", "note"].includes(old.type)))
      throw Error();
    obj = { ...old, ...p };
  } else {
    if (type === "link" && (!find(p.a) || !find(p.b) || p.a === p.b))
      throw Error();
    obj = { type, id: randomUUID(), ...p };
  }
  const next = items.filter((o) => !deleted.includes(o.id));
  if (obj) {
    const i = next.findIndex((o) => o.id === obj.id);
    next[i < 0 ? next.length : i] = obj;
  }
  fs.writeFileSync(file + ".tmp", JSON.stringify(next));
  fs.renameSync(file + ".tmp", file);
  items = next;
  send({ obj, deleted });
  return obj || { deleted };
}
const http = createServer(async (req, res) => {
  try {
    if (
      req.method === "POST" &&
      req.headers["content-type"] === "application/json"
    ) {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 6500000) throw Error();
      }
      res.end(JSON.stringify(apply(req.url.slice(1), JSON.parse(raw))));
      return;
    }
    const f = new Map([
      ["/", "index.html"],
      ["/dist.js", "dist.js"],
      ["/style.css", "style.css"],
    ]).get(req.url);
    if (!f) throw Error();
    res.setHeader(
      "Content-Type",
      f.endsWith("js")
        ? "text/javascript"
        : f.endsWith("css")
          ? "text/css"
          : "text/html; charset=utf-8",
    );
    res.end(fs.readFileSync(f));
  } catch {
    res.writeHead(400).end("Ошибка операции");
  }
});
const ws = new WebSocketServer({ server: http, maxPayload: 2048 });
ws.on("connection", (c) => {
  const id = randomUUID();
  c.send(
    JSON.stringify({
      items,
      id,
      lan,
      peers: [...ws.clients].map((s) => s.peer).filter(Boolean),
    }),
  );
  c.on("message", (raw) => {
    try {
      c.peer = { ...cursor.parse(JSON.parse(raw)), id };
      send({ peer: c.peer });
    } catch {}
  });
  c.on("close", () => send({ left: id }));
});
http.listen(port, process.env.HOST || "0.0.0.0", () =>
  console.log("Atom", lan, port),
);
