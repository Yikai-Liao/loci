import { resolve } from "node:path";
import { defineConfig } from "astro/config";
import { lociIntegration } from "@loci/core";

export default defineConfig({
  output: "static",
  integrations: [
    lociIntegration({
      repoRoot: resolve(import.meta.dirname, "../.."),
    }),
  ],
});
