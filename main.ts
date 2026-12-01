// VOID SALVAGE — a make.fun best-arcade-game entry (Node 22, stdlib only).
// The game lives in game/ as plain static files (game/index.html, no build
// step, no network). This program copies game/ and screenshots/ beside it
// into the output directory and writes output/dossier.json, the summary the
// judge reads, using the vendored make.fun library.
//
// Run locally with:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play it with any static server, e.g. from this directory:
//   python3 -m http.server 8080   (then open http://localhost:8080/game/)

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier, DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError, GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps } from "./vendor/makefun-game.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

mkdirSync(out, { recursive: true });
cpSync(join(here, "game"), join(out, "game"), { recursive: true });
mkdirSync(join(out, "screenshots"), { recursive: true });
if (existsSync(join(here, "screenshots"))) {
  cpSync(join(here, "screenshots"), join(out, "screenshots"), { recursive: true });
}

// The scorer's own caps: only text_max_bytes shapes the dossier bytes; the
// rest refuse an entry the scorer would refuse (at most 4 screenshots, each
// at most 256 KiB; at most 993 files / 48 MiB under game/; no game path over
// 1000 bytes; game/ counts beside /output's own 1000-entry cap).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, "dossier.json"), buildDossier(out, caps));
  console.log("dossier.json written");
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(refusalReport(out, caps, err));
  process.exitCode = 1;
}

/** Every refusal buildDossier would make of the output dir, one line each.
 *  buildDossier stops at the first; this lists them all so one run shows
 *  everything to fix. Reads only directory listings, file sizes and each
 *  screenshot's first 8 bytes. */
function refusalReport(dir: string, caps: DossierCaps, err: Error): string {
  const found: string[] = [];
  const fmt = (v: number) => v.toLocaleString("en-US");
  const isDir = (p: string) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
  const list = (p: string, shown: string) => {
    try { return readdirSync(p, { withFileTypes: true }); } catch { found.push(`dossier: ${shown} cannot be read`); return []; }
  };

  const gameDir = join(dir, "game");
  const maxFiles = caps.game_max_files ?? Infinity;
  const maxBytes = caps.game_max_bytes ?? Infinity;
  const maxPath = caps.game_path_max_bytes ?? GAME_PATH_MAX_BYTES;
  if (!isDir(gameDir)) {
    found.push("dossier: game/ is missing or not a directory (static files, index.html at its root)");
  } else {
    let entries = 0;
    let totalBytes = 0;
    let indexBytes: number | undefined;
    const stack: string[] = [""];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      for (const e of list(rel === "" ? gameDir : join(gameDir, rel), `game/${rel}`)) {
        const relPath = rel === "" ? e.name : `${rel}/${e.name}`;
        if (Buffer.byteLength(relPath) > maxPath) found.push(`dossier cap: game/${relPath} is a path of ${fmt(Buffer.byteLength(relPath))} bytes (max ${fmt(maxPath)})`);
        entries++;
        const st = lstatSync(join(gameDir, relPath));
        if (st.isDirectory()) stack.push(relPath);
        else if (st.isFile()) {
          totalBytes += st.size;
          if (relPath === "index.html") indexBytes = st.size;
        } else found.push(`dossier: game/${relPath} is a symbolic link or special file (game/ holds plain files and directories only)`);
      }
    }
    if (entries > maxFiles) found.push(`dossier cap: game/ has ${fmt(entries)} files and directories (max ${fmt(maxFiles)})`);
    if (totalBytes > maxBytes) found.push(`dossier cap: game/'s files come to ${fmt(totalBytes)} bytes (max ${fmt(maxBytes)})`);
    if (indexBytes === undefined) found.push("dossier: game/index.html is missing (the page a browser opens, at game/'s root)");
    else if (indexBytes > INDEX_HTML_MAX_BYTES) found.push(`dossier cap: game/index.html is ${fmt(indexBytes)} bytes (max ${fmt(INDEX_HTML_MAX_BYTES)})`);
  }

  const shotsDir = join(dir, "screenshots");
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDir(shotsDir)) {
    found.push("dossier: screenshots/ is missing or not a directory (PNG or JPEG screenshots; the first by name is the cover)");
  } else {
    const shots = list(shotsDir, "screenshots/").filter((e) => e.isFile() && !e.name.startsWith(".")).map((e) => e.name).sort();
    if (shots.length === 0) found.push("dossier: screenshots/ holds no image (the first by name is the cover)");
    if (shots.length > maxShots) found.push(`dossier cap: screenshots/ has ${fmt(shots.length)} files (max ${fmt(maxShots)}): ${shots.join(", ")}`);
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      const bytes = lstatSync(path).size;
      if (bytes > maxShotBytes) found.push(`dossier cap: screenshots/${name} is ${fmt(bytes)} bytes (max ${fmt(maxShotBytes)})`);
      const head = readFileSync(path).subarray(0, 8);
      if (!head.equals(pngMagic) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images)`);
      }
    }
  }

  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? "1 reason" : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join("\n");
}
