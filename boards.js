import fs from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { change, delta, ensure, imported, replay } from "./operations.js";
import { rules } from "./schema.js";

const base = process.env.BOARD || "board.json";
const folder = base + ".rooms";
const rooms = new Map();
export const secret = () => randomBytes(32).toString("hex");
export const hash = (s) => createHash("sha256").update(s).digest("hex");
const master = process.env.ATOM_ADMIN_TOKEN;
const title = z.string().trim().min(1).max(100);
const role = z.enum(["viewer", "commenter", "editor"]);
const profile = z.strictObject({
  name: z.string().trim().min(1).max(30),
  avatar: z
    .string()
    .max(65536)
    .regex(/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/)
    .optional(),
});
const max = 32 * 1024 * 1024;
function write(path, json) {
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, json, { mode: 0o600, flag: "wx", flush: true });
    fs.renameSync(temp, path);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
function empty(name, items = []) {
  return {
    name,
    items,
    rev: 0,
    history: [],
    comments: [],
    keys: [],
    profiles: {},
  };
}
function persist(room, state) {
  const raw = JSON.stringify(state.items);
  ensure(Buffer.byteLength(raw) <= max, 413, "board_limit");
  const json = JSON.stringify(state);
  ensure(Buffer.byteLength(json) <= max * 3, 413, "room_limit");
  if (room.id === "main") {
    // Preserve the legacy array. A pending record recovers an interrupted two-file commit.
    write(base + ".pending", json);
    try {
      write(base, raw);
    } catch (e) {
      fs.rmSync(base + ".pending", { force: true });
      throw e;
    }
    try {
      fs.renameSync(base + ".pending", base + ".state");
    } catch (e) {
      console.error("Metadata pending", e.code);
    }
  } else write(room.file, json);
  room.state = state;
}
export function load(id) {
  if (rooms.has(id)) return rooms.get(id);
  let state, file;
  if (id === "main") {
    const items = fs.existsSync(base) ? JSON.parse(fs.readFileSync(base)) : [];
    state = empty("Atom", imported(items));
    for (const suffix of [".state", ".pending"]) {
      if (!fs.existsSync(base + suffix)) continue;
      const saved = JSON.parse(fs.readFileSync(base + suffix));
      if (JSON.stringify(saved.items) === JSON.stringify(items)) state = saved;
    }
  } else {
    ensure(z.uuid().safeParse(id).success, 404, "board_missing");
    file = folder + "/" + id + ".json";
    ensure(fs.existsSync(file), 404, "board_missing");
    state = JSON.parse(fs.readFileSync(file));
  }
  const room = { id, state, file };
  rooms.set(id, room);
  return room;
}
export function access(room, token) {
  if (master && token === master) return "owner";
  if (!token && room.id === "main" && !master) return "editor";
  const digest = hash(token);
  const key = room.state.keys.find((k) => k.digest === digest);
  ensure(key, 403, "access_denied");
  return key.role;
}
function issue(state, role) {
  ensure(state.keys.length < 200, 409, "invite_limit");
  const token = secret(),
    id = randomUUID();
  state.keys.push({ id, role, digest: hash(token) });
  return { token, id, role };
}
export function create(name) {
  const id = randomUUID(),
    state = empty(title.parse(name));
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const room = { id, state, file: folder + "/" + id + ".json" };
  const owner = issue(state, "owner");
  persist(room, state);
  rooms.set(id, room);
  return { board: id, ...owner };
}
export function snapshot(room, who) {
  const s = room.state;
  return {
    board: room.id,
    name: s.name,
    items: s.items,
    comments: s.comments,
    rev: s.rev,
    role: who.role,
    profile: s.profiles[who.id] ?? null,
  };
}
export function execute(room, who, type, data, expected) {
  const s = room.state;
  const owner = who.role === "owner",
    editor = owner || who.role === "editor";
  if (type === "checkpoints")
    return (s.checkpoints || []).map(({ id, time, name, rev }) => ({
      id,
      time,
      name,
      rev,
    }));
  if (type === "list") return s.items;
  if (type === "snapshot") return snapshot(room, who);
  if (type === "comments") return s.comments;
  if (type === "history")
    return s.history.map(({ rev, type, time, actor, undone }) => ({
      rev,
      type,
      time,
      mine: actor === who.id,
      undone,
    }));
  if (type === "export")
    return { format: "atom/1", name: s.name, items: s.items };
  if (type === "invites") {
    ensure(owner, 403);
    return s.keys.map(({ role, id }) => ({ role, id }));
  }
  if (expected != null)
    ensure(String(s.rev) === expected, 409, "stale_revision");
  const next = {
    ...s,
    rev: s.rev + 1,
    keys: [...s.keys],
    history: s.history.map((e) => ({ ...e })),
  };
  let result = { ok: true },
    record = false;
  if (type === "checkpoint") {
    ensure(editor, 403);
    result = {
      id: randomUUID(),
      time: Date.now(),
      name: title.parse(data.name),
      rev: s.rev,
    };
    next.checkpoints = [
      ...(s.checkpoints || []),
      { ...result, items: s.items },
    ];
    ensure(
      next.checkpoints.length <= 10 &&
        Buffer.byteLength(JSON.stringify(next.checkpoints)) <= max,
      413,
      "checkpoint_limit",
    );
  } else if (type === "drop_checkpoint") {
    ensure(owner, 403);
    next.checkpoints = (s.checkpoints || []).filter((c) => c.id !== data.id);
    ensure(next.checkpoints.length < (s.checkpoints || []).length, 404);
  } else if (type === "invite" || type === "revoke" || type === "rename") {
    ensure(owner, 403, "owner_required");
    if (type === "invite") result = issue(next, role.parse(data.role));
    if (type === "rename") next.name = title.parse(data.name);
    if (type === "revoke") {
      next.keys = next.keys.filter(
        (k) => k.role === "owner" || k.id !== data.id,
      );
      ensure(next.keys.length < s.keys.length, 404, "invite_missing");
    }
  } else if (type === "profile") {
    result = profile.parse(data);
    next.profiles = { ...s.profiles, [who.id]: result };
    ensure(Object.keys(next.profiles).length <= 500, 413);
  } else if (type === "comment" || type === "resolve") {
    ensure(who.role !== "viewer", 403, "commenter_required");
    const p = z.strictObject(rules[type]).parse(data);
    if (type === "comment") {
      ensure(s.comments.length < 3000, 413);
      if (p.objectId)
        ensure(
          s.items.some((o) => o.id === p.objectId),
          404,
        );
      if (p.parentId)
        ensure(
          s.comments.some((c) => c.id === p.parentId && !c.parentId),
          404,
        );
      result = {
        ...p,
        id: randomUUID(),
        name: s.profiles[who.id]?.name || "Гость",
        time: Date.now(),
        resolved: false,
      };
      next.comments = [...s.comments, result];
    } else {
      ensure(editor, 403, "editor_required");
      ensure(
        s.comments.some((c) => c.id === p.id && !c.parentId),
        404,
      );
      next.comments = s.comments.map((c) =>
        c.id === p.id ? { ...c, resolved: p.resolved } : c,
      );
    }
  } else {
    ensure(editor, 403, "editor_required");
    if (type === "undo" || type === "redo") {
      const undo = type === "undo";
      const eligible = next.history.filter(
        (h) => h.actor === who.id && h.undone !== undo && !h.discarded,
      );
      const h = undo ? eligible.at(-1) : eligible[0];
      ensure(h, 409, "history_empty");
      next.items = replay(s.items, h.patch, undo);
      h.undone = undo;
    } else {
      if (type === "restore") {
        ensure(owner, 403);
        const checkpoint = s.checkpoints?.find((c) => c.id === data.id);
        ensure(checkpoint, 404, "checkpoint_missing");
        next.items = checkpoint.items;
      } else if (type === "import") {
        ensure(owner, 403, "owner_required");
        ensure(data.format === "atom/1" && Array.isArray(data.items));
        next.items = imported(data.items);
      } else if (type === "batch") {
        const { operations } = z.strictObject(rules.batch).parse(data);
        result = [];
        for (const op of operations) {
          const [items, out] = change(next.items, op.type, op.data);
          next.items = items;
          result.push(out);
        }
      } else [next.items, result] = change(s.items, type, data);
      record = true;
    }
  }
  const patch = delta(s.items, next.items);
  if (record && patch.length) {
    for (const h of next.history)
      if (h.actor === who.id && h.undone) h.discarded = true;
    next.history.push({
      rev: next.rev,
      actor: who.id,
      type,
      time: Date.now(),
      patch,
      undone: false,
    });
    next.history = next.history.filter((h) => !h.discarded).slice(-100);
    while (
      next.history.length > 1 &&
      Buffer.byteLength(JSON.stringify(next.history)) > max
    )
      next.history.shift();
  }
  persist(room, next);
  return result;
}
