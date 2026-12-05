// Shared helpers for the PhytoSense API routes.

const buckets = new Map();

function httpErr(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function clientKey(req) {
  const fwd = req.headers["x-forwarded-for"];
  const first = String(Array.isArray(fwd) ? fwd[0] : fwd || "").split(",")[0].trim();
  return first || (req.socket && req.socket.remoteAddress) || "unknown";
}

// Fixed-window limiter kept in memory. Each serverless instance keeps its own
// counter, so this blunts bursts. It is not a global quota (see CHANGES.md).
function rateLimit(req, { name, max, windowMs = 60000 }) {
  const now = Date.now();
  const key = `${name}:${clientKey(req)}`;
  let entry = buckets.get(key);
  if (!entry || now - entry.start >= windowMs) {
    entry = { start: now, count: 0 };
  }
  entry.count += 1;
  buckets.set(key, entry);

  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (now - v.start >= windowMs) buckets.delete(k);
    }
  }

  if (entry.count > max) {
    const err = httpErr(429, "RATE_LIMITED", "Too many requests. Please wait a minute and try again.");
    err.retryAfter = Math.max(1, Math.ceil((windowMs - (now - entry.start)) / 1000));
    throw err;
  }
}

// Only origins listed in ALLOWED_ORIGINS get CORS headers. Same-origin requests
// (frontend served from the same Vercel project) need no CORS at all.
function applyCors(req, res) {
  const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = req.headers.origin;
  if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("Vary", "Origin");
  }
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function sendFailure(res, err) {
  if (err && err.status && err.code) {
    if (err.retryAfter) res.setHeader("Retry-After", String(err.retryAfter));
    return sendJson(res, err.status, {
      ok: false,
      error: { code: err.code, message: err.message },
    });
  }
  // Log only the error type, never the request body or any key.
  console.error("Unexpected API error:", err && err.name ? err.name : "unknown");
  return sendJson(res, 500, {
    ok: false,
    error: { code: "INTERNAL", message: "Something went wrong. Please try again." },
  });
}

function readRaw(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(httpErr(413, "PAYLOAD_TOO_LARGE", "The request is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => reject(httpErr(400, "BAD_REQUEST", "Could not read the request.")));
  });
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw httpErr(400, "BAD_REQUEST", "The request must be valid JSON.");
  }
}

async function readJsonBody(req, maxBytes) {
  let body = req.body;
  if (body === undefined || body === null) {
    const raw = await readRaw(req, maxBytes);
    body = raw ? parseJson(raw) : {};
  } else if (typeof body === "string") {
    body = parseJson(body);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw httpErr(400, "BAD_REQUEST", "The request must be a JSON object.");
  }
  return body;
}

module.exports = { httpErr, rateLimit, applyCors, sendJson, sendFailure, readJsonBody };
