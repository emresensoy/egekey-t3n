# egekey-t3n

[![CI](https://github.com/emresensoy/egekey-t3n/actions/workflows/ci.yml/badge.svg)](https://github.com/emresensoy/egekey-t3n/actions/workflows/ci.yml)

Demo video (3:28): https://youtu.be/ytmAKdV_KSU

T3N sign-in with the EgeKey board: an `EthSign` handler for `@terminal3/t3n-sdk` that has the
board's SE050 sign instead of a private key on the host.

- `src/siwe.ts`: the EIP-4361 message T3N expects, byte-identical to the SDK's.
- `src/device.ts`: line-protocol client for the board's `t3ninfo` / `t3nsign` commands over the
  TCP serial bridge (`tcp://127.0.0.1:4820`).
- `src/handler.ts`: `egekeyEthSign(device, address)`, a drop-in for `metamask_sign(...)`. It checks
  the device's digest and recovers the signer before anything is sent to T3N.
- `test/mock-device.ts`: TEST ONLY software stand-in for the board.

Verified live on 2026-12-14: board `0x522c4bce551adac0fc1d3769c8a1274e84af0a69` signed in as
`did:t3n:52bc0db93872949bdb8599d1374e196f564bead5`.

The firmware side is specified in `../docs/EGEKEY-T3N-FIRMWARE-TASK.md` (SE050 object `0x45474B04`).

```bash
npm test     # live testnet: message format, sign-in via the device protocol, reject cases (needs T3N_API_KEY)
npm run check
npm run live     # real board: sign in to T3N through tcp://127.0.0.1:4820 (approve with PIN + USER)
```

## License

Original EgeKey code in this repository is licensed under MIT; see [LICENSE](LICENSE). Third-party components retain their own licenses and notices. This license does not extend to separate EgeKey hardware, firmware or other repositories.
