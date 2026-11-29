import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import {
  buildSpeechText,
  cancelTaskSpeech,
  isSpeechSupported,
  normalizeSpeechRate,
  speakTask,
} from "../src/speech.js";

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const tasksSource = readFileSync(join(srcDir, "modules", "tasks", "TasksPage.jsx"), "utf8");
const dashboardSource = readFileSync(join(srcDir, "modules", "dashboard", "DashboardPage.jsx"), "utf8");
const settingsSource = readFileSync(join(srcDir, "modules", "admin", "BasicSettingsPanel.jsx"), "utf8");
const docsSource = readFileSync(resolve(srcDir, "..", "..", "docs", "spec.md"), "utf8");

assert.equal(buildSpeechText({ name: "Brush teeth" }), "Brush teeth");
assert.equal(
  buildSpeechText({ name: "Brush teeth", description: "Two minutes" }),
  "Brush teeth. Two minutes"
);
assert.equal(buildSpeechText({ name: "", description: "Two minutes" }), "Two minutes");
assert.equal(normalizeSpeechRate(undefined), 1);
assert.equal(normalizeSpeechRate("fast"), 1);
assert.equal(normalizeSpeechRate(9), 1);
assert.equal(normalizeSpeechRate(0.75), 0.75);

const originalWindow = globalThis.window;
globalThis.window = {};
assert.equal(isSpeechSupported(), false);
globalThis.window = {
  speechSynthesis: { speak() {}, cancel() {} },
  SpeechSynthesisUtterance: class {},
};
assert.equal(isSpeechSupported(), true);
if (originalWindow === undefined) delete globalThis.window;
else globalThis.window = originalWindow;

class Utterance {
  constructor(text) {
    this.text = text;
    this.rate = null;
  }
}

const events = [];
const synthesis = {
  cancel() {
    events.push("cancel");
  },
  speak(utterance) {
    events.push(`speak:${utterance.text}:${utterance.rate}`);
  },
};
const task = { id: 7, name: "Brush teeth", description: "Two minutes" };
const first = speakTask(task, { synthesis, Utterance, rate: 0.75 });
const second = speakTask(task, { synthesis, Utterance, rate: 0.75 });
assert.equal(first.text, "Brush teeth. Two minutes");
assert.equal(second.rate, 0.75);
assert.deepEqual(events, [
  "cancel",
  "speak:Brush teeth. Two minutes:0.75",
  "cancel",
  "speak:Brush teeth. Two minutes:0.75",
]);

assert.equal(cancelTaskSpeech(8, { synthesis }), false);
assert.equal(events.length, 4);
assert.equal(cancelTaskSpeech(7, { synthesis }), true);
assert.deepEqual(events.at(-1), "cancel");

assert(tasksSource.includes("{speechSupported && ("));
assert(tasksSource.includes('type="button"'));
assert.equal((tasksSource.match(/aria-label=\{`Read \$\{task\.name\} aloud`\}/g) || []).length, 1);
assert(tasksSource.includes("aria-label={`Read ${task.name} aloud`}"));
assert(tasksSource.includes("onClick={() => speakTask(task"));
assert(tasksSource.includes("<Volume2"));
assert(tasksSource.includes("useEffect(() => () => cancelTaskSpeech(task.id), [task.id]);"));
assert(tasksSource.includes("useEffect(() => () => cancelTaskSpeech(), [viewMode]);"));
assert.equal((tasksSource.match(/speakTask\(/g) || []).length, 1);
const speakerIndex = tasksSource.indexOf("aria-label={`Read ${task.name} aloud`}");
const menuIndex = tasksSource.indexOf("aria-label={`Options for ${task.name}`}");
assert(speakerIndex > 0);
assert(menuIndex > speakerIndex);
assert(!dashboardSource.includes("speakTask"));
assert(!dashboardSource.includes("Volume2"));

assert(settingsSource.includes('const [speechRate, setSpeechRate] = useState("1");'));
assert(settingsSource.includes("setSpeechRate(String(s.speech_rate ?? 1));"));
assert(settingsSource.includes("const rate = normalizeSpeechRate(speechRate);"));
assert(settingsSource.includes("await setAdminSettings({ family_name: familyName, speech_rate: rate });"));
assert(settingsSource.includes('type="number"'));
assert(settingsSource.includes('min="0.5"'));
assert(settingsSource.includes('max="1.5"'));
assert(!settingsSource.includes("clan_id"));
assert(docsSource.includes("**Read-aloud control**"));
assert(docsSource.includes("**speaking rate**"));
assert(!/\bslug\b/i.test(docsSource));
assert(!/tenant URL/i.test(docsSource));

console.log("read-aloud helper verified");
