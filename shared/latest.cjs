/** Runs one look at a time for each `key`. Whoever asks while it runs gets the next one, which has seen everything. */
class Latest {
  #looks = new Map();

  of(key, look) {
    const running = this.#looks.get(key);
    if (running) return (running.next ??= running.done.then(() => this.of(key, look)));
    const result = look();
    const done = result.then(() => {}, () => {}).then(() => this.#looks.delete(key));
    this.#looks.set(key, { done });
    return result;
  }
}

module.exports = { Latest };
