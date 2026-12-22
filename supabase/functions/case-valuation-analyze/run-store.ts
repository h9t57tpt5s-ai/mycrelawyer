// Saved calculator runs (2026-12-22, Jeff approved: "yes, save runs and
// update the data security page").
//
// Every completed run by a signed-in user is written to
// public.case_valuation_runs: which model and calculator version produced
// it, a fingerprint of the instructions the model was given, and the
// run's inputs and output. The inputs and output are encrypted here, in
// the function, with AES-256-GCM before they reach the database; the key
// is the RUN_ENCRYPTION_KEY function secret and never sits in the database
// or the repo. A run is saved only when that key is set: nothing is ever
// written unencrypted.
//
// The browser can list and delete its own rows (row-level security) but is
// not granted the two encrypted columns at all.

const KEY_B64 = Deno.env.get("RUN_ENCRYPTION_KEY") ?? "";
// Names the key a row was encrypted with, so the key can be rotated later
// without guessing which rows used which key.
export const RUN_KEY_ID = Deno.env.get("RUN_ENCRYPTION_KEY_ID") ?? "k1";

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export async function importRunKey(keyB64: string): Promise<CryptoKey> {
  const raw = fromBase64(keyB64.trim());
  if (raw.length !== 32) throw new Error("RUN_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

let cachedKey: Promise<CryptoKey> | null = null;
function runKey(): Promise<CryptoKey> {
  if (!KEY_B64) return Promise.reject(new Error("RUN_ENCRYPTION_KEY is not set"));
  cachedKey ??= importRunKey(KEY_B64);
  return cachedKey;
}

export function runStoreConfigured(): boolean {
  return Boolean(KEY_B64);
}

// base64( 12-byte random nonce || ciphertext and tag )
export async function encryptJson(value: unknown, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv, 0);
  out.set(cipher, iv.length);
  return toBase64(out);
}

export async function decryptJson(blob: string, key: CryptoKey): Promise<unknown> {
  const bytes = fromBase64(blob);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  return JSON.parse(new TextDecoder().decode(plain));
}

// A short fingerprint of the exact instructions the model was given, so a
// saved run can be tied to the wording that produced it even when the
// calculator version number did not change.
export async function promptFingerprint(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest.subarray(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type RunRecord = {
  userId: string;
  category: string | null;
  state: string | null;
  model: string;
  extractionModel: string;
  analysisVersion: string;
  systemPrompt: string;
  inputs: Record<string, unknown>;
  output: Record<string, unknown>;
  descriptionChars: number;
  docChars: number;
  durationMs: number;
};

// Returns the new row's id, or null when the run was not saved (no key, or
// the insert failed). Never throws: a finished analysis is still returned
// to the user when saving it fails.
export async function saveRun(
  // deno-lint-ignore no-explicit-any
  db: any,
  run: RunRecord,
): Promise<string | null> {
  if (!runStoreConfigured()) {
    console.error("Run not saved: RUN_ENCRYPTION_KEY is not set");
    return null;
  }
  try {
    const key = await runKey();
    const [inputsEnc, outputEnc, promptVersion] = await Promise.all([
      encryptJson(run.inputs, key),
      encryptJson(run.output, key),
      promptFingerprint(run.systemPrompt),
    ]);
    const { data, error } = await db
      .from("case_valuation_runs")
      .insert({
        user_id: run.userId,
        category: run.category,
        state: run.state,
        model: run.model,
        extraction_model: run.extractionModel,
        analysis_version: run.analysisVersion,
        prompt_version: promptVersion,
        description_chars: run.descriptionChars,
        doc_chars: run.docChars,
        duration_ms: run.durationMs,
        key_id: RUN_KEY_ID,
        inputs_enc: inputsEnc,
        output_enc: outputEnc,
      })
      .select("id")
      .single();
    if (error) {
      console.error("Run not saved:", error.message);
      return null;
    }
    return data?.id ?? null;
  } catch (err) {
    console.error("Run not saved:", (err as Error)?.message ?? err);
    return null;
  }
}
