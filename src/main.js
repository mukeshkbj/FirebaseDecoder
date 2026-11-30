// Loaded dynamically so a missing Firebase config shows a clear message instead of a blank page.
const fb = import("./firebase.js").catch((e) => {
  const el = document.getElementById("device-status");
  el.textContent = "Firebase not configured: see README";
  el.dataset.state = "warn";
  throw e;
});
import { patternRedact, countPlaceholders } from "./redact.js";
import { SAMPLES } from "./samples.js";

const $ = (id) => document.getElementById(id);
let redacted = "";

const STATUS = {
  available: ["On-device AI ready", "ok"],
  downloadable: ["On-device AI will download on first use", "warn"],
  downloading: ["On-device AI downloading…", "warn"],
  unavailable: ["No on-device AI here: cloud only, after redaction", "warn"],
  unsupported: ["No on-device AI in this browser: cloud only, after redaction", "warn"],
};
fb.then((f) => f.onDeviceAvailability()).then((a) => {
  const [label, state] = STATUS[a] || [`On-device: ${a}`, "warn"];
  $("device-status").textContent = label;
  $("device-status").dataset.state = state;
});

function badge(el, source, ms) {
  el.textContent = `${source === "ON_DEVICE" ? "On-device" : source === "IN_CLOUD" ? "Cloud" : source} · ${ms} ms`;
  el.dataset.state = source === "ON_DEVICE" ? "ok" : source === "IN_CLOUD" ? "cloud" : "warn";
}

function renderCounts(counts) {
  const ul = $("redact-counts");
  ul.innerHTML = "";
  const entries = Object.entries(counts);
  if (!entries.length) ul.innerHTML = "<li>No personal details found</li>";
  for (const [label, n] of entries) {
    const li = document.createElement("li");
    li.textContent = `${n} × ${label}`;
    ul.appendChild(li);
  }
}

function renderSummary(text) {
  const dl = $("summary");
  dl.innerHTML = "";
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  let parsed = 0;
  for (const line of lines) {
    const m = line.match(/^\**([A-Z ]{3,12})\**:\s*(.+)$/);
    if (!m) continue;
    parsed++;
    const dt = document.createElement("dt");
    dt.textContent = m[1].trim();
    const dd = document.createElement("dd");
    dd.textContent = m[2].replace(/\*\*/g, "");
    if (m[1].trim() === "URGENCY") dd.dataset.urgency = m[2].toLowerCase().match(/high|medium|low/)?.[0] || "";
    dl.append(dt, dd);
  }
  if (!parsed) dl.textContent = text;
}

document.querySelectorAll("[data-sample]").forEach((b) =>
  b.addEventListener("click", () => ($("input").value = SAMPLES[b.dataset.sample]))
);

$("decode").addEventListener("click", async () => {
  const input = $("input").value.trim();
  if (!input) return;
  $("decode").disabled = true;
  $("decode").textContent = "Removing personal details on your device…";
  ["privacy", "summary-card", "action-card"].forEach((id) => ($(id).hidden = true));
  $("action").textContent = "";
  $("copy").hidden = true;
  try {
    // Step 1: pattern redaction (always local), then on-device model for names and addresses.
    const first = patternRedact(input);
    let counts = { ...first.counts };
    redacted = first.text;
    try {
      const r = await (await fb).redactOnDevice(first.text);
      redacted = r.text;
      Object.assign(counts, countPlaceholders(redacted));
      badge($("redact-source"), r.source, r.ms);
    } catch {
      // No on-device model: names stay unredacted, so we tell the user rather than sending silently.
      $("redact-source").textContent = "Pattern redaction only";
      $("redact-source").dataset.state = "warn";
      counts["⚠ names not removed (no on-device AI)"] = 1;
    }
    $("redacted").textContent = redacted;
    renderCounts(counts);
    $("privacy").hidden = false;

    // Step 2: summary on redacted text.
    $("decode").textContent = "Explaining…";
    const s = await (await fb).summarize(redacted);
    renderSummary(s.text);
    badge($("summary-source"), s.source, s.ms);
    $("summary-card").hidden = false;
    $("action-card").hidden = false;
  } catch (e) {
    alert(`Something went wrong: ${e.message}`);
  } finally {
    $("decode").disabled = false;
    $("decode").textContent = "Decode privately";
  }
});

$("plan").addEventListener("click", async () => {
  if (!redacted) return;
  $("plan").disabled = true;
  $("action").textContent = "Thinking…";
  try {
    const a = await (await fb).actionPlan(redacted, $("goal").value.trim());
    $("action").textContent = a.text.replace(/\*\*/g, "").replace(/^#{1,6}\s*/gm, "").replace(/^\s*\*\s*$/gm, "");
    badge($("action-source"), a.source, a.ms);
    $("copy").hidden = !/DRAFT REPLY/i.test(a.text);
  } catch (e) {
    $("action").textContent = `Error: ${e.message}`;
  } finally {
    $("plan").disabled = false;
  }
});

$("copy").addEventListener("click", async () => {
  const draft = $("action").textContent.split(/DRAFT REPLY:?/i)[1]?.trim() || "";
  await navigator.clipboard.writeText(draft);
  $("copy").textContent = "Copied";
  setTimeout(() => ($("copy").textContent = "Copy draft reply"), 1500);
});
