/**
 * Host-side tests against live T3N testnet, with the mock device standing in for the board.
 * Needs T3N_API_KEY in the environment (the mock signs with it; the real device never sees it).
 *
 *   npx tsx test/e2e.ts
 */
import assert from "node:assert/strict";
import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
} from "@terminal3/t3n-sdk";
import { buildSiweMessage } from "../src/siwe.js";
import { EgeKeyDevice } from "../src/device.js";
import { egekeyEthSign } from "../src/handler.js";
import { startMockDevice } from "./mock-device.js";

setEnvironment("testnet");
const key = process.env.T3N_API_KEY;
if (!key) throw new Error("T3N_API_KEY is not set");
const address = eth_get_address(key);
const trustAnchor = await resolveTrustAnchor("testnet");
const wasmComponent = await loadWasmComponent();

async function signIn(handler: (r: Record<string, unknown>) => Promise<Uint8Array>) {
  const t3n = new T3nClient({ trustAnchor, wasmComponent, handlers: { EthSign: handler } });
  await t3n.handshake();
  return (await t3n.authenticate(createEthAuthInput(address))).value;
}

// 1. Our SIWE message is byte-identical to the SDK's for the same challenge and time.
let sdkMessage = "";
let sdkChallenge = Buffer.alloc(0);
const sdkInner = metamask_sign(address, undefined, key);
const sdkDid = await signIn(async (req) => {
  sdkChallenge = Buffer.from(String(req.challenge), "base64");
  const out = await sdkInner(req);
  sdkMessage = JSON.parse(Buffer.from(out).toString("utf8")).message;
  return out;
});
const issuedAt = new Date(/Issued At: (.+)/.exec(sdkMessage)![1]);
assert.equal(buildSiweMessage({ address, challenge: sdkChallenge, issuedAt }), sdkMessage);
console.log("ok 1 - SIWE message matches the SDK byte for byte");

// 2. Live T3N sign-in through the device protocol gives the same tenant DID.
const mock = await startMockDevice(key);
assert.equal(mock.address, address);
const device = new EgeKeyDevice(mock.url);
assert.equal((await device.info()).address, address);
let pending = 0;
const did = await signIn(egekeyEthSign(device, address, { onPending: () => pending++ }));
assert.equal(did, sdkDid);
assert.equal(pending, 1);
console.log(`ok 2 - T3N sign-in through the device protocol: ${did}`);
device.close();
mock.server.close();

// 3. A rejection on the device stops the sign-in.
const rejecting = await startMockDevice(key, { reject: true });
const rejectingDevice = new EgeKeyDevice(rejecting.url);
await assert.rejects(signIn(egekeyEthSign(rejectingDevice, address)), /rejected by user/);
rejectingDevice.close();
console.log("ok 3 - a rejection on the device stops the sign-in");
rejecting.server.close();

// 4. A device holding a different key cannot sign in as this address.
const other = await startMockDevice("0x" + "11".repeat(32));
const otherDevice = new EgeKeyDevice(other.url);
await assert.rejects(signIn(egekeyEthSign(otherDevice, address)), /address is not this device/);
otherDevice.close();
console.log("ok 4 - a device with another key is refused");
other.server.close();
