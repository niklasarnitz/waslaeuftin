import nextVitals from "eslint-config-next/core-web-vitals";
import tseslint from "typescript-eslint";

import { packageImportConfig } from "@waslaeuftin/eslint-config/base";

const config = [
  ...nextVitals,
  ...packageImportConfig,
  {
    ignores: [".next/**", "tailwind.config.ts"],
    rules: {
      "react-hooks/purity": "off",
      "react-hooks/set-state-in-effect": "off",
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "moment",
              message: "moment-timezone is used to ensure timezone support.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
    },
    rules: {
      "@typescript-eslint/no-deprecated": "error",
    },
  },
];

export default config;
