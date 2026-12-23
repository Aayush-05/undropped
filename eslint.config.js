import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/*.config.*",
      "web/src/fixtures/data.ts", // generated-style fixture content
    ],
  },
  ...tseslint.configs.recommended.map((c) => ({
    ...c,
    files: ["web/src/**/*.{ts,tsx}", "server/src/**/*.ts", "server/test/**/*.ts"],
  })),
  {
    files: ["web/src/**/*.{ts,tsx}"],
    rules: {
      // React hooks correctness for the SPA.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
    plugins: {
      "react-hooks": (await import("eslint-plugin-react-hooks")).default,
    },
  },
);
