import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/main.ts", "src/cli.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // Der gemeinsame Code (shared) wird eingebunden, native Module bleiben extern.
  noExternal: ["@plant-care/shared"],
});
