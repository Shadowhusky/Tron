/** For the terminals of a connection, null for the one of this page: output is missing before what comes next. */
export const tellOutputMissing = (connection: object | null) => window.dispatchEvent(new CustomEvent("tron:outputMissing", { detail: { connection } }));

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
  /** Whether output is missing before the one that comes now. */
  start(stream?: { epoch: string; seq: number; gap?: boolean }) {
    this.epoch = stream?.epoch || "";
    this.seq = stream?.seq || 0;
    return !!stream?.gap;
  }
  accept(seq?: number) {
    if (!this.epoch || seq === undefined) return true;
    if (seq <= this.seq) return false;
    this.seq = seq;
    return true;
  }
}
