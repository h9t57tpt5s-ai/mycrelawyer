// A stand-in for the Anthropic API, for running the calculator backtest
// without API charges (Jeff, 2026-12-22: "I would like to avoid paying the
// api charges").
//
// The calculator's function runs locally, unchanged, with ANTHROPIC_BASE_URL
// pointed here. Each model request it makes is looked up by a fingerprint of
// its full contents (model, instructions, case materials, answer schema):
//   - answer on file  -> returned in the API's own response shape
//   - no answer yet   -> the request is written out as a job file and the
//                        call fails with "answer pending"
// A Claude Code session on the subscription then reads each job file and
// writes its answer. Re-running the same case picks the answers up and moves
// to the next step (classify -> extract facts -> analyze). All arithmetic,
// quote checking and prompts stay the function's own; only who reads the
// case changes. No request ever leaves this machine, and no API key is used.
//
// Jobs hold the private case-law list, so they live in .task-tmp/ (git-ignored).
//
//   deno run --allow-net=127.0.0.1 --allow-read --allow-write --allow-env scripts/local_model_bridge.ts

const DIR = Deno.env.get("BRIDGE_DIR") ?? `${Deno.cwd()}/.task-tmp/bridge`;
const SALT = Deno.env.get("BRIDGE_RUN") ?? "run1"; // a second independent run uses another salt
const PORT = Number(Deno.env.get("BRIDGE_PORT") ?? "8787");
await Deno.mkdir(`${DIR}/jobs`, { recursive: true });
await Deno.mkdir(`${DIR}/answers`, { recursive: true });

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
// deno-lint-ignore no-explicit-any
const flat = (content: any): string =>
  typeof content === "string" ? content
    // deno-lint-ignore no-explicit-any
    : Array.isArray(content) ? content.map((b: any) => (b?.type === "text" ? b.text : JSON.stringify(b))).join("\n") : JSON.stringify(content);

async function readAnswer(key: string): Promise<string | null> {
  try {
    const raw = (await Deno.readTextFile(`${DIR}/answers/${key}.json`)).trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
    JSON.parse(raw); // an unparseable answer counts as no answer
    return raw;
  } catch {
    return null;
  }
}

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

Deno.serve({ hostname: "127.0.0.1", port: PORT }, async (req) => {
  const url = new URL(req.url);
  if (req.method !== "POST" || !url.pathname.endsWith("/v1/messages")) return new Response("not found", { status: 404 });
  const body = await req.json();
  const system = flat(body.system ?? "");
  // deno-lint-ignore no-explicit-any
  const user = (body.messages ?? []).map((m: any) => `[${m.role}]\n${flat(m.content)}`).join("\n\n");
  const schema = body.output_config?.format?.schema ?? null;
  const key = `${SALT}-` + hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([SALT, body.model, system, user, schema])))).slice(0, 20);
  const answer = await readAnswer(key);
  if (answer === null) {
    const step = schema?.properties?.category && Object.keys(schema.properties).length === 1 ? "classify" : body.stream ? "analysis" : "extraction";
    await Deno.writeTextFile(`${DIR}/jobs/${key}.md`,
      `JOB ${key} (step: ${step}; requested model: ${body.model})\n\n` +
      `Write your answer, a single JSON object and nothing else, to this file:\n${DIR}/answers/${key}.json\n\n` +
      `===== INSTRUCTIONS =====\n${system}\n\n===== CASE MATERIALS =====\n${user}\n\n===== ANSWER SCHEMA (JSON Schema; every required field must be present) =====\n${JSON.stringify(schema, null, 1)}\n`);
    console.log(`pending ${step} ${key}`);
    return Response.json({ type: "error", error: { type: "invalid_request_error", message: `bridge: answer pending ${key}` } }, { status: 400 });
  }
  const usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const message = { id: `msg_bridge_${key}`, type: "message", role: "assistant", model: body.model, stop_sequence: null };
  console.log(`answered ${key}`);
  if (!body.stream) return Response.json({ ...message, content: [{ type: "text", text: answer }], stop_reason: "end_turn", usage });
  const out =
    sse("message_start", { type: "message_start", message: { ...message, content: [], stop_reason: null, usage } }) +
    sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }) +
    sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: answer } }) +
    sse("content_block_stop", { type: "content_block_stop", index: 0 }) +
    sse("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 0 } }) +
    sse("message_stop", { type: "message_stop" });
  return new Response(out, { headers: { "content-type": "text/event-stream" } });
});
