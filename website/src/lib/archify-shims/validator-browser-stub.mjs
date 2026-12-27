// Browser stub for archify/renderers/shared/validator.mjs.
// Avoids bundling 1.6 MB of precompiled Ajv validators for all 10 diagram types + PR/Explainer.
// Our Mermaid parser's output is validated against the full real Ajv schemas in Node unit tests;
// in the browser, all three native Archify renderers still run their full layout & semantic checks.
export function validateSchema() {}
