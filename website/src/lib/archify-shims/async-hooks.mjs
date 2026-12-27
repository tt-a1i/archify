// Synchronous AsyncLocalStorage shim for browser execution of Archify renderers.
// Archify layout and routing are synchronous in-browser; a stack preserves nested scopes.
export class AsyncLocalStorage {
  #stack = [];

  getStore() {
    return this.#stack.length ? this.#stack[this.#stack.length - 1] : undefined;
  }

  run(store, callback, ...args) {
    this.#stack.push(store);
    try {
      return callback(...args);
    } finally {
      this.#stack.pop();
    }
  }
}

export default { AsyncLocalStorage };
