import { z } from "zod";
import { randomUUID } from "node:crypto";
import { rules } from "./schema.js";

export function ensure(ok, status = 400, message = "invalid_request") {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const kinds = [
  "note",
  "text",
  "draw",
  "image",
  "link",
  "frame",
  "shape",
  "checklist",
];
const byId = (items) => new Map(items.map((o) => [o.id, o]));
export function validate(items) {
  ensure(items.length <= 10000, 413, "too_many_objects");
  const map = byId(items);
  ensure(map.size === items.length);
  for (const o of items) {
    if (o.type === "link")
      ensure(
        o.a !== o.b &&
          [o.a, o.b].every((id) => map.has(id) && map.get(id).type !== "link"),
        409,
        "invalid_link",
      );
    if (o.frameId)
      ensure(
        map.get(o.frameId)?.type === "frame" && o.type !== "frame",
        409,
        "invalid_frame",
      );
  }
  return items;
}
function parse(type, data) {
  ensure(Object.hasOwn(rules, type));
  return z.strictObject(rules[type]).parse(data);
}
export function imported(items) {
  return validate(
    items.map(({ type, id, ...data }) => {
      ensure(kinds.includes(type));
      return { type, id: z.uuid().parse(id), ...parse(type, data) };
    }),
  );
}
export function change(items, type, data) {
  const p = parse(type, data);
  const old = items.find((o) => o.id === p.id);
  if (kinds.includes(type)) {
    const obj = { type, id: randomUUID(), ...p };
    return [validate([...items, obj]), obj];
  }
  ensure(["remove", "move", "edit", "attach", "check"].includes(type));
  ensure(old, 404, "object_missing");
  if (type === "remove") {
    const next = items
      .filter((o) => ![o.id, o.a, o.b].includes(p.id))
      .map((o) => {
        if (o.frameId !== p.id) return o;
        const { frameId, ...rest } = o;
        return rest;
      });
    return [
      next,
      {
        deleted: items
          .filter((o) => [o.id, o.a, o.b].includes(p.id))
          .map((o) => o.id),
      },
    ];
  }
  ensure(old.type !== "link");
  if (type === "edit") ensure(["note", "text", "frame"].includes(old.type));
  if (type === "attach") ensure(old.type !== "frame");
  if (type === "check") ensure(old.type === "checklist");
  const obj = { ...old, ...p };
  if (obj.frameId === null) delete obj.frameId;
  const next = items.map((o) => {
    if (o.id === obj.id) return obj;
    if (type === "move" && o.frameId === obj.id)
      return {
        ...o,
        ...parse("move", {
          id: o.id,
          x: o.x + p.x - old.x,
          y: o.y + p.y - old.y,
        }),
      };
    return o;
  });
  return [validate(next), obj];
}
export function delta(before, after) {
  const a = byId(before),
    b = byId(after);
  const ids = new Set([...a.keys(), ...b.keys()]);
  return [...ids]
    .filter((id) => a.get(id) !== b.get(id))
    .map((id) => ({
      id,
      before: a.get(id) ?? null,
      after: b.get(id) ?? null,
      index: a.has(id) ? before.indexOf(a.get(id)) : after.indexOf(b.get(id)),
    }));
}
export function replay(items, patch, reverse) {
  const result = byId(items),
    insert = [];
  for (const d of patch) {
    const expected = reverse ? d.after : d.before,
      value = reverse ? d.before : d.after;
    ensure(
      JSON.stringify(result.get(d.id) ?? null) === JSON.stringify(expected),
      409,
      "object_changed",
    );
    if (!value) result.delete(d.id);
    else if (result.has(d.id)) result.set(d.id, value);
    else insert.push([d.index, value]);
  }
  const next = [...result.values()];
  for (const [index, obj] of insert.sort((a, b) => a[0] - b[0]))
    next.splice(index, 0, obj);
  return validate(next);
}
