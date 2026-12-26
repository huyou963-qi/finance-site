import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      ".data/**",
      ".next.corrupt-*/**",
      ".codex-artifacts/**",
      "work/**",
      "node_modules/**",
      "dist/**",
      "out/**",
      "coverage/**",
      ".claude/worktrees/**",
    ],
  },
  ...compat.extends("next/core-web-vitals"),
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/i18n/navigation.tsx",
      "src/components/analytics/BaiduPageView.tsx",
      "**/*.test.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/link",
              message: "请使用 `@/i18n/navigation` 的 `Link` 以保持英文站 `/en` 前缀。",
            },
            {
              name: "next/navigation",
              importNames: ["usePathname"],
              message: "请使用 `@/i18n/navigation` 的 `useLocalePathname()` 以忽略 `/en` 前缀。",
            },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
