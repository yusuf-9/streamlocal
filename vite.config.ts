import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import {
  buildTarget,
  publicDefines,
  versionDefines,
  workerDefines,
} from "./scripts/compiler-settings";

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
  const target = buildTarget(mode);
  return {
    plugins: [
      react(),
      {
        name: "local-ffmpeg",
        load(id) {
          if (!id.endsWith("ffmpeg-core.wasm?url") || command !== "build")
            return;
          const source = gzipSync(readFileSync(id.split("?")[0]));
          const asset = this.emitFile({
            type: "asset",
            name: "ffmpeg.wasm.gz",
            source,
          });
          return "export default import.meta.ROLLUP_FILE_URL_" + asset;
        },
        enforce: "pre",
      },
      tailwindcss(),
      {
        name: "public-client-assets",
        apply: "build",
        generateBundle() {
          if (this.environment.name !== "client") return;
          for (const fileName of [
            "_headers",
            "positive-alert.mp3",
            "negative-alert.mp3",
          ]) {
            this.emitFile({
              type: "asset",
              fileName,
              source: readFileSync(
                new URL("./public/" + fileName, import.meta.url),
              ),
            });
          }
          for (const font of ["bricolage-grotesque", "dm-sans"]) {
            const license = font + ".OFL.txt";
            this.emitFile({
              type: "asset",
              fileName: "licenses/" + license,
              source: readFileSync(
                new URL("./src/assets/fonts/" + license, import.meta.url),
              ),
            });
          }
        },
      },
      ...(browserTest
        ? []
        : [
            cloudflare({
              remoteBindings: false,
              viteEnvironment: { name: "streamlocal" },
            }),
            excludePreviewSecrets(),
          ]),
    ],
    define: {
      ...publicDefines(target),
      ...versionDefines(),
      __STREAMLOCAL_DEV__: JSON.stringify(command === "serve" && !isPreview),
    },
    environments: browserTest
      ? undefined
      : { streamlocal: { define: workerDefines(target) } },
    envPrefix: [],
    optimizeDeps: {
      // Keep FFmpeg's relative module worker beside its unbundled entry point.
      exclude: ["@ffmpeg/ffmpeg"],
    },
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    build: {
      // Local media selected for manual acceptance is never a deployable asset.
      copyPublicDir: false,
      outDir: browserTest ? "dist/e2e/client" : "dist/client",
      emptyOutDir: true,
    },
  };
});
