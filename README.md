# Letter Decoder

**Official letters in plain English, without handing your personal details to the cloud.**

Council tax notices, rent increases, bills and benefit letters are dense and stressful, and the people who struggle most
with them (older people, people reading in a second language, people under financial pressure) are also the people who
should be most careful about pasting a letter full of names, addresses and account numbers into a chatbot.

Letter Decoder splits the work between an on-device model and the cloud using **Firebase AI Logic hybrid inference**:

| Step | Where it runs | Why |
|---|---|---|
| 1. Remove personal details | Pattern rules + **Gemini Nano on-device only** (`ONLY_ON_DEVICE`) | Raw letter never leaves the device |
| 2. Plain-English summary, deadline, urgency | `PREFER_ON_DEVICE`, cloud fallback | Fast, free and offline when possible; fallback only ever sees redacted text |
| 3. Action plan and draft reply | `PREFER_IN_CLOUD`, on-device fallback | Needs a stronger model; still works offline |

Every result shows whether it ran on-device or in the cloud (`response.inferenceSource`) and how long it took, and the
app shows the exact redacted text that is allowed to leave the device.

## Firebase products used
- **Firebase AI Logic** (Gemini Developer API backend) with hybrid inference: `src/firebase.js`
- **App Check** with reCAPTCHA Enterprise (required by AI Logic)
- **Firebase Hosting**

## Run locally
1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in your Firebase web config and reCAPTCHA Enterprise site key.
3. `npm run dev`, open in desktop Chrome. With `VITE_APPCHECK_DEBUG=true`, copy the debug token from the console and
   register it in Firebase console → App Check → Manage debug tokens.

On-device inference needs Chrome desktop with the built-in Prompt API (Gemini Nano). Without it, the app still works:
redaction falls back to pattern rules (and warns that names were not removed) and the other steps use the cloud.

## Deploy
`npm run build && npx firebase-tools deploy --only hosting`

## License
Apache 2.0. Sample letters are fictional. Not legal or financial advice.
