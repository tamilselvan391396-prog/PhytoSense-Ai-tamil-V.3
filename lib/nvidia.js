// Central NVIDIA client. Secrets come only from server-side environment variables.
const { httpErr } = require("./http");

const TIMEOUT_MS = 20000;
const RETRY_ON = new Set([429, 503]);

function getConfig() {
  const apiKey = process.env.NVIDIA_API_KEY;
  const model = process.env.NVIDIA_MODEL;
  const baseUrl = (process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1").replace(/\/+$/, "");
  if (!apiKey || !model) {
    console.error("NVIDIA_API_KEY or NVIDIA_MODEL is not set");
    throw httpErr(503, "NOT_CONFIGURED", "The AI service is not available right now. Please try again later.");
  }
  return { apiKey, model, baseUrl };
}

function post(url, apiKey, payload) {
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

async function chat({ messages, maxTokens = 700, temperature = 0.2 }) {
  const { apiKey, model, baseUrl } = getConfig();
  const url = `${baseUrl}/chat/completions`;
  const payload = { model, messages, max_tokens: maxTokens, temperature, stream: false };

  let res;
  try {
    res = await post(url, apiKey, payload);
    if (RETRY_ON.has(res.status)) {
      await new Promise((r) => setTimeout(r, 1000));
      res = await post(url, apiKey, payload);
    }
  } catch (err) {
    if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw httpErr(504, "UPSTREAM_TIMEOUT", "The AI service took too long to respond. Please try again.");
    }
    throw httpErr(502, "UPSTREAM_UNREACHABLE", "The AI service could not be reached. Please try again shortly.");
  }

  if (!res.ok) {
    // Log the status only: never the response body, the key, or the request.
    console.error(`NVIDIA responded with HTTP ${res.status}`);
    if (res.status === 429) {
      throw httpErr(429, "UPSTREAM_RATE_LIMITED", "The AI service is busy right now. Please try again in a minute.");
    }
    if (res.status === 400) {
      throw httpErr(422, "UPSTREAM_REJECTED", "The AI service could not process this request. Please try a different photo or a shorter question.");
    }
    throw httpErr(502, "UPSTREAM_ERROR", "The AI service is unavailable right now. Please try again shortly.");
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw httpErr(502, "UPSTREAM_BAD_RESPONSE", "The AI service returned an unexpected response.");
  }
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) {
    throw httpErr(502, "UPSTREAM_BAD_RESPONSE", "The AI service returned an empty response. Please try again.");
  }
  return text.trim();
}

module.exports = { chat };
