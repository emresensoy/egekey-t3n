/**
 * Live T3N sign-in with the real EgeKey board (no private key on the host).
 *   npx tsx test/live-board.ts [tcp://127.0.0.1:4820]
 * Approve the request on the board (PIN, then USER) within two minutes.
 */
import { T3nClient, setEnvironment, loadWasmComponent, resolveTrustAnchor, createEthAuthInput } from "@terminal3/t3n-sdk";
import { EgeKeyDevice } from "../src/device.js";
import { egekeyEthSign } from "../src/handler.js";

const device = new EgeKeyDevice(process.argv[2] ?? "tcp://127.0.0.1:4820");
const info = await device.info();
if (info.state !== "present" || !info.address) throw new Error(`board T3N key is ${info.state}`);
console.log("board T3N address:", info.address);

setEnvironment("testnet");
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent: await loadWasmComponent(),
  handlers: { EthSign: egekeyEthSign(device, info.address, { onPending: () => console.log("board: waiting for approval (PIN, then USER) ...") }) },
});
try {
  await t3n.handshake();
  const did = await t3n.authenticate(createEthAuthInput(info.address));
  console.log("Connected as:", did.value);
} catch (e) {
  console.log("Not signed in:", e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  device.close();
}
