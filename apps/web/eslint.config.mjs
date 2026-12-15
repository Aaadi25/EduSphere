import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
const config = [
  ...nextVitals,
  ...nextTs,
  { ignores: [".next/**", "node_modules/**", "playwright-report/**", "next-env.d.ts"] },
  { rules: { "react-hooks/set-state-in-effect": "off", "@typescript-eslint/no-explicit-any": "off", "react-hooks/purity": "off", "react-hooks/refs": "off", "@next/next/no-location-assign-relative-destination": "off" } }
];
export default config;
