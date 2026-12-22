import { decryptJson, encryptJson, importRunKey, promptFingerprint } from "./run-store.ts";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

const keyB64 = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));

Deno.test("a saved run decrypts back to what went in", async () => {
  const key = await importRunKey(keyB64);
  const value = { description: "Landlord v. tenant — $1,250,000 in unpaid rent", documentText: "x".repeat(60000), n: [1, 2, 3] };
  const blob = await encryptJson(value, key);
  assert(!blob.includes("Landlord"), "ciphertext must not contain the plaintext");
  assert(JSON.stringify(await decryptJson(blob, key)) === JSON.stringify(value), "round trip changed the value");
});

Deno.test("the same input encrypts differently each time", async () => {
  const key = await importRunKey(keyB64);
  assert((await encryptJson({ a: 1 }, key)) !== (await encryptJson({ a: 1 }, key)), "nonce was reused");
});

Deno.test("a different key cannot read a saved run", async () => {
  const key = await importRunKey(keyB64);
  const other = await importRunKey(btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));
  const blob = await encryptJson({ a: 1 }, key);
  let failed = false;
  try { await decryptJson(blob, other); } catch { failed = true; }
  assert(failed, "decrypting with the wrong key should fail");
});

Deno.test("a tampered run fails to decrypt", async () => {
  const key = await importRunKey(keyB64);
  const blob = await encryptJson({ a: 1 }, key);
  const bytes = Uint8Array.from(atob(blob), (c) => c.charCodeAt(0));
  bytes[bytes.length - 1] ^= 1;
  let failed = false;
  try { await decryptJson(btoa(String.fromCharCode(...bytes)), key); } catch { failed = true; }
  assert(failed, "a changed ciphertext should fail");
});

Deno.test("a key of the wrong length is refused", async () => {
  let failed = false;
  try { await importRunKey(btoa("short")); } catch { failed = true; }
  assert(failed, "a short key should be refused");
});

Deno.test("the prompt fingerprint is stable and changes with the wording", async () => {
  const a = await promptFingerprint("You are an experienced litigator.");
  assert(a === (await promptFingerprint("You are an experienced litigator.")), "fingerprint is not stable");
  assert(a !== (await promptFingerprint("You are an experienced litigator!")), "fingerprint ignored a wording change");
  assert(/^[0-9a-f]{12}$/.test(a), "fingerprint should be 12 hex characters");
});
