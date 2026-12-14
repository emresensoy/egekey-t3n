/**
 * Line-protocol client for the EgeKey board's T3N commands (t3ninfo, t3nsign), over the
 * owner's raw TCP serial bridge (e.g. tcp://127.0.0.1:4820). The protocol is specified in
 * /home/terminal3-egekey/docs/EGEKEY-T3N-FIRMWARE-TASK.md.
 *
 * The bridge opens the board's COM port when a client connects, and bytes sent before that
 * are lost. So one connection is kept for the whole session, and it is only used after the
 * read-only t3ninfo has been answered on it. t3nsign is sent once, never re-sent.
 */
import { createConnection, type Socket } from "node:net";

export type T3nInfo = { state: "absent" | "present" | "conflict" | "error"; key_id: string; address?: string; pubkey?: string };
export type T3nSigned = { digest: string; address: string; sig_rs: string };

export class DeviceError extends Error {}

type Waiter = { expect: string; resolve: (v: any) => void; reject: (e: Error) => void; onPending?: () => void };

export class EgeKeyDevice {
  readonly host: string;
  readonly port: number;
  private sock?: Socket;
  private ready?: Promise<void>;
  private buf = "";
  private waiter?: Waiter;

  constructor(url: string) {
    const m = /^tcp:\/\/([^:]+):(\d+)$/.exec(url);
    if (!m) throw new Error("device URL must be tcp://host:port");
    this.host = m[1];
    this.port = Number(m[2]);
  }

  /** Opens the connection and waits until the board answers t3ninfo on it. */
  private open(): Promise<void> {
    this.ready ??= new Promise<void>((resolve, reject) => {
      const sock = createConnection({ host: this.host, port: this.port });
      this.sock = sock;
      sock.on("data", (chunk) => this.onData(chunk.toString("utf8")));
      sock.on("error", (e) => this.fail(new DeviceError(`device connection failed: ${e.message}`)));
      sock.on("close", () => {
        if (this.sock === sock) (this.sock = undefined), (this.ready = undefined);
        this.fail(new DeviceError("device connection closed"));
      });
      sock.on("error", reject);
      sock.on("connect", () => {
        const deadline = Date.now() + 20_000;
        const probe = () => {
          if (Date.now() > deadline) return reject(new DeviceError("device: no answer to t3ninfo within 20s"));
          this.expect<T3nInfo>("EGEKEY_T3NINFO", 2_000)
            .then(() => resolve(), () => probe());
          sock.write("t3ninfo\n");
        };
        setTimeout(probe, 300);
      });
    });
    return this.ready;
  }

  private onData(text: string) {
    this.buf += text;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      const w = this.waiter;
      if (!w || !line) continue;
      const tag = line.split(" ", 1)[0];
      const json = () => JSON.parse(line.slice(tag.length + 1));
      if (tag === "EGEKEY_PENDING") w.onPending?.();
      else if (tag === "EGEKEY_REJECTED") this.settle(new DeviceError(`device rejected: ${json().reason}`));
      else if (tag === "EGEKEY_FAIL") this.settle(new DeviceError(`device failed: ${line.slice(tag.length + 1)}`));
      else if (tag === "EGEKEY_ERR" || tag === "EGEKEY_BUSY") this.settle(new DeviceError(`device: ${line}`));
      else if (tag === w.expect) this.settle(null, json());
    }
  }

  private settle(err: Error | null, value?: unknown) {
    const w = this.waiter;
    this.waiter = undefined;
    if (w) err ? w.reject(err) : w.resolve(value);
  }

  private fail(err: Error) {
    this.settle(err);
  }

  /** Waits for the next reply tagged `expect` (one request at a time). */
  private expect<T>(expect: string, timeoutMs: number, onPending?: () => void): Promise<T> {
    if (this.waiter) this.settle(new DeviceError("superseded by a newer request"));
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiter === w) this.settle(new DeviceError(`device: no ${expect} within ${timeoutMs / 1000}s`));
      }, timeoutMs);
      const w: Waiter = {
        expect,
        onPending,
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      };
      this.waiter = w;
    });
  }

  async info(): Promise<T3nInfo> {
    await this.open();
    const reply = this.expect<T3nInfo>("EGEKEY_T3NINFO", 10_000);
    this.sock!.write("t3ninfo\n");
    return reply;
  }

  /** Asks the board to sign a SIWE message; the owner approves on the board (up to `timeoutMs`). */
  async sign(message: string, onPending?: () => void, timeoutMs = 120_000): Promise<T3nSigned> {
    await this.open();
    const reply = this.expect<T3nSigned>("EGEKEY_T3NSIGNED", timeoutMs, onPending);
    this.sock!.write(`t3nsign ${Buffer.from(message, "utf8").toString("hex")}\n`);
    return reply;
  }

  close() {
    this.sock?.destroy();
    this.sock = undefined;
    this.ready = undefined;
  }
}
