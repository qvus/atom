import { session } from "./session.js";
import {
  createElement,
  MousePointer2,
  Hand,
  Type,
  StickyNote,
  Pencil,
  Image,
  MoveUpRight,
  Minus,
  Plus,
  Scan,
  Copy,
  Trash2,
  Link,
  Upload,
  SquarePen,
  Frame,
  Square,
  Circle,
  Diamond,
  ListChecks,
  MessageCircle,
  Paperclip,
  Unlink,
  History,
  Undo2,
  Redo2,
} from "lucide";
const $ = (s) => document.querySelector(s),
  canvas = $("canvas"),
  ctx = canvas.getContext("2d"),
  bar = $("aside"),
  dialog = $("dialog"),
  palette = [
    "#bbc7ff",
    "#fff39e",
    "#b6fac8",
    "#ffc2d7",
    "#dbbcff",
    "#ffffff",
    "#619aff",
  ];
let objects = [],
  peers = {},
  me,
  lan,
  socket,
  tool = "select",
  selected,
  drag,
  scale = 1,
  X = innerWidth / 2,
  Y = innerHeight / 2,
  mouse = { x: 0, y: 0 },
  last = 0,
  timer;
let name =
    localStorage.atomName || "Гость " + Math.floor(Math.random() * 900 + 100),
  color = ["#3969ed", "#ad489a", "#20856d", "#b56125"][
    Math.floor(Math.random() * 4)
  ];
function toast(t) {
  const host = $("dialog[open]") || document.body;
  document.querySelectorAll("output").forEach((n) => n.remove());
  const el = document.createElement("output");
  host.append(el);
  el.hidden = false;
  el.textContent = t;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), 3200);
}
let role,
  boardName,
  comments = [],
  avatar,
  following,
  group = [],
  panelView;
const roles = {
  viewer: "Просмотр",
  commenter: "Комментарии",
  editor: "Редактор",
  owner: "Владелец",
};
const editable = () => role === "editor" || role === "owner";
const visible = (o) =>
  ["note", "text", "image", "draw", "frame", "shape", "checklist"].includes(
    o?.type,
  );
const ids = () => (selected ? [selected, ...group] : []);
const api = session({ receive, reset, notify: toast, denied });
const call = api.request;
function reset() {
  dialog.close();
  panel.close();
  objects = [];
  comments = [];
  peers = {};
  role = following = me = drag = avatar = null;
  track();
  images.clear();
  scale = 1;
  X = innerWidth / 2;
  Y = innerHeight / 2;
  $("#people").replaceChildren();
  $("#boards").textContent = "Доски";
  permissions();
  choose("select");
}
function permissions() {
  for (const b of $("nav").children)
    b.hidden = !editable() && !["select", "hand"].includes(b.dataset.tool);
  for (const b of document.querySelectorAll(".write")) b.hidden = !editable();
  $("#share").hidden =
    role !== "owner" && !(role === "editor" && api.current().board === "main");
  $("#boards").title = roles[role] || "Доски";
}
function presence() {
  api.send({
    ...mouse,
    name,
    color,
    selection: ids(),
    camera: {
      x: (innerWidth / 2 - X) / scale,
      y: (innerHeight / 2 - Y) / scale,
      scale,
    },
    action: dialog.open
      ? "edit"
      : drag?.points
        ? "draw"
        : drag?.id
          ? "move"
          : "idle",
  });
}
function track() {
  const p = peers[following];
  $("#follow").hidden = !p;
  if (!p) {
    following = null;
    return;
  }
  $("#follow").textContent = "Следую за " + p.name + " ×";
  const c = p.camera || p;
  scale = c.scale || scale;
  X = innerWidth / 2 - c.x * scale;
  Y = innerHeight / 2 - c.y * scale;
}
function people() {
  $("#people").replaceChildren();
  for (const p of Object.values(peers).sort(
    (a, b) => Number(b.id === me) - Number(a.id === me),
  )) {
    const btn = button("#people", null, p.name, () => {
      if (p.id === me) return profile();
      following = following === p.id ? null : p.id;
      track();
      paint();
    });
    btn.style.background = p.color;
    if (p.avatar) {
      const img = document.createElement("img");
      img.src = p.avatar;
      img.alt = "";
      btn.append(img);
    } else btn.textContent = p.name.slice(0, 1).toUpperCase();
  }
}
function receive(m) {
  if (m.items) {
    objects = m.items;
    const sources = new Set(
      objects.filter((o) => o.type === "image").map((o) => o.src),
    );
    for (const src of images.keys()) if (!sources.has(src)) images.delete(src);
    role = m.role;
    comments = m.comments;
    name = m.profile?.name || localStorage.atomName || name;
    avatar = m.profile?.avatar;
    if (m.id) {
      me = m.id;
      lan = m.lan;
      peers = Object.fromEntries(m.peers.map((p) => [p.id, p]));
      people();
      presence();
    }
    permissions();
  }
  if (m.event === "profile") presence();
  if (m.name) {
    boardName = m.name;
    $("#boards").textContent = m.name + " ▾";
  }
  if (m.deleted) objects = objects.filter((o) => !m.deleted.includes(o.id));
  if (m.obj) {
    const i = objects.findIndex((o) => o.id === m.obj.id);
    objects[i < 0 ? objects.length : i] = m.obj;
  }
  if (m.comments) {
    comments = m.comments;
    if (panel.open && panelView === "comments") threads();
  }
  if (m.peer) {
    const p = m.peer,
      old = peers[p.id];
    peers[p.id] = { ...old, ...p };
    if (old?.name !== p.name || "avatar" in p) people();
  }
  if (m.left) {
    delete peers[m.left];
    people();
  }
  if (following) track();
  if (selected && !visible(get(selected))) {
    selected = null;
    group = [];
  }
  group = group.filter((id) => visible(get(id)));
  if (m.items && selected && tool === "select" && !drag)
    select(get(selected), group);
  paint();
}
function icon(i) {
  return createElement(i, { width: 20, height: 20, "stroke-width": 1.8 });
}
function button(parent, i, title, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  if (i) b.append(icon(i));
  b.onclick = fn;
  $(parent).append(b);
  return b;
}
const get = (id) => objects.find((o) => o.id === id);
function box(o) {
  let { x, y } = o,
    w = 184,
    h = 148;
  if (["frame", "shape"].includes(o.type))
    return { x, y, w: o.width, h: o.height };
  if (o.type === "checklist")
    return { x, y, w: 264, h: 24 + 32 * Math.max(1, o.entries.length) };
  if (o.type === "image") {
    w = 260;
    h = w * o.ratio;
  }
  if (o.type === "draw") {
    const xs = o.points.map((p) => p[0]),
      ys = o.points.map((p) => p[1]);
    x += Math.min(...xs) - 5;
    y += Math.min(...ys) - 5;
    w = Math.max(...xs) - Math.min(...xs) + 10;
    h = Math.max(...ys) - Math.min(...ys) + 10;
  }
  if (o.type === "text") {
    w = 280;
    h = 40;
  }
  if (["note", "text"].includes(o.type)) {
    ctx.font = o.type === "note" ? "600 21px Arial" : "500 25px Arial";
    const lines = [];
    for (const row of o.text.split("\n")) {
      let line = "";
      for (const ch of row) {
        if (ctx.measureText(line + ch).width > w - 24) {
          lines.push(line);
          line = "";
        }
        line += ch;
      }
      lines.push(line);
    }
    h = Math.max(h, lines.length * 29 + 24);
    return { x, y, w, h, lines };
  }
  return { x, y, w, h };
}
function rect(x, y, w, h, r, c) {
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}
const images = new Map();
function render(o) {
  const { x, y, w, h, lines } = box(o);
  if (o.type === "frame") {
    rect(x, y, w, h, 10, o.color + "0c");
    ctx.strokeStyle = o.color;
    ctx.lineWidth = 2 / scale;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = o.color;
    ctx.font = "600 16px Arial";
    ctx.textAlign = "left";
    ctx.fillText(o.text, x + 8, y - 8, Math.max(1, w - 12));
  } else if (o.type === "shape") {
    ctx.fillStyle = o.color;
    ctx.beginPath();
    if (o.kind === "ellipse")
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else if (o.kind === "diamond") {
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w / 2, y + h);
      ctx.lineTo(x, y + h / 2);
    } else ctx.roundRect(x, y, w, h, 11);
    ctx.fill();
  } else if (o.type === "checklist") {
    rect(x, y, w, h, 12, "#252b36");
    ctx.font = "16px Arial";
    ctx.textAlign = "left";
    o.entries.forEach((entry, i) => {
      const top = y + 12 + i * 32;
      rect(x + 12, top + 3, 19, 19, 5, entry.done ? "#2865ff" : "#485267");
      ctx.fillStyle = "#fff";
      if (entry.done) ctx.fillText("✓", x + 15, top + 18);
      ctx.fillStyle = entry.done ? "#9aa7bf" : "#f4f6ff";
      ctx.fillText(entry.text, x + 41, top + 18, w - 52);
    });
  } else if (o.type === "draw") {
    ctx.beginPath();
    for (const [a, b] of o.points) ctx.lineTo(o.x + a, o.y + b);
    ctx.lineWidth = 4;
    ctx.strokeStyle = o.color;
    ctx.stroke();
  } else if (o.type === "image") {
    let img = images.get(o.src);
    if (!img) {
      img = new window.Image();
      img.onload = paint;
      images.set(o.src, img);
      img.src = o.src;
    }
    if (img.naturalWidth) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 12);
      ctx.clip();
      ctx.drawImage(img, x, y, w, h);
      ctx.restore();
    }
  } else {
    if (o.type === "note") rect(x, y, w, h, 13, o.color);
    ctx.fillStyle = o.type === "note" ? "#191c27" : o.color;
    ctx.textAlign = "center";
    lines.forEach((l, i) =>
      ctx.fillText(
        l,
        x + w / 2,
        y + h / 2 + (i - (lines.length - 1) / 2) * 29 + 8,
      ),
    );
  }
}
function arrow(o) {
  const a = get(o.a),
    b = get(o.b);
  if (!visible(a) || !visible(b)) return;
  const u = box(a),
    v = box(b),
    x = u.x + u.w / 2,
    y = u.y + u.h / 2,
    dx = v.x + v.w / 2 - x,
    dy = v.y + v.h / 2 - y;
  const t = 1 - 0.5 / Math.max(Math.abs(dx) / v.w, Math.abs(dy) / v.h);
  if (t <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(dy, dx));
  const d = Math.hypot(dx, dy) * t;
  ctx.strokeStyle = "#a4afc9";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(d, 0);
  ctx.lineTo(d - 10, -6);
  ctx.moveTo(d, 0);
  ctx.lineTo(d - 10, 6);
  ctx.stroke();
  ctx.restore();
}
function paint() {
  const r = devicePixelRatio;
  ctx.setTransform(r, 0, 0, r, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  let step = 24 * scale;
  while (step < 14) step *= 2;
  ctx.fillStyle = "#353943";
  for (let i = X % step; i < innerWidth; i += step)
    for (let j = Y % step; j < innerHeight; j += step)
      ctx.fillRect(i, j, 1.6, 1.6);
  ctx.save();
  ctx.translate(X, Y);
  ctx.scale(scale, scale);
  ctx.lineCap = "round";
  objects.filter((o) => o.type === "frame").forEach(render);
  objects.filter((o) => o.type === "link").forEach(arrow);
  objects.filter((o) => visible(o) && o.type !== "frame").forEach(render);
  for (const p of [
    ...Object.values(peers).filter((p) => p.id !== me),
    { selection: group, color: "#4181ff" },
  ]) {
    for (const id of p.selection || []) {
      const o = get(id);
      if (!visible(o)) continue;
      const { x, y, w, h } = box(o);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2 / scale;
      ctx.strokeRect(x, y, w, h);
    }
  }

  if (drag?.points) render(drag);
  const obj = get(selected);
  bar.hidden = !obj || !!drag;
  if (obj) {
    const { x, y, w, h } = box(obj);
    ctx.strokeStyle = "#4181ff";
    ctx.lineWidth = 2 / scale;
    ctx.strokeRect(x, y, w, h);
    for (const i of [x, x + w])
      for (const j of [y, y + h])
        rect(i - 4 / scale, j - 4 / scale, 8 / scale, 8 / scale, 1, "#488aff");
    bar.style.left =
      Math.max(
        5,
        Math.min(
          innerWidth - bar.offsetWidth - 6,
          X + (x + w / 2) * scale - bar.offsetWidth / 2,
        ),
      ) + "px";
    bar.style.top = Math.max(65, Y + y * scale - 66) + "px";
  }
  ctx.restore();
  for (const p of Object.values(peers)) {
    if (p.id === me) continue;
    const x = X + p.x * scale,
      y = Y + p.y * scale;
    ctx.fillStyle = p.color;
    ctx.fill(new Path2D("M" + x + " " + y + "l7 21 4 -10 10 -4Z"));
    ctx.font = "bold 13px Arial";
    ctx.textAlign = "left";
    const label =
      p.name +
      ({ edit: " · правит", move: " · двигает", draw: " · рисует" }[p.action] ||
        "");
    rect(x + 12, y + 18, ctx.measureText(label).width + 44, 28, 14, p.color);
    rect(x + 15, y + 21, 22, 22, 11, "#ffffff44");
    ctx.fillStyle = "white";
    ctx.fillText(p.name[0], x + 21, y + 37);
    ctx.fillText(label, x + 41, y + 37);
  }
  zoomLabel.textContent = Math.round(scale * 100) + "%";
}
function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  canvas.style.width = innerWidth + "px";
  canvas.style.height = innerHeight + "px";
  paint();
}
function choose(t) {
  tool = t;
  if (t !== "link") {
    selected = null;
    group = [];
  }
  presence();
  for (const b of $("nav").children)
    b.classList.toggle("active", b.dataset.tool === t);
  canvas.style.cursor =
    t === "select" ? "default" : t === "hand" ? "grab" : "crosshair";
  paint();
}
for (const [t, i, label] of [
  ["select", MousePointer2, "Выбор"],
  ["hand", Hand, "Перемещение"],
  ["text", Type, "Текст"],
  ["note", StickyNote, "Стикер"],
  ["draw", Pencil, "Рисунок"],
  ["link", MoveUpRight, "Связь"],
  ["image", Image, "Картинка"],
  ["frame", Frame, "Фрейм"],
  ["rect", Square, "Прямоугольник"],
  ["ellipse", Circle, "Эллипс"],
  ["diamond", Diamond, "Ромб"],
  ["checklist", ListChecks, "Чек-лист"],
])
  button("nav", i, label, () => {
    if (t === "image") $("input").click();
    else {
      choose(t);
      if (t === "link") toast("Выберите начало и конец связи");
    }
  }).dataset.tool = t;
function batch(type, list, fields = () => ({})) {
  const operations = list.map((id) => ({
    type,
    data: { id, ...fields(get(id)) },
  }));
  if (operations.length) return call("batch", { operations });
}
function select(o, more = []) {
  choose("select");
  selected = o?.id;
  group = more;
  bar.replaceChildren();
  if (o) {
    if (editable()) {
      if (!more.length) {
        if (["text", "frame", "note", "checklist"].includes(o.type))
          button("aside", SquarePen, "Изменить", () =>
            edit(o.type, get(selected)),
          );
        button("aside", Link, "Связать", () => {
          choose("link");
          toast("Выберите второй объект");
        });
        button("aside", Copy, "Дублировать", () => {
          const { id, type, ...a } = get(selected);
          call(type, { ...a, x: a.x + 30, y: a.y + 30 });
        });
      }
      const frame = ids().find((id) => get(id).type === "frame");
      const children = ids().filter((id) => get(id).type !== "frame");
      if (frame && children.length)
        button("aside", Paperclip, "Прикрепить к фрейму", () =>
          batch("attach", children, () => ({ frameId: frame })),
        );
      if (children.length)
        button("aside", Unlink, "Отвязать от фрейма", () =>
          batch("attach", children, () => ({ frameId: null })),
        ).hidden = !children.some((id) => get(id).frameId);
      button("aside", Trash2, "Удалить", removeSelection);
    }
    button("aside", MessageCircle, "Обсудить", () => discussion(selected));
  }
  presence();
  paint();
}
function removeSelection() {
  if (!editable() || !selected) return;
  if (group.length) batch("remove", ids());
  else call("remove", { id: selected });
}
function edit(type, p = {}) {
  if (!editable()) return;
  let base = api.current();
  const field = $("textarea"),
    list = type === "checklist";
  $("h3").textContent = {
    note: "Стикер",
    frame: "Название фрейма",
    text: "Текст",
    checklist: "Чек-лист · по пункту на строку",
  }[type];
  field.value = list
    ? p.entries?.map((e) => (e.done ? "[x] " : "") + e.text).join("\n") || ""
    : p.text || "";
  field.maxLength = list ? 101000 : 5000;
  let c = p.color || (type === "note" ? palette[1] : palette[5]);
  $("section").replaceChildren();
  if (!list)
    for (const col of palette) {
      const b = button("section", null, col, () => {
        c = col;
        $(".chosen")?.classList.remove("chosen");
        b.classList.add("chosen");
      });
      b.style.background = col;
      if (col === c) b.className = "chosen";
    }
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (!text) return;
    if (base.rev !== api.current().rev) {
      const latest = get(p.id);
      if (p.id && !latest)
        return toast("Объект удалён. Скопируйте текст перед закрытием");
      const value =
        latest?.entries?.map((v) => (v.done ? "✓ " : "") + v.text).join("\n") ||
        latest?.text ||
        "";
      if (
        !confirm(
          "Доска изменилась. " +
            (p.id
              ? "Текущая версия (" +
                (latest.color || "список") +
                ")\n" +
                value +
                "\nЗаменить её вашей правкой?"
              : "Добавить объект к обновлённой доске?"),
        )
      )
        return;
      base = api.current();
    }
    const at = p.id ? { id: p.id } : { x: p.x, y: p.y };
    const entries = list
      ? text
          .split("\n")
          .filter(Boolean)
          .map((line) => ({
            text: line.replace(/^\[x\] /, ""),
            done: line.startsWith("[x] "),
          }))
      : null;
    if (
      list &&
      (entries.length > 200 || entries.some((e) => e.text.length > 500))
    )
      return toast("До 200 строк по 500 символов");
    const result = await call(
      p.id ? (list ? "check" : "edit") : type,
      list
        ? { ...at, entries }
        : {
            ...at,
            text,
            color: c,
            ...(type === "frame" && !p.id ? { width: 520, height: 340 } : {}),
          },
      base,
    );
    if (result) {
      dialog.close();
      choose("select");
    }
  };
  dialog.showModal();
  field.select();
  presence();
}
dialog.onclose = presence;
$("#cancel").onclick = () => dialog.close();
const point = (e) => ({
  x: (e.clientX - X) / scale,
  y: (e.clientY - Y) / scale,
});
function hit(p) {
  const inside = (o) => {
    if (!visible(o)) return false;
    const { x, y, w, h } = box(o);
    return p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h;
  };
  return (
    objects.findLast((o) => o.type !== "frame" && inside(o)) ||
    objects.findLast((o) => o.type === "frame" && inside(o))
  );
}
canvas.onpointerdown = (e) => {
  following = null;
  track();
  canvas.setPointerCapture(e.pointerId);
  const p = point(e),
    o = hit(p);
  if (tool === "hand" || e.button === 1 || (tool === "select" && !o)) {
    selectPan();
    return;
  }
  function selectPan() {
    selected = null;
    group = [];
    presence();
    drag = { pan: true, x: e.clientX - X, y: e.clientY - Y };
    paint();
  }
  if (!editable()) {
    select(o);
    return;
  }
  if (["rect", "ellipse", "diamond"].includes(tool)) {
    call("shape", {
      ...p,
      width: 160,
      height: 112,
      kind: tool,
      color: palette[0],
    });
    choose("select");
    return;
  }
  if (tool === "link") {
    if (!o) return;
    if (selected && selected !== o.id) {
      call("link", { a: selected, b: o.id });
      choose("select");
    } else {
      selected = o.id;
      paint();
    }
    return;
  }
  if (tool === "draw") {
    drag = {
      ...p,
      base: api.current(),
      type: "draw",
      points: [[0, 0]],
      color: "#568cff",
    };
    return;
  }
  if (tool !== "select") {
    edit(tool, p);
    return;
  }
  if (e.shiftKey) {
    const next = ids().filter((id) => id !== o.id);
    if (!ids().includes(o.id) && next.length < 64) next.push(o.id);
    select(get(next[0]), next.slice(1));
    return;
  }
  if (!ids().includes(o.id)) select(o);
  if (o.type === "checklist" && p.x - o.x < 36) {
    const i = Math.floor((p.y - o.y - 12) / 32);
    if (o.entries[i])
      call("check", {
        id: o.id,
        entries: o.entries.map((v, j) =>
          i === j ? { ...v, done: !v.done } : v,
        ),
      });
    return;
  }
  const list = ids(),
    moving = list.filter((id) => !list.includes(get(id).frameId));
  drag = {
    id: o.id,
    base: api.current(),
    start: p,
    moving,
    origins: objects
      .filter((v) => list.includes(v.id) || list.includes(v.frameId))
      .map(({ id, x, y }) => ({ id, x, y })),
  };
};
canvas.onpointermove = (e) => {
  mouse = point(e);
  if (Date.now() - last > 35) {
    last = Date.now();
    presence();
  }
  if (!drag) return;
  if (drag.pan) {
    X = e.clientX - drag.x;
    Y = e.clientY - drag.y;
  } else if (drag.points)
    drag.points.push([mouse.x - drag.x, mouse.y - drag.y]);
  else if (get(drag.id) && drag.base.rev === api.current().rev) {
    for (const a of drag.origins)
      Object.assign(get(a.id), {
        x: a.x + mouse.x - drag.start.x,
        y: a.y + mouse.y - drag.start.y,
      });
    drag.changed = true;
  }
  paint();
};
canvas.onpointerup = canvas.onpointercancel = (e) => {
  const d = drag;
  drag = null;
  if (d?.points?.length > 1 && e.type === "pointerup") {
    const { points, x, y, color } = d;
    call("draw", { points, x, y, color }, d.base);
  }
  if (d?.changed) {
    if (d.base.rev !== api.current().rev) {
      toast("Доска изменилась. Проверьте положение объектов");
      call("snapshot").then((m) => {
        if (m && m.rev === api.current().rev) receive(m);
      });
    } else {
      const operations = d.moving.map((id) => {
        const { x, y } = get(id);
        return { type: "move", data: { id, x, y } };
      });
      for (const a of d.origins) Object.assign(get(a.id), a);
      if (e.type === "pointerup")
        operations.length === 1
          ? call("move", operations[0].data, d.base)
          : call("batch", { operations }, d.base);
    }
  }
  presence();
  paint();
};
canvas.ondblclick = (e) => {
  const o = hit(point(e));
  if (["note", "text", "frame", "checklist"].includes(o?.type)) edit(o.type, o);
};
window.onkeydown = (e) => {
  if (dialog.open || panel.open) return;
  if (e.key === "Escape") {
    following = null;
    track();
    choose("select");
  }
  if (!editable()) return;
  if ((e.ctrlKey || e.metaKey) && ["KeyZ", "KeyY"].includes(e.code)) {
    e.preventDefault();
    call(e.shiftKey || e.code === "KeyY" ? "redo" : "undo");
  }
  if (["Delete", "Backspace"].includes(e.key)) removeSelection();
};
function zoom(s, x = innerWidth / 2, y = innerHeight / 2) {
  s = Math.min(5, Math.max(0.1, s));
  X = x - ((x - X) * s) / scale;
  Y = y - ((y - Y) * s) / scale;
  scale = s;
  following = null;
  track();
  presence();
  paint();
}
canvas.onwheel = (e) => {
  e.preventDefault();
  zoom(scale * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
};
button("footer", Minus, "Уменьшить", () => zoom(scale / 1.2));
const zoomLabel = button("footer", null, "Масштаб 100%", () => zoom(1));
button("footer", Plus, "Увеличить", () => zoom(scale * 1.2));
button("footer", Scan, "В центр", () => {
  X = innerWidth / 2;
  Y = innerHeight / 2;
  scale = 1;
  following = null;
  track();
  presence();
  paint();
});
$("input").onchange = (e) => {
  const base = api.current();
  const f = e.target.files[0];
  if (!f) return;
  e.target.value = "";
  if (f.size > 4400000) return toast("Выберите изображение до 4,4 МБ");
  const reader = new FileReader();
  reader.onload = () => {
    const img = new window.Image();
    img.onload = () => {
      const ratio = img.height / img.width;
      call(
        "image",
        {
          src: reader.result,
          ratio,
          x: (innerWidth / 2 - X) / scale - 130,
          y: (innerHeight / 2 - Y) / scale - 130 * ratio,
        },
        base,
      );
      choose("select");
    };
    img.onerror = () => toast("Ошибка изображения");
    img.src = reader.result;
  };
  reader.readAsDataURL(f);
};
const panel = $("#panel");
function el(parent, tag, text = "", cls = "") {
  const n = document.createElement(tag);
  n.className = cls;
  n.textContent = text;
  parent.append(n);
  return n;
}
function action(parent, label, fn, cls = "") {
  const b = el(parent, "button", label, cls);
  b.type = "button";
  b.onclick = fn;
  return b;
}
function show(title, view = "") {
  panelView = view;
  panel.replaceChildren();
  const head = el(panel, "div", "", "row");
  el(head, "h3", title);
  action(head, "×", () => panel.close()).ariaLabel = "Закрыть";
  if (!panel.open) panel.showModal();
  return panel;
}
function input(parent, label, value = "", max = 100) {
  const i = el(parent, "input");
  i.placeholder = label;
  i.ariaLabel = label;
  i.value = value;
  i.maxLength = max;
  return i;
}
function file(parent, accept, fn) {
  const i = el(parent, "input");
  i.type = "file";
  i.accept = accept;
  i.onchange = () => {
    if (i.files.length) fn(i.files[0]);
  };
  return i;
}
function address(board, token) {
  const u = new URL("/", location.href);
  if (lan && ["localhost", "127.0.0.1"].includes(u.hostname)) u.hostname = lan;
  if (board !== "main") u.searchParams.set("board", board);
  if (token) u.hash = token;
  return u.href;
}
function showLink(title, url, help) {
  show(title);
  el(panel, "p", help);
  const field = input(panel, "Ссылка", url, 2048);
  field.readOnly = true;
  action(
    panel,
    "Скопировать ссылку",
    async () => {
      field.select();
      try {
        await navigator.clipboard.writeText(url);
        toast("Ссылка скопирована");
      } catch {
        toast("Скопируйте выделенную ссылку вручную");
      }
    },
    "blue",
  );
}
function denied(board) {
  show("Нет доступа к доске");
  el(
    panel,
    "p",
    "Приглашение недействительно или доступ отозван. Введите новый ключ.",
  );
  const key = input(panel, "Ключ доступа");
  key.type = "password";
  action(panel, "Открыть", () => {
    if (/^[a-f0-9]{64}$/.test(key.value)) api.open(board, key.value);
    else toast("Проверьте ключ");
  });
  if (board !== "main") action(panel, "На главную", () => api.open("main"));
}
async function boards() {
  show("Доски", "boards");
  action(panel, "Главная · main", () => api.open("main"));
  const list = el(panel, "div", "", "stack");
  if (editable()) {
    const row = el(panel, "div", "", "row"),
      field = input(row, "Новая доска");
    action(
      row,
      "Создать",
      async () => {
        if (!field.value.trim()) return field.focus();
        const r = await call("create", { name: field.value });
        if (!r) return;
        api.open(r.board, r.token);
        showLink(
          "Сохраните ссылку владельца",
          new URL("/?board=" + r.board + "#" + r.token, location.origin).href,
          "После перезагрузки ключ исчезнет из памяти вкладки. Сохраните ссылку в защищённом месте. Для команды создайте отдельное приглашение.",
        );
      },
      "blue",
    );
  }
  if (role === "owner") {
    const row = el(panel, "div", "", "row"),
      field = input(row, "Название доски", boardName);
    action(row, "Переименовать", async () => {
      if (await call("rename", { name: field.value })) panel.close();
    });
  }
  if (role) {
    action(panel, "Экспортировать .atom", async () => {
      const data = await call("export");
      if (!data) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(data)], { type: "application/json" }),
      );
      a.download = "board.atom";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    if (role === "owner") {
      el(panel, "small", "Импорт .atom заменит объекты текущей доски");
      file(panel, ".atom", async (f) => {
        const base = api.current();
        try {
          if (f.size > 34 * 1024 * 1024) throw Error();
          const doc = JSON.parse(await f.text());
          if (doc?.format !== "atom/1" || !Array.isArray(doc.items))
            throw Error();
          if (
            confirm("Заменить содержимое доски?") &&
            (await call("import", doc, base))
          )
            panel.close();
        } catch {
          toast("Проверьте файл .atom");
        }
      });
    }
    const known = api.known();
    const items = await call("boards", { known });
    for (const b of items || [])
      action(list, b.name + " · " + roles[b.role], () => api.open(b.board));
  }
}
async function share() {
  const { board } = api.current();
  if (role !== "owner")
    return showLink(
      "Общая доска",
      address(board),
      "В доверенной сети все участники могут редактировать доску.",
    );
  show("Приглашения", "share");
  const row = el(panel, "div", "", "row"),
    sel = el(row, "select");
  sel.ariaLabel = "Права доступа";
  for (const key of ["viewer", "commenter", "editor"])
    el(sel, "option", roles[key]).value = key;
  action(
    row,
    "Создать ссылку",
    async () => {
      const r = await call("invite", { role: sel.value });
      if (r)
        showLink(
          roles[r.role] + " · " + r.id.slice(0, 8),
          address(board, r.token),
          "Сохраните ссылку сейчас. Участники с этой ссылкой получат выбранные права.",
        );
    },
    "blue",
  );
  const list = el(panel, "div", "", "stack");
  for (const i of (await call("invites")) || []) {
    if (i.role === "owner") continue;
    const row = el(list, "div", "", "row");
    el(row, "span", roles[i.role] + " · " + i.id.slice(0, 8));
    action(row, "Отозвать", async () => {
      if (
        confirm("Отключить участников по этой ссылке?") &&
        (await call("revoke", { id: i.id }))
      )
        share();
    });
  }
}
function profile() {
  show("Профиль");
  const field = input(panel, "Ваше имя", name, 30),
    img = el(panel, "img", "", "avatar");
  let photo = avatar;
  img.hidden = !photo;
  if (photo) img.src = photo;
  file(panel, "image/png,image/jpeg,image/webp", async (f) => {
    try {
      const bitmap = await createImageBitmap(f),
        c = document.createElement("canvas");
      c.width = c.height = 128;
      const d = Math.min(bitmap.width, bitmap.height);
      c.getContext("2d").drawImage(
        bitmap,
        (bitmap.width - d) / 2,
        (bitmap.height - d) / 2,
        d,
        d,
        0,
        0,
        128,
        128,
      );
      bitmap.close();
      img.src = photo = c.toDataURL("image/jpeg", 0.85);
      img.hidden = false;
    } catch {
      toast("Не удалось открыть фото");
    }
  });
  action(panel, "Убрать фото", () => {
    photo = undefined;
    img.hidden = true;
  });
  action(
    panel,
    "Сохранить",
    async () => {
      const r = await call("profile", { name: field.value, avatar: photo });
      if (r) {
        localStorage.atomName = name = r.name;
        avatar = r.avatar;
        presence();
        panel.close();
      }
    },
    "blue",
  );
}
const labels = {
  note: "Стикер",
  draw: "Рисунок",
  text: "Текст",
  image: "Изображение",
  shape: "Фигура",
  frame: "Фрейм",
  checklist: "Чек-лист",
  check: "Пункты",
  attach: "Привязка",
  move: "Перенос",
  link: "Связь",
  remove: "Удаление",
  edit: "Правка",
  batch: "Группа",
  restore: "Восстановление",
  import: "Импорт",
};
async function timeline() {
  show("История", "history");
  const entries = el(panel, "div", "", "stack");
  if (editable()) {
    const row = el(entries, "div", "", "row"),
      field = input(row, "Название точки");
    action(
      row,
      "Создать точку",
      async () => {
        if (await call("checkpoint", { name: field.value })) timeline();
      },
      "blue",
    );
  }
  const [points, steps] = await Promise.all([
    call("checkpoints"),
    call("history"),
  ]);
  for (const p of points || []) {
    const row = el(entries, "div", "", "row");
    el(row, "span", p.name + " · №" + p.rev);
    if (role === "owner") {
      action(row, "Восстановить", async () => {
        if (
          confirm("Восстановить объекты из этой точки?") &&
          (await call("restore", { id: p.id }))
        )
          panel.close();
      });
      action(row, "Удалить", async () => {
        if (
          confirm("Удалить точку?") &&
          (await call("drop_checkpoint", { id: p.id }))
        )
          timeline();
      });
    }
  }
  el(entries, "small", "Последние изменения");
  if (!steps?.length) el(entries, "p", "Изменений пока нет");
  for (const h of steps?.reverse() || [])
    el(
      entries,
      "p",
      new Date(h.time).toLocaleString("ru") +
        " · " +
        (labels[h.type] || h.type) +
        (h.mine ? " · Вы" : "") +
        (h.undone ? " · отменено" : ""),
    );
}
function discussion(objectId) {
  show("Обсуждения", "comments");
  if (role !== "viewer") {
    const field = input(
      panel,
      objectId ? "Комментарий к объекту" : "Комментарий к доске",
      "",
      5000,
    );
    action(
      panel,
      "Отправить",
      async () => {
        if (await call("comment", { objectId, text: field.value }))
          field.value = "";
      },
      "blue",
    );
  }
  el(panel, "div").id = "threads";
  threads();
}
function threads() {
  const list = $("#threads");
  if (!list) return;
  const draft = list.querySelector("input"),
    reply = draft?.dataset.reply,
    value = draft?.value,
    focused = draft === document.activeElement;
  list.replaceChildren();
  if (!comments.length) el(list, "p", "Обсуждений пока нет");
  const replies = new Map();
  for (const c of comments)
    if (c.parentId) {
      if (!replies.has(c.parentId)) replies.set(c.parentId, []);
      replies.get(c.parentId).push(c);
    }
  for (const c of comments.filter((c) => !c.parentId)) {
    const card = el(list, "article");
    el(card, "small", c.name + (c.resolved ? " · закрыто" : ""));
    el(card, "p", c.text);
    if (get(c.objectId) && visible(get(c.objectId)))
      action(card, "К объекту", () => {
        const o = get(c.objectId);
        if (!o) return;
        panel.close();
        X = innerWidth / 2 - o.x * scale;
        Y = innerHeight / 2 - o.y * scale;
        select(o);
      });
    for (const r of replies.get(c.id) || [])
      el(card, "p", r.name + " · " + r.text, "reply");
    function respond() {
      list.querySelector(".compose")?.remove();
      const row = el(card, "div", "", "row compose"),
        field = input(row, "Ваш ответ", reply === c.id ? value : "", 5000);
      field.dataset.reply = c.id;
      action(row, "Отправить", async () => {
        if (await call("comment", { parentId: c.id, text: field.value }))
          list.querySelector(".compose")?.remove();
      });
      return field;
    }
    if (role !== "viewer" && !c.resolved)
      action(card, "Ответить", () => respond().focus());
    if (editable())
      action(card, c.resolved ? "Открыть" : "Закрыть ветку", () =>
        call("resolve", { id: c.id, resolved: !c.resolved }),
      );
    if (reply === c.id && !c.resolved) {
      const f = respond();
      if (focused) f.focus();
    }
  }
}
$("#boards").onclick = boards;
$("#share").prepend(icon(Upload));
$("#share").onclick = share;
$("#follow").onclick = () => {
  following = null;
  track();
};
button("#actions", Undo2, "Отменить", () => call("undo")).className = "write";
button("#actions", Redo2, "Повторить", () => call("redo")).className = "write";
button("#actions", History, "История", timeline);
button("#actions", MessageCircle, "Обсуждения", () => discussion());
window.onresize = resize;
resize();
api.open(
  new URLSearchParams(location.search).get("board") || "main",
  location.hash.slice(1).match(/^[a-f0-9]{64}$/)?.[0],
);
