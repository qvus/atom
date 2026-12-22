import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const BOARD = join(mkdtempSync(join(tmpdir(), "atom-ui-")), "board.json");
writeFileSync(
  BOARD,
  JSON.stringify([
    {
      id: randomUUID(),
      type: "note",
      text: "Старая main",
      color: "#fff39e",
      x: -150,
      y: 0,
    },
  ]),
);
const proc = spawn(process.execPath, ["server.js"], {
  env: {
    ...process.env,
    PORT: "0",
    HOST: "127.0.0.1",
    BOARD,
    ATOM_ADMIN_TOKEN: "",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const [data] = await once(proc.stdout, "data");
  const url = "http://127.0.0.1:" + data.toString().trim().split(" ").at(-1);
  browser = await chromium.launch({ channel: "chrome" });
  const errors = [];
  async function page(path = "/") {
    const p = await browser.newPage();
    p.setDefaultTimeout(4000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript(() => {
      const Native = window.WebSocket;
      window.WebSocket = class extends Native {
        constructor(...args) {
          super(...args);
          window.disconnectTest = () => this.close();
        }
      };
    });
    await p.goto(url + path);
    await p.waitForSelector("#people button");
    assert.equal(new URL(p.url()).hash, "");
    return p;
  }
  const a = await page();
  const click = (p, t) =>
    p.getByRole("button", { name: t, exact: true }).click();
  const close = (p) => click(p, "Закрыть");
  async function op(p, name, fn, status = 200) {
    const response = p.waitForResponse(
      (r) => new URL(r.url()).pathname === "/" + name,
    );
    await fn();
    const r = await response;
    assert.equal(r.status(), status);
    return r.json();
  }
  await a.mouse.dblclick(540, 405);
  assert.equal(await a.inputValue("textarea"), "Старая main");
  await click(a, "Отмена");
  const reconnect = a.waitForEvent("websocket");
  await op(a, "snapshot", () => a.evaluate(() => window.disconnectTest()));
  await reconnect;
  const other = await page();
  let attempts = 0;
  await a.route("**/edit?*", async (route) => {
    attempts++;
    if (attempts === 1) {
      const r = await other.request.post(url + "/edit?board=main", {
        data: {
          id: (
            await (
              await other.request.post(url + "/list?board=main", { data: {} })
            ).json()
          )[0].id,
          text: "Чужая версия",
          color: "#fff39e",
        },
      });
      assert.ok(r.ok());
    }
    await route.continue();
  });
  await a.mouse.dblclick(540, 405);
  await a.fill("textarea", "Моя версия");
  await op(a, "edit", () => click(a, "Готово"), 409);
  await a.locator("output").filter({ hasText: "Сверьте" }).waitFor();
  assert.equal(await a.inputValue("textarea"), "Моя версия");
  await click(a, "Отмена");
  await a.mouse.dblclick(540, 405);
  assert.equal(await a.inputValue("textarea"), "Чужая версия");
  assert.equal(attempts, 1);
  await click(a, "Отмена");
  await other.close();
  await a.click("#boards");
  await a.getByPlaceholder("Новая доска").fill("Тест");
  const room = await op(a, "create", () => click(a, "Создать"));
  await a.waitForSelector("#panel input[readonly]");
  await close(a);
  await a.waitForSelector('#boards[title="Владелец"]');
  const open = async (role) => {
    await a.click("#share");
    await a.selectOption("#panel select", role);
    const key = await op(a, "invite", () => click(a, "Создать ссылку"));
    await a.waitForSelector("#panel input[readonly]");
    await close(a);
    return page("/?board=" + room.board + "#" + key.token);
  };
  const b = await open("commenter");
  assert.equal(await b.getByTitle("Стикер").isVisible(), false);
  await a.click("#people button:first-child");
  await a.getByPlaceholder("Ваше имя").fill("Тестовый автор");
  await op(a, "profile", () => click(a, "Сохранить"));
  await b.getByTitle("Тестовый автор").click();
  await a.getByTitle("Увеличить").click();
  await b.getByTitle("Масштаб 100%").filter({ hasText: "120%" }).waitFor();
  await b.click("#follow");
  await a.getByTitle("В центр").click();
  await click(b, "Обсуждения");
  await b.getByPlaceholder("Комментарий к доске").fill("Вопрос");
  await op(b, "comment", () => click(b, "Отправить"));
  await close(b);
  await click(a, "Обсуждения");
  await click(a, "Ответить");
  await a.getByPlaceholder("Ваш ответ").fill("Ответ");
  await op(a, "comment", () => a.click(".compose button"));
  await op(a, "resolve", () => click(a, "Закрыть ветку"));
  await close(a);
  for (const [title, operation, x, y, body] of [
    ["Фрейм", "frame", 220, 200, "Проект"],
    ["Ромб", "shape", 280, 290],
    ["Чек-лист", "checklist", 500, 290, "Раз\nДва"],
  ]) {
    await click(a, title);
    await op(a, operation, async () => {
      await a.mouse.click(x, y);
      if (body) {
        await a.fill("textarea", body);
        await click(a, "Готово");
      }
    });
  }
  await op(a, "check", () => a.mouse.click(520, 312));
  if (process.env.ATOM_TEST_PREVIEW)
    await a.screenshot({ path: process.env.ATOM_TEST_PREVIEW });
  await a.mouse.click(350, 340);
  await a.keyboard.down("Shift");
  await a.mouse.click(255, 230);
  await a.keyboard.up("Shift");
  await op(a, "batch", () => click(a, "Прикрепить к фрейму"));
  await op(a, "undo", () => a.keyboard.press("Control+z"));
  await op(a, "redo", () => a.keyboard.press("Control+Shift+z"));
  await click(a, "История");
  await a.getByPlaceholder("Название точки").fill("До изменений");
  await op(a, "checkpoint", () => click(a, "Создать точку"));
  await a.getByText("До изменений", { exact: false }).waitFor();
  await close(a);
  await a.click("#boards");
  const doc = await op(a, "export", () => click(a, "Экспортировать .atom"));
  assert.equal(
    doc.items.find((o) => o.type === "shape").frameId,
    doc.items[0].id,
  );
  assert.equal(
    doc.items.find((o) => o.type === "checklist").entries[0].done,
    true,
  );
  a.on("dialog", (d) => d.accept());
  await op(a, "import", () =>
    a.setInputFiles("#panel input[type=file]", {
      name: "test.atom",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(doc)),
    }),
  );
  await click(a, "История");
  await op(a, "restore", () => click(a, "Восстановить"));
  await a.click("#share");
  await op(a, "revoke", () => click(a, "Отозвать"));
  await b.getByText("Нет доступа к доске").waitFor();
  assert.equal(await b.locator("#people button").count(), 0);
  await close(a);
  const viewer = await open("viewer");
  await click(viewer, "Обсуждения");
  assert.equal(await viewer.getByPlaceholder("Комментарий к доске").count(), 0);
  await close(viewer);
  await viewer.close();
  await a.click("#boards");
  await a.getByPlaceholder("Название доски").fill("Новая версия");
  await op(a, "rename", () => click(a, "Переименовать"));
  await a.click("#boards");
  await click(a, "Главная · main");
  await a.waitForSelector('#boards[title="Редактор"]');
  await a.click("#boards");
  await click(a, "Новая версия · Владелец");
  await a.waitForSelector('#boards[title="Владелец"]');
  assert.deepEqual(errors, []);
  console.log(
    "OK: legacy main, owner, commenter, threads, frame, shape, checklist, batch, undo/redo, checkpoints, .atom, revoke",
  );
} finally {
  await browser?.close();
  proc.kill();
}
