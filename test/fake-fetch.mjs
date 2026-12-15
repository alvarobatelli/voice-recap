// A fake fetch that records every request and answers with real Response objects.
import { pcmToWav } from "../skills/voice-recap/scripts/lib/wav.mjs";

export const KEY = "test-key-123";

export const wavBytes = () => pcmToWav(Buffer.alloc(4800), 24000);

// responder(url, init, n) -> Response | object (JSON, status 200) | Error (thrown).
export function fakeFetch(responder) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const call = { url: String(url), init, headers: normalizeHeaders(init.headers), body: parseBody(init.body) };
    calls.push(call);
    const out = await responder(call.url, init, calls.length);
    if (out instanceof Error) throw out;
    if (out instanceof Response) return out;
    return json(out);
  };
  fn.calls = calls;
  return fn;
}

export const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
export const bytes = (buf, status = 200) => new Response(buf, { status });
export const status = (code, body = "") => new Response(body, { status: code });

function normalizeHeaders(h = {}) {
  const out = {};
  for (const [k, v] of Object.entries(h)) out[k.toLowerCase()] = v;
  return out;
}

function parseBody(body) {
  if (typeof body !== "string") return body;
  try { return JSON.parse(body); } catch { return body; }
}

// Everything a request exposes except its headers: the key must never be in here.
export const visibleParts = (call) => call.url + JSON.stringify(call.body ?? "");
