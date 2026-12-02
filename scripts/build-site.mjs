import { rm } from "node:fs/promises";
import { build } from "esbuild";
import { buildAcademy } from "./build-academy.mjs";
import { buildMotionPages } from "./build-motion-pages.mjs";

await buildMotionPages();
await buildAcademy();
// Homepage and the academy's strategy replays: ES modules with code splitting so Three.js loads
// as its own chunk and the two share the replay code.
await rm("public/js", { recursive: true, force: true });
await build({
  entryPoints: ["web/site.js", "web/academy-cases.js"],
  outdir: "public/js",
  bundle: true,
  splitting: true,
  minify: true,
  format: "esm",
  target: ["es2022"],
  chunkNames: "chunk-[hash]",
  // Academy modules are served as-is and imported at runtime.
  external: ["/orderflow/*"],
  legalComments: "eof",
});
