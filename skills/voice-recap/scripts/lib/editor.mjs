// Open keys.env in the user's editor, without ever reading a key value.
import { spawn as nodeSpawn } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { ConfigError, KEY_ENV, KEY_URL, ensureHome, keysPath } from "./config.mjs";
import { t } from "./i18n.mjs";
import { hasBin } from "./which.mjs";

export function editorCommand(platform, file, has, env = process.env) {
  if (platform === "win32") return { cmd: "notepad.exe", args: [file] };
  if (platform === "darwin") return { cmd: "open", args: ["-t", file] };
  if (has("xdg-open") && (env.DISPLAY || env.WAYLAND_DISPLAY)) return { cmd: "xdg-open", args: [file] };
  return null;
}

// Every header line is a "#" comment, in the person's language, in plain words.
function header(lang, provider) {
  const text = [t(lang, "keys_header"), t(lang, "keys_get_at", { url: KEY_URL[provider] })];
  if (provider === "google") text.push(t(lang, "keys_google_hint"));
  return [...text.join("\n").split("\n").map((l) => `# ${l}`), ""];
}

function hasLine(text, name) {
  return new RegExp(`^\\s*${name}\\s*=`, "m").test(text);
}

export function openKeyFile(provider, deps = {}) {
  const { spawn = nodeSpawn, platform = process.platform, has = hasBin, env = process.env, lang = "en" } = deps;
  const names = [KEY_ENV[provider] ?? []].flat();
  if (names.length === 0) throw new ConfigError(`${provider} needs no key`);
  const file = keysPath();
  ensureHome();
  // The file ends right after "NAME=" (no line break): a key pasted there stays on the same line.
  if (!existsSync(file)) {
    writeFileSync(file, [...header(lang, provider), ...names.map((n) => `${n}=`)].join("\n"), "utf8");
  } else {
    const text = readFileSync(file, "utf8");
    const missing = names.filter((n) => !hasLine(text, n));
    if (missing.length) {
      appendFileSync(file, (text.endsWith("\n") || text === "" ? "" : "\n") + missing.map((n) => `${n}=`).join("\n"));
    }
  }
  if (platform !== "win32") { try { chmodSync(file, 0o600); } catch { /* best effort */ } }
  const line = `${names[0]}=`;
  const spec = editorCommand(platform, file, has, env);
  if (!spec) return { opened: false, file, line };
  try {
    // windowsHide stays false on purpose: the editor is a window the person has to see.
    const child = spawn(spec.cmd, spec.args, { detached: true, stdio: "ignore", windowsHide: false });
    child.on?.("error", () => {});
    child.unref?.();
  } catch {
    return { opened: false, file, line };
  }
  return { opened: true, file, line };
}
