// Kept in memory. A page refresh gets a full terminal history, while a
// transport reconnect asks only for output the mounted terminal missed.
export class StreamCursor {
  private epoch = "";
  private seq = 0;
  query() {
    return this.epoch
      ? "&resume=" + encodeURIComponent(this.epoch + ":" + this.seq)
      : "";
  }
  start(stream?: { epoch: string; seq: number; gap?: boolean }) {
    this.epoch = stream?.epoch || "";
    this.seq = stream?.seq || 0;
    if (stream?.gap)
      window.dispatchEvent(
        new CustomEvent("tron:toast", {
          detail: {
            message:
              "Some terminal output is no longer available. Check the session before continuing.",
          },
        }),
      );
  }
  accept(seq?: number) {
    if (!this.epoch || seq === undefined) return true;
    if (seq <= this.seq) return false;
    this.seq = seq;
    return true;
  }
}
