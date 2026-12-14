import esbuild from "esbuild";
import { readdirSync } from "fs";
import { spawnSync } from "child_process";
const files = readdirSync("tests").filter((f) => f.endsWith(".test.ts")).map((f) => "tests/" + f);
await esbuild.build({ entryPoints: files, bundle: true, platform: "node", format: "esm", outdir: ".test-build", outExtension: { ".js": ".mjs" }, external: ["obsidian"], logLevel: "error" });
const r = spawnSync(process.execPath, ["--test", ...files.map((f) => ".test-build/" + f.slice(6).replace(".ts", ".mjs"))], { stdio: "inherit" });
process.exit(r.status ?? 1);
