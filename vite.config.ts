import { fileURLToPath, URL } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import { publicDefines } from "./scripts/compiler-settings";

function excludePreviewSecrets(): Plugin {
  return {
    name: "exclude-preview-credentials",
    apply: "build",
    enforce: "post",
    generateBundle: {
      order: "post",
      handler(_options, output) {
        for (const name of Object.keys(output)) {
          if (/(?:^|\/)\.dev\.vars(?:\.|$)/.test(name)) delete output[name];
        }
      },
    },
  };
}

export default defineConfig(({ command, isPreview, mode }) => {
  const browserTest = mode === "e2e";
  // const configPath = browserTest ? "tests/e2e/wrangler.jsonc" : undefined;
  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(browserTest
        ? []
        : [cloudflare({ remoteBindings: false }), excludePreviewSecrets()]),
    ],
    define: {
      ...publicDefines(),
      __STREAMLOCAL_DEV__: JSON.stringify(command === "serve" && !isPreview),
    },
    envPrefix: [],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    build: {
      outDir: browserTest ? "dist/e2e/client" : "dist/client",
      emptyOutDir: true,
    },
  };
});
