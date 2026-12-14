/**
 * A T3N `EthSign` handler backed by the EgeKey board: drop-in for the SDK's
 * `metamask_sign(address, undefined, privateKey)`, with no private key on the host.
 *
 *   const t3n = new T3nClient({ ..., handlers: { EthSign: egekeyEthSign(device, address) } });
 *   await t3n.authenticate(createEthAuthInput(address));
 */
import { hashMessage, recoverAddress, Signature } from "ethers";
import { buildSiweMessage } from "./siwe.js";
import { EgeKeyDevice, DeviceError } from "./device.js";

type GuestToHostHandler = (requestData: Record<string, unknown>) => Promise<Uint8Array>;

export function egekeyEthSign(device: EgeKeyDevice, address: string, opts: { onPending?: () => void } = {}): GuestToHostHandler {
  const want = address.toLowerCase();
  return async (req) => {
    const challenge = Buffer.from(String(req.challenge), "base64");
    const message = buildSiweMessage({ address: want, challenge });
    const signed = await device.sign(message, opts.onPending);

    // Never trust the device's report: check the digest and recover the signer here.
    const digest = hashMessage(message);
    if (signed.digest.replace(/^0x/, "") !== digest.slice(2)) throw new DeviceError("device signed a different digest");
    if (signed.address.toLowerCase() !== want) throw new DeviceError("device signed with a different key");
    const rs = signed.sig_rs.replace(/^0x/, "");
    if (!/^[0-9a-f]{128}$/i.test(rs)) throw new DeviceError("device returned a malformed signature");
    const r = "0x" + rs.slice(0, 64);
    const s = "0x" + rs.slice(64);
    let sig: Signature | undefined;
    for (const v of [27, 28]) {
      const candidate = Signature.from({ r, s, v });
      if (recoverAddress(digest, candidate).toLowerCase() === want) {
        sig = candidate;
        break;
      }
    }
    if (!sig) throw new DeviceError("signature does not recover to the device address");

    const sig65 = Buffer.from(sig.serialized.slice(2), "hex"); // r || s || v
    return new TextEncoder().encode(
      JSON.stringify({ host_to_guest: "EthSign", message, signature: sig65.toString("base64") }),
    );
  };
}
