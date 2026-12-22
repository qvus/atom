import { test } from "node:test";
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import { randomUUID } from "node:crypto";

test(
  "rooms, access, history, comments, reconnect and persistence",
  { timeout: 20000 },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/atom-api-");
    let server, base;
    async function start() {
      server = spawn(process.execPath, ["server.js"], {
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: "0",
          BOARD: dir + "/data.json",
          ATOM_ADMIN_TOKEN: "",
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const [line] = await once(server.stdout, "data");
      base = "http://127.0.0.1:" + line.toString().trim().split(" ").at(-1);
    }
    async function stop() {
      if (server?.exitCode === null && !server.killed) {
        server.kill();
        await once(server, "exit");
      }
    }
    t.after(async () => {
      await stop();
      rmSync(dir, { recursive: true, force: true });
    });
    await start();
    function actor(board = "main", token = "") {
      const client = randomUUID();
      return async (op, data = {}, status = 200, rev) => {
        const res = await fetch(base + "/" + op + "?board=" + board, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Atom-Client": client,
            ...(token ? { Authorization: "Bearer " + token } : {}),
            ...(rev != null ? { "X-Atom-Revision": String(rev) } : {}),
          },
          body: JSON.stringify(data),
        });
        const value = await res.json();
        assert.equal(
          res.status,
          status,
          op + " " + JSON.stringify(value).slice(0, 140),
        );
        return value;
      };
    }
    const root = actor();
    const { board, token } = await root("create", { name: "team" });
    const a = actor(board, token);
    assert.equal(
      (await root("boards", { known: [{ board, token }] }))[0].role,
      "owner",
    );
    assert.deepEqual(
      await root("boards", { known: [{ board, token: "wrong" }] }),
      [],
    );
    const editor = await a("invite", { role: "editor" });
    const b = actor(board, editor.token);
    const guest = await a("invite", { role: "viewer" });
    const viewer = actor(board, guest.token);
    const c = actor(board, (await a("invite", { role: "commenter" })).token);
    const data = { text: "A", x: 0, y: 0, color: "#abcdef" };
    await actor(board)("list", {}, 403);
    await viewer("note", data, 403);
    await b("invite", { role: "editor" }, 403);
    const socket = new WebSocket(
      base.replace("http", "ws") + "/?board=" + board,
      "atom." + guest.token,
    );
    const [raw] = await once(socket, "message");
    assert.equal(JSON.parse(raw).role, "viewer");
    const closing = once(socket, "close");
    await a("revoke", { id: guest.id });
    assert.equal((await closing)[0], 4003);
    await viewer("list", {}, 403);
    const note = await a("note", data);
    assert.deepEqual(await root("list"), []);
    await b("note", data, 409, 0);
    await b("text", data);
    await a("undo");
    assert.equal((await a("list"))[0].type, "text");
    await a("redo");
    await b("move", { id: note.id, x: 99, y: 1 });
    await a("undo", {}, 409);
    await c("move", { id: note.id, x: 2, y: 3 }, 403);
    await c("profile", { name: "Q" });
    const comment = await c("comment", { text: "?", objectId: note.id });
    assert.equal(comment.name, "Q");
    await b("comment", { parentId: comment.id, text: "answer" });
    await b("resolve", { id: comment.id, resolved: true });
    const checkpoint = await a("checkpoint", { name: "copy" });
    const frame = await a("frame", { ...data, width: 100, height: 100 });
    await a("attach", { id: note.id, frameId: frame.id });
    await a("move", { id: frame.id, x: 10, y: 20 });
    assert.equal((await a("list")).find((o) => o.id === note.id).x, 109);
    const before = await a("export");
    await b(
      "batch",
      {
        operations: [
          { type: "note", data },
          { type: "move", data: { id: randomUUID(), x: 1, y: 2 } },
        ],
      },
      404,
    );
    assert.deepEqual(await a("export"), before);
    await b("import", before, 403);
    await a("restore", { id: checkpoint.id });
    assert.equal((await a("list")).length, 2);
    await a("import", before);
    await root("note", data);
    await stop();
    await start();
    assert.deepEqual(await a("export"), before);
    assert.equal((await a("comments"))[0].resolved, true);
    assert.equal((await root("list")).length, 1);
    await root("undo");
    assert.equal((await root("list")).length, 0);
    await viewer("snapshot", {}, 403);
  },
);
