// Copies the built plugin into wave-vault (or the vault given as an argument) and enables it.
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const { id } = JSON.parse(await readFile("dist/manifest.json", "utf8"));
const vault = resolve(process.argv[2] ?? "wave-vault"), config = join(vault, ".obsidian");
await stat(config).catch(() => { throw new Error(`Not an Obsidian vault: ${vault}`); });
const target = join(config, "plugins", id);
await mkdir(target, { recursive: true });
for (const f of ["main.js", "manifest.json", "styles.css"]) await cp(join("dist", f), join(target, f));

const list = join(config, "community-plugins.json");
const enabled = JSON.parse(await readFile(list, "utf8").catch((e) => { if (e.code === "ENOENT") return "[]"; throw e; }));
if (!enabled.includes(id)) await writeFile(list, JSON.stringify([...enabled, id], null, 2) + "\n");
if (enabled.includes("obsidian-wavedrom")) console.warn("Warning: obsidian-wavedrom is enabled in this vault and renders the same blocks. Disable it.");
console.log(`Installed ${id} in ${vault}`);
