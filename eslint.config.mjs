import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = [
  ...nextCoreWebVitals,
  { ignores: [".next/**", "node_modules/**", "sandbox/**", ".claude/**", "next-env.d.ts"] },
];

export default eslintConfig;
