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
  color,
});
