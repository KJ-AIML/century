// A face for each agent: a pixel head in the style of the Century mark, drawn from the agent's name, so
// three Claude agents do not look the same and one agent looks the same on every computer.
import { avatar, esc } from "./visuals.js";

/** Mid tones that read on light and dark. None is saffron, jade, red or violet: those mean a state. */
export const FACE_COLORS = ["#c2713a", "#4a78c4", "#5b8f8f", "#3b9cc4", "#8d6b58", "#7f8a36", "#6c809a", "#c77398"];
const EYES = "#141518";

/** What stands on the head, in a second colour, on a 12 x 12 grid whose head is 8 wide from (2,4). */
const HATS = [
  "M4 1h4v3H4z", // top hat
  "M1 1h3v4H1zM8 1h3v4H8z", // ears
  "M2 2h8v2H2z", // cap
  "M5 0h2v4H5z", // mohawk
  "M0 5h2v4H0zM10 5h2v4h-2z", // headphones
  "M3 1h1v3H3zM8 1h1v3H8zM2 0h2v2H2zM8 0h2v2H8z", // antennae
  "M2 2h2v2H2zM5 1h2v3H5zM8 2h2v2H8z", // crown
  "M7 1h3v3H7zM6 3h1v1H6z", // side tuft
];
const LOOKS = ["M4 7h1v2H4zM7 7h1v2H7z", "M3 7h2v2H3zM7 7h2v2H7z", "M3 7h2v1H3zM7 7h2v1H7z", "M4 8h1v1H4zM7 8h1v1H7z"];

/** "Crab · Play Mac B" is Crab on another computer: the name is the part before the dot. */
const plain = (name) => String(name || "").split(" · ")[0].normalize("NFC").trim();

function hash(text) {
  let h = 0x811c9f68;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

/** Which face a name has: `{ color, hat, look }`, `hat` being `{ shape, color }`, or null without a name. */
export function faceOf(name) {
  const key = plain(name).toLowerCase();
  if (!key) return null;
  const h = hash(key);
  const color = h % FACE_COLORS.length, n = FACE_COLORS.length - 1;
  return { color, hat: { shape: (h >>> 5) % HATS.length, color: (color + 1 + ((h >>> 8) % n)) % (n + 1) }, look: (h >>> 13) % LOOKS.length };
}

/** Settings > Appearance > Agent picture: "face" (default) or "logo", the logo of the agent's tool. */
export const AGENT_PICTURES = ["face", "logo"];
let picture = "face";
export function setAgentPicture(kind) { picture = AGENT_PICTURES.includes(kind) ? kind : "face"; }

/**
 * The picture of one agent `{ name, provider }`. It keeps the classes of a tool logo, so every place that sizes
 * one sizes the other. Without a name, or when the owner chose logos, it is the tool's logo.
 */
export function agentFace(agent, size = "") {
  const face = faceOf(agent?.name);
  if (!face) return avatar(agent?.provider, size);
  const label = [plain(agent.name), agent.provider].filter(Boolean).join(" · ");
  if (picture === "logo") return avatar(agent.provider, esc(size)).replace(/ alt="[^"]*"/, () => ` alt="${esc(label)}"`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" shape-rendering="crispEdges"><path fill="${FACE_COLORS[face.color]}" d="M2 4h8v7H2z"/><path fill="${FACE_COLORS[face.hat.color]}" d="${HATS[face.hat.shape]}"/><path fill="${EYES}" d="${LOOKS[face.look]}"/></svg>`;
  return `<img class="avatar provider-logo agent-face${size ? " " + esc(size) : ""}" src="data:image/svg+xml,${encodeURIComponent(svg)}" width="40" height="40" alt="${esc(label)}" draggable="false">`;
}

const THAI = /[\u0E00-\u0E7F]/;
const consonant = (word) => word.match(/[ก-ฮ]/)?.[0] || "";

/** One or two letters for a person. A Thai name gives its first consonant: "แพร" is พ, not the vowel แ. */
export function personMark(name) {
  const words = plain(name).split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  if (!words.length) return "?";
  if (THAI.test(words[0])) {
    // "คุณแพร" and "คุณ ฝน": the polite word is not the name.
    const own = words[0] === "คุณ" && words[1] ? words[1] : words[0].replace(/^คุณ(?=[ก-ฮเ-ไ])/, "");
    return consonant(own) || [...own][0];
  }
  return words.slice(0, 2).map((w) => [...w][0]).join("").toUpperCase();
}

/** Two letters for a place with a Thai name: the first consonant of its first two words, or "". */
export function thaiPlaceMark(name) {
  if (!THAI.test(String(name || ""))) return "";
  const words = typeof Intl.Segmenter === "function"
    ? [...new Intl.Segmenter("th", { granularity: "word" }).segment(String(name))].filter((w) => w.isWordLike).map((w) => w.segment)
    : String(name).split(/\s+/);
  return words.map((w) => consonant(w) || w.match(/[A-Za-z0-9]/)?.[0] || "").filter(Boolean).slice(0, 2).join("").toUpperCase();
}
