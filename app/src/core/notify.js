// Text-only notification templates (item 13). No images, no photo previews, no links to media.
// Nothing sends these yet: there is no push or email sender wired. Recipients would only ever be the household's own guardians.
import { choreLabel, roomLabel } from "./chores.js";
const cl = (c) => (c && typeof c === "object" ? choreLabel(c) : roomLabel(c, ""));
export const TEMPLATES = {
  done: ({ child, chore }) => `${child} finished ${chore.toLowerCase()}. Tap to view.`,
  missed: ({ child, chore }) => `${chore} wasn't checked off for ${child} today. Tap to view.`,
  nightly: ({ child, done, total }) => `${child}: ${done} of ${total} chores done today. Tap to view.`,
  weekly: ({ child, tally }) => `${child}'s week is closed: ${tally}. Tap to view.`,
};
/** Render a template to plain text (strips anything that isn't plain text, caps length). */
export function render(kind, data) {
  const t = TEMPLATES[kind]; if (!t) throw new Error("unknown notification");
  if (data && data.chore != null) data = { ...data, chore: cl(data.chore) };
  return { kind, text: t(data).replace(/[<>]/g, "").replace(/https?:\/\/\S+/g, "").slice(0, 140) };
}
