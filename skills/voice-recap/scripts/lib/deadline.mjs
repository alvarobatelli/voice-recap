// Time limits and error mapping shared by `speak` and `voices`.
import { ProviderError, tagProvider } from "../providers/errors.mjs";

// Runs fn(signal) and gives up after `ms`: the signal is aborted and a "timeout" error is raised.
export async function withTimeout(ms, fn) {
  const ac = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ac.abort(); reject(new ProviderError("timeout")); }, ms);
  });
  try { return await Promise.race([fn(ac.signal), timeout]); } finally { clearTimeout(timer); }
}

// One time budget for a whole attempt (listing voices + making the audio): left() is what remains.
export function budget(totalMs, clock = Date.now) {
  const start = clock();
  return () => Math.max(1, totalMs - (clock() - start));
}

// Any failure becomes a ProviderError that names the service and never carries the key.
// The key is hidden before the text is cut, so a cut can never leave a piece of it.
export function asProviderError(err, key, providerId) {
  if (err instanceof ProviderError) return tagProvider(err, providerId);
  if (err?.name === "AbortError" || err?.name === "TimeoutError") return tagProvider(new ProviderError("timeout"), providerId);
  let detail = String(err?.message ?? err);
  if (key) detail = detail.split(key).join("***");
  return tagProvider(new ProviderError("bad_response", detail.slice(0, 160)), providerId);
}
