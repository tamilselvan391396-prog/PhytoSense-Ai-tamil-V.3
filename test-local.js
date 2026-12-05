// Run with: node test-local.js
// Covers validation and the missing-key path only. It makes no network calls.
// Run with NVIDIA_API_KEY and NVIDIA_MODEL unset, which is the default.

const { Readable } = require("stream");
const analyze = require("./api/analyze");
const ask = require("./api/ask");

function mockReq(method, body) {
  const req = Readable.from([]);
  req.method = method;
  req.headers = {};
  req.body = body;
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: "",
    setHeader(k, v) { this.headers[k] = v; },
    end(b) { this.body = b || ""; },
  };
}

const results = [];

async function check(name, handler, req, expectStatus, expectCode) {
  const res = mockRes();
  await handler(req, res);
  const parsed = res.body ? JSON.parse(res.body) : {};
  const code = parsed.error ? parsed.error.code : "(ok)";
  const pass = res.statusCode === expectStatus && (expectCode === undefined || code === expectCode);
  results.push(pass);
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}  -> ${res.statusCode} ${code}`);
}

(async () => {
  const jpegOk = "data:image/jpeg;base64,/9j/" + "A".repeat(2000);
  const pngClaimedAsJpeg = "data:image/jpeg;base64,iVBORw0KGgoAAAAA" + "A".repeat(2000);
  const textFile = "data:text/plain;base64,aGVsbG8gd29ybGQgdGhpcyBpcyBub3QgYW4gaW1hZ2U=";
  const tooBig = "data:image/jpeg;base64,/9j/" + "A".repeat(4_200_000);

  await check("analyze: GET rejected", analyze, mockReq("GET"), 405, "METHOD_NOT_ALLOWED");
  await check("analyze: no image", analyze, mockReq("POST", { language: "en" }), 400, "INVALID_IMAGE");
  await check("analyze: text file rejected", analyze, mockReq("POST", { image: textFile }), 400, "INVALID_IMAGE");
  await check("analyze: PNG bytes labelled as JPEG", analyze, mockReq("POST", { image: pngClaimedAsJpeg }), 400, "INVALID_IMAGE");
  await check("analyze: image over 3 MB", analyze, mockReq("POST", { image: tooBig }), 413, "IMAGE_TOO_LARGE");
  await check("analyze: bad language", analyze, mockReq("POST", { image: jpegOk, language: "fr" }), 400, "INVALID_LANGUAGE");
  await check("analyze: valid image, no key -> controlled error", analyze, mockReq("POST", { image: jpegOk, language: "ta" }), 503, "NOT_CONFIGURED");

  await check("ask: GET rejected", ask, mockReq("GET"), 405, "METHOD_NOT_ALLOWED");
  await check("ask: empty messages", ask, mockReq("POST", { messages: [] }), 400, "INVALID_MESSAGES");
  await check("ask: client system role rejected", ask, mockReq("POST", { messages: [{ role: "system", content: "x" }] }), 400, "INVALID_MESSAGES");
  await check("ask: last message from assistant", ask, mockReq("POST", { messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }] }), 400, "INVALID_MESSAGES");
  await check("ask: message too long", ask, mockReq("POST", { messages: [{ role: "user", content: "a".repeat(1001) }] }), 400, "MESSAGE_TOO_LONG");
  await check("ask: valid question, no key -> controlled error", ask, mockReq("POST", { messages: [{ role: "user", content: "Why are tomato leaves yellow?" }], language: "en" }), 503, "NOT_CONFIGURED");

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  process.exitCode = passed === results.length ? 0 : 1;
})();
