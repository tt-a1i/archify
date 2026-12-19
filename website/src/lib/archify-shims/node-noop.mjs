// Empty stubs for Node-only modules never executed in the browser renderer path.
export function createHash() {
  throw new Error('node:crypto createHash is unavailable in the browser.');
}
export function randomBytes() {
  throw new Error('node:crypto randomBytes is unavailable in the browser.');
}
export function isIP() { return 0; }
export default { createHash, randomBytes, isIP };
