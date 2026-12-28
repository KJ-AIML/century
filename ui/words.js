// One line for each of Century's own words, shown as a tooltip where the word is a heading.
// One thing has one name: the ones who work are "agents" everywhere, never "participants".
import { esc } from "./visuals.js";
import { T } from "./chat-th.js";

const WORDS = {
  agent: () => T("Who does the work, for example Crab. The name and the face stay the same", "ใครเป็นคนทำ เช่น Crab ชื่อและหน้าตาไม่เปลี่ยน"),
  session: () => T("One run of an agent, from start to stop", "การรันหนึ่งครั้งของเอเจนต์ ตั้งแต่เริ่มจนหยุด"),
  needs: () => T("Work that has stopped until you answer or approve", "งานที่หยุดรอจนกว่าคุณจะตอบหรืออนุญาต"),
  space: () => T("A team area that several computers share", "พื้นที่ทีมที่หลายเครื่องใช้ร่วมกัน"),
};
export const wordHint = (word) => WORDS[word]();
/** A heading's word with its line, for HTML. `label` is escaped here. */
export const word = (name, label) => `<span class="word-hint" title="${esc(wordHint(name))}">${esc(label)}</span>`;
