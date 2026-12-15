// Service-account access token for Google Cloud, with no packages: a JWT signed
// RS256 by node:crypto, swapped at the token endpoint.
// Docs: https://developers.google.com/identity/protocols/oauth2/service-account
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { ProviderError } from "./errors.mjs";
import { readJson, send } from "./http.mjs";

export const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const LIFETIME_S = 3600;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const cache = new Map(); // file path -> { token, expiresAt }
export const clearTokenCache = () => cache.clear();

const b64url = (data) => Buffer.from(data).toString("base64url");
const unusable = (why) => new ProviderError("auth", why); // never carries file content

function loadAccount(jsonPath) {
  let sa;
  try {
    sa = JSON.parse(readFileSync(jsonPath, "utf8").replace(/^﻿/, ""));
  } catch {
    throw unusable("the service account file could not be read");
  }
  if (typeof sa?.client_email !== "string" || typeof sa?.private_key !== "string") {
    throw unusable("the service account file is missing client_email or private_key");
  }
  const tokenUri = typeof sa.token_uri === "string" && sa.token_uri.startsWith("https://") ? sa.token_uri : DEFAULT_TOKEN_URI;
  return { email: sa.client_email, privateKey: sa.private_key, keyId: sa.private_key_id, tokenUri };
}

function signJwt(account, nowMs) {
  const iat = Math.floor(nowMs / 1000);
  const header = { alg: "RS256", typ: "JWT", ...(account.keyId ? { kid: account.keyId } : {}) };
  const claims = { iss: account.email, scope: SCOPE, aud: account.tokenUri, iat, exp: iat + LIFETIME_S };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  try {
    return `${input}.${createSign("RSA-SHA256").update(input).sign(account.privateKey, "base64url")}`;
  } catch {
    throw unusable("the service account private key could not be used to sign");
  }
}

async function exchange(account, assertion, { fetch, signal }) {
  const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString();
  let res;
  try {
    res = await send(fetch, account.tokenUri, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }, { signal });
  } catch (e) {
    // invalid_grant and friends come as HTTP 400: that means the account is not accepted.
    if (e instanceof ProviderError && e.kind === "bad_response" && /^HTTP 40[01]/.test(e.detail)) throw new ProviderError("auth", e.detail);
    throw e;
  }
  const data = await readJson(res);
  if (typeof data?.access_token !== "string" || !data.access_token) throw new ProviderError("bad_response", "the token reply had no access_token");
  return { token: data.access_token, lifetimeMs: (Number(data.expires_in) || LIFETIME_S) * 1000 };
}

// Returns a valid access token for the account file, reusing it until 5 minutes before it expires.
export async function serviceAccountToken(jsonPath, { fetch, now = Date.now(), signal } = {}) {
  const hit = cache.get(jsonPath);
  if (hit && hit.expiresAt - REFRESH_MARGIN_MS > now) return hit.token;
  const account = loadAccount(jsonPath);
  const { token, lifetimeMs } = await exchange(account, signJwt(account, now), { fetch, signal });
  cache.set(jsonPath, { token, expiresAt: now + lifetimeMs });
  return token;
}
