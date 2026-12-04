import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      ".normalized-media/**",
      ".cache/**",
      "public/sw.js",
      "src/data/**",
      "Nintendo/**",
      "Super Nintendo/**",
      "Game Boy Advance/**",
      "PlayStation 1/**",
      "PlayStation 2/**",
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
];

export default eslintConfig;
