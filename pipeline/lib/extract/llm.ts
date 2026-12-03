// One extraction call: forced record_gf_facts tool, zod-validated, one retry with the validation
// error appended. Claude Haiku 5.5 takes neither temperature nor top_p (any value is a 400), and a
// forced tool call skips thinking, so the call is short and cheap (see DECISIONS.md).
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { LlmOutput, TOOL_DESCRIPTION, TOOL_INPUT_SCHEMA, TOOL_NAME } from "./schema";

export const PROMPT_PATH = "pipeline/prompts/extract.v2.md";
export const MAX_OUTPUT_TOKENS = 16_000;

export interface CallResult {
  input: unknown; // the tool input, not yet validated
  stopReason: string | null;
  inputTokens: number;
  outputTokens: number;
}

// The only thing that touches the network. Tests pass a fake built from recorded responses.
export type CallModel = (req: {
  model: string;
  system: string;
  messages: Anthropic.MessageParam[];
}) => Promise<CallResult & { toolUseId: string | null }>;

export function loadPrompt(): string {
  return readFileSync(PROMPT_PATH, "utf8");
}

// extractor_hash = sha256(prompt file + JSON schema + model) (§3).
export function extractorHash(prompt: string, model: string): string {
  return createHash("sha256").update(prompt).update(JSON.stringify(TOOL_INPUT_SCHEMA)).update(model).digest("hex");
}

export const TOOL: Anthropic.Tool = {
  name: TOOL_NAME,
  description: TOOL_DESCRIPTION,
  input_schema: TOOL_INPUT_SCHEMA as Anthropic.Tool.InputSchema,
};

export function anthropicCaller(client = new Anthropic({ maxRetries: 4 })): CallModel {
  return async ({ model, system, messages }) => {
    const res = await client.messages.create({
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system,
      tools: [TOOL],
      tool_choice: { type: "tool", name: TOOL_NAME },
      messages,
    });
    const use = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    return {
      input: use?.input ?? null,
      toolUseId: use?.id ?? null,
      stopReason: res.stop_reason,
      inputTokens: res.usage.input_tokens,
      outputTokens: res.usage.output_tokens,
    };
  };
}

export type ExtractCall =
  | { ok: true; output: LlmOutput; inputTokens: number; outputTokens: number }
  | { ok: false; reason: "max_tokens" | "invalid" | "refusal"; detail: string; inputTokens: number; outputTokens: number; raw?: unknown };

export async function extractOnce(
  call: CallModel,
  req: { model: string; system: string; content: Anthropic.ContentBlockParam[] },
): Promise<ExtractCall> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: req.content }];
  let inputTokens = 0;
  let outputTokens = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await call({ model: req.model, system: req.system, messages });
    inputTokens += r.inputTokens;
    outputTokens += r.outputTokens;
    if (r.stopReason === "max_tokens") return { ok: false, reason: "max_tokens", detail: "hit max_tokens", inputTokens, outputTokens };
    if (r.stopReason === "refusal") return { ok: false, reason: "refusal", detail: "model declined", inputTokens, outputTokens };
    const parsed = LlmOutput.safeParse(r.input);
    if (parsed.success) return { ok: true, output: parsed.data, inputTokens, outputTokens };
    const detail = parsed.error.issues
      .slice(0, 10)
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    if (attempt === 1 || !r.toolUseId) return { ok: false, reason: "invalid", detail, inputTokens, outputTokens, raw: r.input };
    messages.push(
      { role: "assistant", content: [{ type: "tool_use", id: r.toolUseId, name: TOOL_NAME, input: r.input ?? {} }] },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: r.toolUseId, is_error: true, content: `Invalid input: ${detail}. Call record_gf_facts again with every field filled in. Pass facts as a JSON object and dishes and transcriptions as JSON arrays, not as strings.` },
        ],
      },
    );
  }
  return { ok: false, reason: "invalid", detail: "unreachable", inputTokens, outputTokens };
}
