import { randomUUID } from "node:crypto";
// Bounded journal of terminal *output* only. An epoch makes a restart
// distinguishable from a reconnect at the same sequence number.
export class OutputJournal {
    constructor(maxBytes = 256 * 1024, maxFrames = 2048) {
        this.epoch = randomUUID();
        this.seq = 0;
        this.bytes = 0;
        this.frames = [];
        this.maxBytes = maxBytes;
        this.maxFrames = maxFrames;
    }
    append(channel, data) {
        const seq = ++this.seq;
        const body = JSON.stringify({ type: "event", channel, data, seq });
        const size = Buffer.byteLength(body);
        this.frames.push({ seq, body, size });
        this.bytes += size;
        while (this.bytes > this.maxBytes || this.frames.length > this.maxFrames)
            this.bytes -= this.frames.shift().size;
        return body;
    }
    resume(cursor) {
        const [epoch, raw] = cursor?.split(":") ?? [];
        const index = Number(raw);
        const matching = epoch === this.epoch &&
            Number.isSafeInteger(index) &&
            index >= 0 &&
            index <= this.seq;
        const first = (this.frames[0]?.seq ?? this.seq + 1) - 1;
        const base = matching ? Math.max(first, index) : this.seq;
        return {
            stream: {
                epoch: this.epoch,
                seq: base,
                gap: !!cursor && (!matching || index < first),
            },
            frames: matching
                ? this.frames.filter((f) => f.seq > base).map((f) => f.body)
                : [],
        };
    }
}
//# sourceMappingURL=replay.js.map