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
if (import.meta.env.VITE_APPCHECK_DEBUG === "true") self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(import.meta.env.VITE_RECAPTCHA_SITE_KEY),
  isTokenAutoRefreshEnabled: true,
});

const ai = getAI(app, { backend: new GoogleAIBackend() });
const CLOUD_MODEL = import.meta.env.VITE_CLOUD_MODEL || "gemini-3.5-flash";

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

// Summary: quick and private on-device; falls back to cloud (it only ever sees redacted text).
const summaryModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: { model: CLOUD_MODEL, systemInstruction: SUMMARY_SYS },
  onDeviceParams: onDevice(SUMMARY_SYS),
});

// Action plan + reply: needs a stronger model, so prefers cloud; falls back to on-device when offline.
const actionModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_IN_CLOUD,
  inCloudParams: { model: CLOUD_MODEL, systemInstruction: ACTION_SYS },
  onDeviceParams: onDevice(ACTION_SYS),
});

async function run(model, prompt) {
  const t0 = performance.now();
  const result = await model.generateContent(prompt);
  return {
    text: result.response.text().trim(),
    source: result.response.inferenceSource, // "ON_DEVICE" | "IN_CLOUD"
    ms: Math.round(performance.now() - t0),
  };
}

export async function redactOnDevice(text) {
  return run(redactModel, `Redact this letter:\n\n${text}`);
}

export async function summarize(redacted) {
  return run(
    summaryModel,
    `Read this letter and reply in exactly this format:\n` +
      `FROM: who sent it\nABOUT: one sentence\nMONEY: any amount owed or paid, or "none"\n` +
      `DEADLINE: the key date, or "none"\nURGENCY: low, medium or high\nIN SHORT: 2-3 plain sentences\n\nLetter:\n${redacted}`
  );
}

export async function actionPlan(redacted, goal) {
  return run(
    actionModel,
    `Letter (personal data redacted):\n${redacted}\n\n` +
      `What the reader wants: ${goal || "understand what to do"}\n\n` +
      `Reply with two sections:\nWHAT TO DO: a numbered list of concrete steps with dates.\n` +
      `DRAFT REPLY: a short, polite reply letter they could send, using the placeholders.`
  );
}

export async function onDeviceAvailability() {
  try {
    if (!("LanguageModel" in self)) return "unsupported";
    return await self.LanguageModel.availability();
  } catch {
    return "unsupported";
  }
}
