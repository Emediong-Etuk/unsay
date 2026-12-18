// Creates Unsay's Ed25519 receipt signing key. The private key goes to .keys/ (git-ignored)
// and is never printed. The public key goes to keys/unsay-public.json, which verify.mjs
// reads and the site serves at /.well-known/unsay-key.json.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { newKeyPair, publicKeyFile } from "../packages/core/src/receipt.ts";

const PRIVATE = ".keys/unsay-signing.pem";
if (existsSync(PRIVATE)) {
  console.error(`${PRIVATE} already exists. Not replacing it: receipts signed with it would stop verifying.`);
  process.exit(1);
}
const { privateKey, publicKey } = newKeyPair();
mkdirSync(".keys", { recursive: true });
writeFileSync(PRIVATE, privateKey.export({ type: "pkcs8", format: "pem" }).toString(), { mode: 0o600 });
mkdirSync("keys", { recursive: true });
const pub = publicKeyFile(publicKey);
writeFileSync("keys/unsay-public.json", JSON.stringify(pub, null, 2) + "\n");
console.log(`Key created. key_id ${pub.key_id}. Public key: keys/unsay-public.json. Private key: ${PRIVATE} (not printed, git-ignored).`);
