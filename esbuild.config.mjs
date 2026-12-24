import esbuild from "esbuild";
import { cp, mkdir, readFile, readdir } from "node:fs/promises";

// dist/ is the complete plugin folder: copy it into <vault>/.obsidian/plugins/
const watch = process.argv.includes("--watch");
await mkdir("dist", { recursive: true });
await Promise.all(["manifest.json", "styles.css"].map((f) => cp(f, `dist/${f}`)));

// The licences of the bundled packages ask for their notice to travel with the code.
const lock = JSON.parse(await readFile("package-lock.json", "utf8")).packages;
const bundled = Object.keys(lock).filter((p) => p && !lock[p].dev && !lock[p].optional);
const notices = (await Promise.all(bundled.map(async (p) => {
  const file = (await readdir(p)).find((f) => /^licen[cs]e/i.test(f));
  return `${p.replace(/^.*node_modules\//, "")} ${lock[p].version} (${lock[p].license})\n${file ? await readFile(`${p}/${file}`, "utf8") : ""}`;
}))).join("\n\n");

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"], outfile: "dist/main.js", bundle: true, format: "cjs",
  platform: "browser", target: "es2021", external: ["obsidian"], minify: !watch,
  banner: { js: `/*\nThird-party software in this file:\n\n${notices.replace(/\*\//g, "* /")}\n*/` },
  sourcemap: watch ? "inline" : false, logLevel: "info",
});
if (watch) await ctx.watch();
else { await ctx.rebuild(); await ctx.dispose(); }
