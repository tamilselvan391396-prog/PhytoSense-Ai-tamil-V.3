const { applyCors, rateLimit, readJsonBody, sendJson, sendFailure, httpErr } = require("../lib/http");
const { chat } = require("../lib/nvidia");
const { ANALYZE_SYSTEM, languageInstruction } = require("../lib/prompts");

// Vercel rejects request bodies above about 4.5 MB before this code runs.
// Base64 adds about a third, so the decoded image is capped at 3 MB.
const MAX_BODY_BYTES = 4.4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MIN_IMAGE_BYTES = 1024;
const IMAGE_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const LANGUAGES = new Set(["en", "ta"]);

// Check the real file signature, so a renamed file is not accepted as an image.
function sniffMime(b64) {
  const head = Buffer.from(b64.slice(0, 16), "base64");
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head.toString("hex", 0, 4) === "89504e47") return "image/png";
  if (head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

module.exports = async function handler(req, res) {
  applyCors(req, res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return sendJson(res, 405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } });
  }

  try {
    rateLimit(req, { name: "analyze", max: 10 });
    const body = await readJsonBody(req, MAX_BODY_BYTES);

    const language = body.language === undefined ? "en" : body.language;
    if (!LANGUAGES.has(language)) {
      throw httpErr(400, "INVALID_LANGUAGE", "Language must be 'en' or 'ta'.");
    }

    if (typeof body.image !== "string") {
      throw httpErr(400, "INVALID_IMAGE", "Please attach a leaf photo.");
    }
    const match = IMAGE_PATTERN.exec(body.image);
    if (!match) {
      throw httpErr(400, "INVALID_IMAGE", "Only JPEG, PNG or WebP photos are accepted.");
    }
    const mime = match[1];
    const approxBytes = Math.floor((match[2].length * 3) / 4);
    if (approxBytes > MAX_IMAGE_BYTES) {
      throw httpErr(413, "IMAGE_TOO_LARGE", "The photo is too large. Please use a smaller image.");
    }
    if (approxBytes < MIN_IMAGE_BYTES) {
      throw httpErr(400, "INVALID_IMAGE", "The photo file looks empty or damaged. Please try again.");
    }
    if (sniffMime(match[2]) !== mime) {
      throw httpErr(400, "INVALID_IMAGE", "The file does not match its image type. Please upload a JPEG, PNG or WebP photo.");
    }

    const note = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : "";
    const userText = [
      languageInstruction(language),
      note ? `Farmer's note (context only): ${note}` : null,
      "Analyse this leaf photo.",
    ]
      .filter(Boolean)
      .join("\n");

    const reply = await chat({
      maxTokens: 700,
      temperature: 0.2,
      messages: [
        { role: "system", content: ANALYZE_SYSTEM },
        {
          role: "user",
          content: [
            { type: "text", text: userText },
            { type: "image_url", image_url: { url: body.image } },
          ],
        },
      ],
    });

    return sendJson(res, 200, { ok: true, reply, language });
  } catch (err) {
    return sendFailure(res, err);
  }
};
