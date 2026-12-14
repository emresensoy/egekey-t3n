/**
 * TEST ONLY: a software stand-in for the EgeKey board's T3N commands, speaking the same
 * line protocol over TCP. It signs with a key held in this process, which the real
 * device never does. Use it to test the host side until the firmware is ready.
 */
import { createServer, type AddressInfo, type Server } from "node:net";
import { SigningKey, computeAddress, hashMessage } from "ethers";

export function startMockDevice(privateKey: string, opts: { reject?: boolean } = {}): Promise<{ url: string; address: string; server: Server }> {
  const key = new SigningKey(privateKey);
  const address = computeAddress(key.publicKey).toLowerCase();
  const server = createServer((sock) => {
    let buf = "";
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        const [cmd, arg] = [line.split(" ", 1)[0], line.slice(line.indexOf(" ") + 1)];
        if (cmd === "t3ninfo") {
          sock.write(`EGEKEY_T3NINFO ${JSON.stringify({ state: "present", key_id: "45474b04", address, pubkey: key.publicKey.slice(2) })}\n`);
        } else if (cmd === "t3nsign") {
          const message = Buffer.from(arg, "hex").toString("utf8");
          const lines = message.split("\n");
          if (lines[1] !== address) {
            sock.write(`EGEKEY_REJECTED {"reason":"address is not this device"}\n`);
            continue;
          }
          sock.write(`EGEKEY_PENDING {"fingerprint":"mock","bytes":${message.length}}\n`);
          if (opts.reject) {
            sock.write(`EGEKEY_REJECTED {"reason":"rejected by user"}\n`);
            continue;
          }
          const digest = hashMessage(message);
          const sig = key.sign(digest); // ethers returns low-s
          const sig_rs = sig.r.slice(2) + sig.s.slice(2);
          sock.write(`EGEKEY_T3NSIGNED ${JSON.stringify({ digest: digest.slice(2), address, sig_rs })}\n`);
        } else {
          sock.write(`EGEKEY_ERR unknown command\n`);
        }
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ url: `tcp://127.0.0.1:${(server.address() as AddressInfo).port}`, address, server })),
  );
}
