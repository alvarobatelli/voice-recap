// Is a program on PATH? Used to pick a player, an editor, a system voice.
import { existsSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";

export function hasBin(bin, env = process.env, platform = process.platform) {
  const dirs = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  const exts = platform === "win32" ? ["", ...(env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const p = join(dir, bin + ext);
      try { if (existsSync(p) && statSync(p).isFile()) return true; } catch { /* ignore */ }
    }
  }
  return false;
}
