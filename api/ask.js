const { applyCors, rateLimit, readJsonBody, sendJson, sendFailure, httpErr } = require("../lib/http");
const { chat } = require("../lib/nvidia");
const { ASK_SYSTEM, languageInstruction } = require("../lib/prompts");

const MAX_TURNS = 10;
const MAX_CHARS = 1000;
const MAX_BODY_BYTES = 64 * 1024;
const LANGUAGES = new Set(["en", "ta"]);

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
    rateLimit(req, { name: "ask", max: 30 });
    const body = await readJsonBody(req, MAX_BODY_BYTES);

    const language = body.language === undefined ? "en" : body.language;
    if (!LANGUAGES.has(language)) {
      throw httpErr(400, "INVALID_LANGUAGE", "Language must be 'en' or 'ta'.");
    }

    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      throw httpErr(400, "INVALID_MESSAGES", "Send at least one message.");
    }

    // Keep only the most recent turns. Client-sent "system" messages are rejected.
    const history = body.messages.slice(-MAX_TURNS).map((m) => {
      if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") {
        throw httpErr(400, "INVALID_MESSAGES", "Each message needs a role ('user' or 'assistant') and text.");
      }
      const content = m.content.trim();
      if (!content) {
        throw httpErr(400, "INVALID_MESSAGES", "Messages cannot be empty.");
      }
      if (content.length > MAX_CHARS) {
        throw httpErr(400, "MESSAGE_TOO_LONG", `Each message must be ${MAX_CHARS} characters or fewer.`);
      }
      return { role: m.role, content };
    });

    if (history[history.length - 1].role !== "user") {
      throw httpErr(400, "INVALID_MESSAGES", "The last message must come from the user.");
    }

    const reply = await chat({
      maxTokens: 600,
      temperature: 0.3,
      messages: [
        { role: "system", content: `${ASK_SYSTEM}\n${languageInstruction(language)}` },
        ...history,
      ],
    });

    return sendJson(res, 200, { ok: true, reply, language });
  } catch (err) {
    return sendFailure(res, err);
  }
};
