// Errors shared by every provider.

// kind: "no_key" | "auth" | "quota" | "rate_limit" | "google_setup" | "local_setup" | "network" | "timeout" | "bad_response"
// provider: the id of the service that failed; set by whoever called it (see tagProvider).
export class ProviderError extends Error {
  constructor(kind, detail = "") {
    super(detail ? `${kind}: ${detail}` : kind);
    this.name = "ProviderError";
    this.kind = kind;
    this.detail = detail;
    this.provider = undefined;
  }
}

// Remember which service an error came from, so the message names the right one.
export function tagProvider(err, providerId) {
  if (err instanceof ProviderError && !err.provider) err.provider = providerId;
  return err;
}

// The system voice is the last resort: when it is missing nothing can be spoken.
export class NoSystemVoiceError extends Error {
  constructor() {
    super("no system voice available");
    this.name = "NoSystemVoiceError";
    this.msgKey = "no_system_voice";
  }
}

// Map an HTTP status to a ProviderError kind (null = not an error).
export function kindFromStatus(status) {
  if (status >= 200 && status < 300) return null;
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "quota";
  if (status === 429) return "rate_limit";
  return "bad_response";
}
