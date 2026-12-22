import { z } from "zod";
const id = z.string().uuid(),
  n = z.number().min(-1e7).max(1e7),
  pos = { x: n, y: n },
  text = z.string().max(5000),
  color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const rules = {
  list: {},
  note: { ...pos, text, color },
  text: { ...pos, text, color },
  draw: {
    ...pos,
    points: z
      .array(z.tuple([n, n]))
      .min(2)
      .max(20000),
    color,
  },
  image: {
    ...pos,
    src: z
      .string()
      .max(6000000)
      .regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/),
    ratio: z.number().positive().max(50),
  },
  link: { a: id, b: id },
  move: { id, ...pos },
  edit: { id, text, color },
  remove: { id },
};
export const cursor = z.object({
  ...pos,
  name: z.string().min(1).max(30),
  selection: z.array(id).max(64).optional(),
  camera: z
    .object({ ...pos, scale: z.number().positive().max(100) })
    .optional(),
  action: z.enum(["draw", "edit", "move", "idle"]).optional(),
  color,
});

const size = z.number().positive().max(100000);
const checks = z
  .array(z.object({ text: z.string().max(500), done: z.boolean() }))
  .max(200);
const frameId = id.optional();
for (const key of ["note", "text", "draw", "image"])
  rules[key].frameId = frameId;
Object.assign(rules, {
  frame: { ...pos, width: size, height: size, text, color },
  shape: {
    ...pos,
    width: size,
    height: size,
    kind: z.enum(["rect", "ellipse", "diamond"]),
    color,
    frameId,
  },
  checklist: { ...pos, entries: checks, frameId },
  check: { id, entries: checks },
  attach: { id, frameId: id.nullable() },
  comment: {
    objectId: id.optional(),
    parentId: id.optional(),
    text: text.min(1),
  },
  resolve: { id, resolved: z.boolean() },
  comments: {},
  history: {},
  checkpoint: { name: z.string().trim().min(1).max(100) },
  checkpoints: {},
  undo: {},
  redo: {},
  snapshot: {},
  batch: {
    operations: z
      .array(
        z.object({ type: z.string(), data: z.record(z.string(), z.unknown()) }),
      )
      .min(1)
      .max(100),
  },
});
