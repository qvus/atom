import { rules } from "./schema.js";
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const BOARD = mkdtempSync(tmpdir() + "/atom-") + "/test.json",
  HOST = "127.0.0.1",
  PORT = "13971",
  ATOM_URL = "http://" + HOST + ":" + PORT;
const proc = spawn(process.execPath, ["server.js"], {
  env: { ...process.env, BOARD, HOST, PORT },
  stdio: ["ignore", "pipe", "inherit"],
});
const client = new Client({ name: "test", version: "1" });
let browser;
try {
  await Promise.race([
    once(proc.stdout, "data"),
    once(proc, "exit").then(() => {
      throw Error("server stopped");
    }),
  ]);
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["mcp.js"],
      env: { ATOM_URL },
    }),
  );
  assert.equal(
    (await client.listTools()).tools.length,
    Object.keys(rules).length,
  );
  for (const name of Object.keys(rules))
    assert(
      readFileSync("skills/atom-" + name + "/SKILL.md", "utf8").includes(
        "name: atom-" + name,
      ),
    );
  const run = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    assert(!r.isError);
    return JSON.parse(r.content[0].text);
  };
  browser = await chromium.launch({ channel: "chrome" });
  const pages = await Promise.all(
    Array.from({ length: 5 }, async () => {
      const p = await browser.newPage();
      p.setDefaultTimeout(5000);
      p.on("pageerror", console.error);
      await p.goto(ATOM_URL);
      return p;
    }),
  );
  await Promise.all(
    pages.map((p) => p.waitForSelector("#people button:nth-child(5)")),
  );
  const [a, b] = pages;
  await a.getByTitle("Стикер").click();
  await a.mouse.click(400, 300);
  await a.fill("textarea", "Идея");
  await a.getByText("Готово").click();
  await Promise.all(
    pages.map((p) =>
      p.waitForFunction(
        () =>
          document
            .querySelector("canvas")
            .getContext("2d")
            .getImageData(410, 320, 1, 1).data[0] === 255,
      ),
    ),
  );
  const [note] = await run("list");
  const text = await run("text", {
    x: 100,
    y: 0,
    text: "План",
    color: "#ffffff",
  });
  await run("link", { a: note.id, b: text.id });
  await b.mouse.move(440, 350);
  await b.mouse.down();
  await b.mouse.move(510, 350);
  await b.mouse.up();
  await a.waitForFunction(
    () =>
      document
        .querySelector("canvas")
        .getContext("2d")
        .getImageData(410, 320, 1, 1).data[0] !== 255,
  );
  assert.equal(JSON.parse(readFileSync(BOARD))[0].x, note.x + 70);
  await run("remove", { id: note.id });
  assert.deepEqual(await run("list"), [text]);
  const [frame, shape] = await run("batch", {
    operations: [
      {
        type: "frame",
        data: {
          x: 0,
          y: 0,
          width: 300,
          height: 300,
          text: "frame",
          color: "#abcdef",
        },
      },
      {
        type: "shape",
        data: {
          x: 5,
          y: 5,
          width: 100,
          height: 100,
          kind: "rect",
          color: "#123123",
        },
      },
    ],
  });
  await run("attach", { id: shape.id, frameId: frame.id });
  await run("undo");
  await run("redo");
  assert.equal((await run("snapshot")).items.at(-1).frameId, frame.id);
  await run("checkpoint", { name: "before" });
  assert.equal((await run("checkpoints")).length, 1);
  console.log("OK: Chrome × 5, MCP, move, persistence, cascade");
} finally {
  await browser?.close();
  await client.close();
  proc.kill();
}
