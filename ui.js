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
  const el = $("output");
  el.hidden = false;
  el.textContent = t;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), 3200);
}
async function call(type, p) {
  try {
    const r = await fetch("/" + type, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p),
    });
    if (!r.ok) throw Error();
    return await r.json();
  } catch {
    toast("Не удалось сохранить изменение");
  }
}
function presence() {
  if (socket.readyState === 1)
    socket.send(JSON.stringify({ ...mouse, name, color }));
}
function connect() {
  socket = new WebSocket("ws://" + location.host);
  socket.onclose = () => {
    toast("Восстанавливаем соединение…");
    setTimeout(connect, 1200);
  };
  socket.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.items) {
      objects = m.items;
      me = m.id;
      lan = m.lan;
      peers = Object.fromEntries(m.peers.map((p) => [p.id, p]));
      presence();
    }
    if (m.deleted) objects = objects.filter((o) => !m.deleted.includes(o.id));
    if (m.obj) {
      const i = objects.findIndex((o) => o.id === m.obj.id);
      objects[i < 0 ? objects.length : i] = m.obj;
    }
    const update =
      m.items || m.left || (m.peer && peers[m.peer.id]?.name !== m.peer.name);
    if (m.peer) peers[m.peer.id] = m.peer;
    if (m.left) delete peers[m.left];
    if (update) {
      $("#people").replaceChildren();
      for (const p of Object.values(peers)) {
        const btn = button("#people", null, p.name, () => {
          if (p.id === me) edit("profile");
          else {
            X = innerWidth / 2 - p.x * scale;
            Y = innerHeight / 2 - p.y * scale;
            paint();
          }
        });
        btn.textContent = p.name.slice(0, 1).toUpperCase();
        btn.style.background = p.color;
      }
    }
    paint();
  };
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
  if (o.type === "draw") {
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
  if (!a || !b) return;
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
  objects.filter((o) => o.type === "link").forEach(arrow);
  objects.filter((o) => o.type !== "link").forEach(render);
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
    rect(x + 12, y + 18, ctx.measureText(p.name).width + 44, 28, 14, p.color);
    rect(x + 15, y + 21, 22, 22, 11, "#ffffff44");
    ctx.fillStyle = "white";
    ctx.fillText(p.name[0], x + 21, y + 37);
    ctx.fillText(p.name, x + 41, y + 37);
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
  if (t !== "link") selected = null;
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
])
  button("nav", i, label, () => {
    if (t === "image") $("input").click();
    else {
      choose(t);
      if (t === "link") toast("Выберите начало и конец связи");
    }
  }).dataset.tool = t;
function select(o) {
  choose("select");
  selected = o?.id;
  bar.replaceChildren();
  if (o) {
    if (o.text !== undefined)
      button("aside", SquarePen, "Изменить", () => edit(o.type, get(selected)));
    button("aside", Link, "Связать", () => {
      choose("link");
      toast("Выберите второй объект");
    });
    button("aside", Copy, "Дублировать", () => {
      const a = get(selected);
      call(a.type, { ...a, x: a.x + 30, y: a.y + 30 });
    });
    button("aside", Trash2, "Удалить", () => call("remove", { id: selected }));
  }
  paint();
}
function edit(type, p = {}) {
  const profile = type === "profile",
    field = $("textarea");
  $("h3").textContent = profile
    ? "Ваше имя"
    : type === "note"
      ? "Стикер"
      : "Текст";
  field.value = profile ? name : p.text || "";
  field.maxLength = profile ? 30 : 5000;
  let c = p.color || (type === "note" ? palette[1] : palette[5]);
  $("section").replaceChildren();
  if (!profile)
    for (const col of palette) {
      const b = button("section", null, col, () => {
        c = col;
        $(".chosen")?.classList.remove("chosen");
        b.classList.add("chosen");
      });
      b.style.background = col;
      if (col === c) b.className = "chosen";
    }
  $("form").onsubmit = (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (!text) return;
    if (profile) {
      localStorage.atomName = name = text;
      presence();
    } else {
      call(p.id ? "edit" : type, { ...p, text, color: c });
      choose("select");
    }
    dialog.close();
  };
  dialog.showModal();
  field.select();
}
$("#cancel").onclick = () => dialog.close();
const point = (e) => ({
  x: (e.clientX - X) / scale,
  y: (e.clientY - Y) / scale,
});
function hit(p) {
  return objects.findLast((o) => {
    if (o.type === "link") return false;
    const { x, y, w, h } = box(o);
    return p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h;
  });
}
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId);
  const p = point(e),
    o = hit(p);
  if (tool === "hand" || e.button === 1 || (tool === "select" && !o)) {
    selectPan();
    return;
  }
  function selectPan() {
    selected = null;
    drag = { pan: true, x: e.clientX - X, y: e.clientY - Y };
    paint();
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
    drag = { ...p, type: "draw", points: [[0, 0]], color: "#568cff" };
    return;
  }
  if (tool !== "select") {
    edit(tool, p);
    return;
  }
  select(o);
  drag = { id: o.id, x: p.x - o.x, y: p.y - o.y };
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
  else if (get(drag.id)) {
    Object.assign(get(drag.id), { x: mouse.x - drag.x, y: mouse.y - drag.y });
    drag.changed = true;
  }
  paint();
};
canvas.onpointerup = canvas.onpointercancel = () => {
  if (drag?.points?.length > 1) call("draw", drag);
  if (drag?.changed && get(drag.id)) {
    const { id, x, y } = get(drag.id);
    call("move", { id, x, y });
  }
  drag = null;
  paint();
};
canvas.ondblclick = (e) => {
  const o = hit(point(e));
  if (o?.text) edit(o.type, o);
};
window.onkeydown = (e) => {
  if (dialog.open) return;
  if (e.key === "Escape") choose("select");
  if (selected && ["Delete", "Backspace"].includes(e.key))
    call("remove", { id: selected });
};
function zoom(s, x = innerWidth / 2, y = innerHeight / 2) {
  s = Math.min(5, Math.max(0.1, s));
  X = x - ((x - X) * s) / scale;
  Y = y - ((y - Y) * s) / scale;
  scale = s;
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
  paint();
});
$("input").onchange = (e) => {
  const f = e.target.files[0];
  if (!f) return;
  e.target.value = "";
  if (f.size > 4400000) return toast("Выберите изображение до 4,4 МБ");
  const reader = new FileReader();
  reader.onload = () => {
    const img = new window.Image();
    img.onload = () => {
      const ratio = img.height / img.width;
      call("image", {
        src: reader.result,
        ratio,
        x: (innerWidth / 2 - X) / scale - 130,
        y: (innerHeight / 2 - Y) / scale - 130 * ratio,
      });
      choose("select");
    };
    img.onerror = () => toast("Ошибка изображения");
    img.src = reader.result;
  };
  reader.readAsDataURL(f);
};
$("#share").prepend(icon(Upload));
$("#share").onclick = async () => {
  const u = new URL(location.href);
  if (lan && ["localhost", "127.0.0.1"].includes(u.hostname)) u.hostname = lan;
  try {
    await navigator.clipboard.writeText(u.href);
    toast("Ссылка для Wi-Fi скопирована");
  } catch {
    prompt("Ссылка для Wi-Fi", u.href);
  }
};
window.onresize = resize;
resize();
choose("select");
connect();
