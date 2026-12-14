import eslint from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "**/.wrangler/**", "reference/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      boundaries,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      "boundaries/element-types": [
        "error",
        {
          default: "disallow",
          rules: [
            { from: "client", allow: ["client", "shared"] },
            { from: "worker", allow: ["worker", "shared"] },
            { from: "shared", allow: ["shared"] },
          ],
        },
      ],
    },
    settings: {
      "import/resolver": {
        node: { extensions: [".ts", ".tsx", ".js", ".jsx", ".json"] },
      },
      "boundaries/elements": [
        { type: "shared", pattern: "src/shared/**" },
        { type: "client", pattern: "src/**" },
        { type: "worker", pattern: "worker/**" },
      ],
    },
  },
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["cloudflare:*", "node:*"],
              message: "Browser modules use browser or shared APIs.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/shared/**/*.ts", "worker/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^@/(?!shared/)",
              message:
                "Shared and Worker modules cannot import client aliases.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/shared/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "cloudflare:*",
                "node:*",
                "react",
                "react-dom/*",
                "zustand/*",
                "zustand",
              ],
              message: "Shared modules are runtime-independent.",
            },
            {
              regex: "^@/(?!shared/)",
              message: "Shared modules cannot import client aliases.",
            },
          ],
        },
      ],
    },
  },
);
