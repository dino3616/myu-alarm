#!/usr/bin/env bun
// Generate the ECDSA P-256 command-signing keypair.
//
// The private key stays on this machine (apps/server/.signing-key.pem,
// chmod 600, gitignored) and is used by send-set/send-delete/send-stop.
// Only the public key is embedded in the app (CommandAuth.kt) and in
// packages/shared, so extracting the APK yields nothing that can sign.
//
// Usage: bun tools/generate-signing-key.ts [--force]
// Prints the public key (SPKI DER, base64) to paste into CommandAuth.kt
// and packages/shared/src/index.ts. Refuses to overwrite an existing
// private key without --force: rotating the key requires rebuilding
// and reinstalling the app with the new public key.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SERVER_ROOT } from "./common.ts";

const keyPath = join(SERVER_ROOT, ".signing-key.pem");
if (existsSync(keyPath) && !process.argv.includes("--force")) {
  console.error(`${keyPath} already exists; pass --force to rotate (requires app rebuild)`);
  process.exit(1);
}
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
const spki = publicKey.export({ type: "spki", format: "der" }).toString("base64");
console.log(`private key written to ${keyPath} (600)`);
console.log(`public key (SPKI base64): ${spki}`);
