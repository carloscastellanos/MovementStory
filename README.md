# Something Moves

A kiosk-style React + TypeScript experience in which webcam movement reveals a short AI-generated story one fragment at a time.

## How it works

1. A visitor chooses a theme or enters a short prompt.
2. The browser requests webcam permission and calls `/api/story` once to generate a ten-part micro-story.
3. The webcam stream is sampled locally at a tiny 96 × 54 pixel size. Frame differencing measures how many pixels changed between samples.
4. When the changed-pixel ratio crosses the threshold, one fragment is revealed. The detector must see a short quiet period before it can trigger again, so one continuous movement does not spill the whole story.
5. The camera stops when the visitor restarts or the kiosk resets.

**Privacy:** raw frames and derived pixel data stay in the browser. The API receives only the visitor's text theme. The server-side OpenRouter key is never included in the frontend bundle.

## Requirements

- Node.js 20.19+ or 22.12+
- An OpenRouter API key with available credits
- A Vercel account for the simplest deployment path
- A webcam and a modern browser

Webcam access requires a secure context: `localhost` is suitable for local development, and a deployed site should use HTTPS.

## Run locally

This project uses a Vercel Function for the OpenRouter request. It uses the official OpenAI JavaScript SDK pointed at OpenRouter’s OpenAI-compatible Responses API. Use the Vercel development server for local full-stack testing; the plain Vite server only serves the frontend.

```bash
npm install
npm install -g vercel
vercel login
vercel link
```

Create an API key in your OpenRouter dashboard, then add it to the linked Vercel project's **Development** environment. The CLI prompts for the value, so you do not need to put the key in a source file:

```bash
vercel env add OPENROUTER_API_KEY development
```

`OPENROUTER_MODEL` is optional; the code defaults to `openai/gpt-4.1-mini`. To set it explicitly, run `vercel env add OPENROUTER_MODEL development` and enter an OpenRouter model slug in `provider/model` format.

Then start the app:

```bash
npm run dev:vercel
```

Open the local URL printed by Vercel, grant camera access, choose a theme, and move in front of the camera. `vercel dev` loads the linked project's Development environment variables automatically. The plain `npm run dev` command starts Vite only; it does not serve the `/api/story` function.

`openai/gpt-4.1-mini` is the default because it is a cost-conscious option for short, bounded creative text and supports JSON-schema structured outputs on OpenRouter. To experiment with another model, change `OPENROUTER_MODEL` in your local environment and in Vercel's project environment variables. Choose a model that supports the Responses API and structured outputs.

## Publish on Vercel

1. Put this project in a Git repository (GitHub is convenient).
2. Sign in at Vercel and choose **Add New → Project**, then import the repository.
3. Vercel should detect Vite. Keep the default build command (`npm run build`) and output directory (`dist`). The `/api/story` file is deployed as a server-side function.
4. In the Vercel project, open **Settings → Environment Variables** and add:
   - `OPENROUTER_API_KEY` = your OpenRouter API key
   - `OPENROUTER_MODEL` = `openai/gpt-4.1-mini` (optional; this is also the code default)
   - `OPENROUTER_SITE_URL` = your deployed HTTPS URL (optional; used for OpenRouter app attribution)
5. Deploy. After the first deployment, open the HTTPS URL and test webcam permission and the story-generation endpoint.
6. For later changes, push to the connected Git repository. Vercel will build a preview; merge or deploy to production when ready.

You can also publish from the terminal after linking the project:

```bash
vercel login
vercel link
vercel env add OPENROUTER_API_KEY production
vercel --prod
```

The model setting is optional because the code defaults to `openai/gpt-4.1-mini`. Add `OPENROUTER_MODEL` in the Production environment only if you want to override that default.

## Kiosk setup

For a public installation, open the production HTTPS URL in a dedicated browser profile and launch it in fullscreen/kiosk mode. For Chrome on macOS, a starting point is:

```bash
open -a "Google Chrome" --args --kiosk https://YOUR-VERCEL-DOMAIN.vercel.app
```

Allow camera access for the site before putting the browser into kiosk mode. Test the actual camera, lighting, visitor distance, and screen size at the installation site. Disable sleep/screensaver behavior on the kiosk computer.

The experience automatically returns to the theme screen after two minutes without a detected movement, or 45 seconds after the final fragment. Visitors can also select **Start over** at any time.

## Tune movement detection

The first tuning values are in `src/App.tsx`:

```ts
const MOTION_THRESHOLD = 0.055;
const PIXEL_DELTA = 24;
const QUIET_REARM_MS = 700;
const COOLDOWN_MS = 1_100;
```

- Lower `MOTION_THRESHOLD` (for example `0.035`) if visitors have to move too much to trigger a line.
- Raise it (for example `0.08`) if small movements or camera noise trigger lines.
- Lower `PIXEL_DELTA` to count subtler brightness changes; raise it to ignore more image noise.
- Increase `QUIET_REARM_MS` if one gesture causes multiple lines. Decrease it if visitors have to wait too long between gestures.

Tune with the final camera, lighting, background, and visitor distance. Frame differencing is intentionally simple: it detects image change, not a person's identity or pose.

## Before a public launch

This is a working prototype, not a hardened public kiosk service. The API route validates and bounds the theme, but it does not yet implement persistent rate limiting or visitor authentication. Before exposing it widely, add an abuse-control layer (for example, Vercel Firewall/rate limiting or a small server-side usage ledger), set a spending limit on your OpenRouter key and monitor usage in your OpenRouter dashboard, and keep the API key restricted to the project where possible. A shared public endpoint can otherwise be called outside the kiosk UI.

Also test camera permission recovery, browser refresh behavior, low-light false positives, and what happens when the network or OpenRouter API is unavailable.
