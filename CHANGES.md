# PhytoSense: Vercel backend changes

## What this adds

No existing file is overwritten. Everything below is new.

| File | Purpose |
|---|---|
| `api/analyze.js` | `POST /api/analyze`. Checks the leaf photo (type, size, real file signature), then calls the NVIDIA vision model. |
| `api/ask.js` | `POST /api/ask`. Checks the chat history, then calls the NVIDIA text model. |
| `lib/nvidia.js` | Single NVIDIA client. Timeout, one retry on 429/503, safe error messages. |
| `lib/http.js` | CORS allowlist, JSON parsing, rate limiting, error responses. |
| `lib/prompts.js` | System prompts. **Contains placeholder text (see step 3).** |
| `vercel.json` | Raises the function time limit to 60 seconds. |
| `.env.example` | The variables to set in Vercel. Contains no values. |
| `test-local.js` | 13 offline checks. Run with `node test-local.js`. |

## Setup

1. Copy these files into the repository. The Vercel project root must be the folder that contains `index.html` and `api/`.
2. In Vercel, go to Project, then Settings, then Environment Variables. Add:
   - `NVIDIA_API_KEY`: mark it **Sensitive**.
   - `NVIDIA_MODEL`: the exact model ID. It must accept images for `/api/analyze`.
   - `NVIDIA_BASE_URL`: optional. Leave it out to use the default.
   - `ALLOWED_ORIGINS`: optional. Only needed if the frontend is hosted on a different domain.
3. Replace the placeholder text in `lib/prompts.js` with the exact prompts from the original `app.js` and `worker.js`. Until you do, answers will not match the current app.
4. Add `.env` to `.gitignore`. Never commit keys.
5. If the NVIDIA key was ever pasted into `config.js`, GitHub, or a screenshot, create a new key in NVIDIA and revoke the old one.
6. Deploy. Vercel rebuilds automatically on push.

## Frontend changes still needed

These are **not** included yet because they depend on `app.js` and `index.html`, which I have not been able to read.

- **Serve the site from the same Vercel project.** GitHub Pages cannot run `/api` functions. A relative `/api/...` call from GitHub Pages returns 404.
- Remove the screen and code that asks visitors for an API URL.
- Point the fetch calls to `/api/analyze` and `/api/ask`. Remove the Cloudflare Worker URL from `config.js`.
- Request bodies:
  - Analyze: `{ "image": "data:image/jpeg;base64,...", "language": "en" | "ta", "notes": "optional" }`
  - Ask: `{ "messages": [{ "role": "user" | "assistant", "content": "..." }], "language": "en" | "ta" }`
- Response bodies:
  - Success: `{ "ok": true, "reply": "..." }`
  - Failure: `{ "ok": false, "error": { "code": "...", "message": "..." } }`
  - The frontend should read `reply` and show `error.message`.
- Keep the existing Tamil and English selection, loading indicators, and result cards unchanged.
- Bump the service worker cache name in `sw.js` so returning visitors get the new frontend.

## Testing

Offline (already run, 13/13 passed):

```
node test-local.js
```

Live (run after deployment, replace the URL):

```
curl -s -X POST https://YOUR-SITE.vercel.app/api/ask \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"What causes yellow leaves on tomato plants?"}],"language":"en"}'
```

Expected: `{"ok":true,"reply":"..."}`.

Also check:
- A text file sent as an image returns `400 INVALID_IMAGE`.
- A photo over 3 MB returns `413 IMAGE_TOO_LARGE`.
- Removing `NVIDIA_API_KEY` in a preview deployment returns `503 NOT_CONFIGURED`, and the key never appears in responses or browser tools.
- Eleven analyze requests from one device within a minute return `429 RATE_LIMITED` on the eleventh.

## Known limits

- **Rate limiting is per serverless instance.** It blunts bursts but is not a global quota. A hard shared limit needs a shared store such as Upstash Redis. I did not add it because that adds a dependency.
- **One shared NVIDIA key.** Every visitor draws from the same quota. Watch usage in the NVIDIA dashboard.
- **Body size.** Vercel rejects request bodies above about 4.5 MB before this code runs. The frontend's existing image resize keeps uploads under that.
- **Not yet tested live.** The offline tests cover validation and the missing-key path only. I could not call NVIDIA or deploy to Vercel from my environment, so the model's response quality and the vision model's behaviour are still unverified.
- **Function time limit.** The 60-second value in `vercel.json` may exceed your Vercel plan's limit. If deployment fails with a limit error, lower it to your plan's maximum.
- **Cloudflare.** Once the Vercel version works, the Cloudflare Worker can be retired. Delete its NVIDIA secret from Cloudflare as well.
