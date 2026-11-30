import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";

const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
});

// App Check is required by Firebase AI Logic. A debug token is accepted for hackathon judging.
// "true" prints a fresh debug token in the console; a UUID uses that pre-registered token.
const dbg = import.meta.env.VITE_APPCHECK_DEBUG;
if (dbg && dbg !== "false") self.FIREBASE_APPCHECK_DEBUG_TOKEN = dbg === "true" ? true : dbg;
initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(import.meta.env.VITE_RECAPTCHA_SITE_KEY),
  isTokenAutoRefreshEnabled: true,
});

const ai = getAI(app, { backend: new GoogleAIBackend() });
// Primary cloud model, then a lighter fallback if the primary is overloaded.
const CLOUD_MODELS = [import.meta.env.VITE_CLOUD_MODEL || "gemini-3.5-flash", "gemini-3.5-flash-lite"];

const onDevice = (system) => ({
  createOptions: {
    expectedInputs: [{ type: "text", languages: ["en"] }],
    expectedOutputs: [{ type: "text", languages: ["en"] }],
    initialPrompts: [{ role: "system", content: [{ type: "text", value: system }] }],
  },
});

const REDACT_SYS =
  "You redact personal data from letters. Replace every person's name with [NAME], every street address with [ADDRESS], " +
  "and any remaining personal identifier with [ID]. Keep organisation names, amounts, dates and all other text exactly as written. " +
  "Output only the redacted letter.";
const SUMMARY_SYS =
  "You explain official letters in plain English for someone who finds them confusing. Be short, calm and concrete.";
const ACTION_SYS =
  "You help people respond to official letters (bills, council, landlord, tax, health, benefits). Personal data has been " +
  "replaced with placeholders like [NAME]; keep those placeholders in any draft. Be practical and accurate, and say when " +
  "the person should get professional or free advice.";

// Redaction must never leave the device, so it is ONLY_ON_DEVICE (no cloud fallback).
const redactModel = getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: onDevice(REDACT_SYS) });

const hybrid = (mode, system) =>
  getGenerativeModel(ai, { mode, inCloudParams: { model: CLOUD_MODELS[0], systemInstruction: system }, onDeviceParams: onDevice(system) });
const cloudOnly = (model, system) =>
  getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams: { model, systemInstruction: system } });

// Summary: quick, free and private on-device; falls back to cloud (it only ever sees redacted text).
const summaryHybrid = hybrid(InferenceMode.PREFER_ON_DEVICE, SUMMARY_SYS);
const summaryCloud = CLOUD_MODELS.map((m) => cloudOnly(m, SUMMARY_SYS));
// Action plan + reply: needs a stronger model, so cloud first; on-device is the offline fallback.
const actionCloud = CLOUD_MODELS.map((m) => cloudOnly(m, ACTION_SYS));
const actionDevice = getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: onDevice(ACTION_SYS) });

async function run(model, prompt) {
  const t0 = performance.now();
  const result = await model.generateContent(prompt);
  return {
    text: result.response.text().trim(),
    source: String(result.response.inferenceSource || "IN_CLOUD").toUpperCase(), // ON_DEVICE | IN_CLOUD
    ms: Math.round(performance.now() - t0),
  };
}

// Try each model in order; return the first success.
async function firstOk(models, prompt) {
  let last;
  for (const m of models) {
    try {
      return await run(m, prompt);
    } catch (e) {
      last = e;
      console.warn("Model failed, trying next:", e.message);
    }
  }
  throw last;
}

// The on-device model has a small context window, so redact in paragraph chunks.
function chunks(text, max = 1200) {
  const out = [];
  let cur = "";
  for (const para of text.split(/\n\s*\n/)) {
    if (cur && (cur + "\n\n" + para).length > max) { out.push(cur); cur = para; }
    else cur = cur ? cur + "\n\n" + para : para;
  }
  if (cur) out.push(cur);
  return out;
}

export async function redactOnDevice(text) {
  const t0 = performance.now();
  const parts = [];
  for (const c of chunks(text)) {
    const r = await run(redactModel, `Redact this text:\n\n${c}`);
    // Guard against a model that echoes the prompt or rambles: fall back to the pattern-redacted chunk.
    const bad = r.text.includes("You redact personal data") || r.text.length > c.length * 1.5 || r.text.length < c.length * 0.4;
    if (bad) throw new Error("On-device redaction output failed sanity check");
    parts.push(r.text);
  }
  return { text: parts.join("\n\n"), source: "ON_DEVICE", ms: Math.round(performance.now() - t0) };
}

export async function summarize(redacted) {
  const prompt =
    `Read this letter and reply in exactly this format:\n` +
    `FROM: who sent it\nABOUT: one sentence\nMONEY: any amount owed or paid, or "none"\n` +
    `DEADLINE: the key date, or "none"\nURGENCY: low, medium or high\nIN SHORT: 2-3 plain sentences\n\nLetter:\n${redacted}`;
  // On-device first (SDK falls back to cloud if no local model); if the local model rejects the input
  // (e.g. too large for its context window), go straight to the cloud chain.
  return firstOk([summaryHybrid, ...summaryCloud], prompt);
}

export async function actionPlan(redacted, goal) {
  const prompt =
    `Letter (personal data redacted):\n${redacted}\n\n` +
    `What the reader wants: ${goal || "understand what to do"}\n\n` +
    `Reply with two sections:\nWHAT TO DO: a numbered list of concrete steps with dates.\n` +
    `DRAFT REPLY: a short, polite reply letter they could send, using the placeholders.`;
  return firstOk([...actionCloud, actionDevice], prompt);
}

export async function onDeviceAvailability() {
  try {
    if (!("LanguageModel" in self)) return "unsupported";
    return await self.LanguageModel.availability();
  } catch {
    return "unsupported";
  }
}
