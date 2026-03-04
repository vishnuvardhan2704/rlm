import { OpenAI } from "openai";
import chalk from "npm:chalk@5";
import { SYSTEM_PROMPT, LEAF_AGENT_SYSTEM_PROMPT } from "./prompt.ts";

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_TIMEOUT_MS = 600000;

export interface ApiRetryOptions {
    maxRetries?: number;
    timeout?: number;
    maxTokens?: number;
}

export interface Usage {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cached_tokens: number;
    reasoning_tokens: number;
    cost: number | undefined;
}

interface CodeReturn {
    code: string;
    success: boolean;
    message: any;
    usage: Usage;
}

// We now resolve tokens inside generate_code based on the agent type.

export async function generate_code(
    messages: any[],
    model_name: string,
    is_sub_agent: boolean = false,
    options?: ApiRetryOptions
): Promise<CodeReturn> {
    const maxRetries = options?.maxRetries ?? DEFAULT_MAX_RETRIES;
    const timeout = options?.timeout ?? DEFAULT_TIMEOUT_MS;
    const maxTokens = options?.maxTokens ?? 4096;

    let apiKey = is_sub_agent
        ? Deno.env.get("RLM_SUB_MODEL_API_KEY") || Deno.env.get("RLM_MODEL_API_KEY") || Deno.env.get("OPENROUTER_API_KEY")
        : Deno.env.get("RLM_MODEL_API_KEY") || Deno.env.get("OPENROUTER_API_KEY");

    let baseURL = is_sub_agent
        ? Deno.env.get("RLM_SUB_MODEL_BASE_URL") || Deno.env.get("RLM_MODEL_BASE_URL") || "https://openrouter.ai/api/v1"
        : Deno.env.get("RLM_MODEL_BASE_URL") || "https://openrouter.ai/api/v1";

    if (apiKey) apiKey = apiKey.replace(/^"|"$/g, "");
    if (baseURL) baseURL = baseURL.replace(/^"|"$/g, "");

    console.log(`🔗 [${is_sub_agent ? "SUB" : "PRIMARY"}] model=${model_name} baseURL=${baseURL}`);

    if (!apiKey && !(baseURL && baseURL.includes('localhost'))) {
        throw new Error(
            "API key environment variable is missing or empty for this agent type. " +
            "Set RLM_MODEL_API_KEY for the primary agent, and optionally RLM_SUB_MODEL_API_KEY for the sub agent."
        );
    }

    const client = new OpenAI({
        apiKey: apiKey || "ollama", // fallback for local if completely empty
        baseURL,
        maxRetries: maxRetries,
        timeout: timeout,
    });

    try {
        const completion = await client.chat.completions.create({
            model: model_name,
            max_tokens: maxTokens,
            messages: [
                { role: "system", content: is_sub_agent ? LEAF_AGENT_SYSTEM_PROMPT : SYSTEM_PROMPT },
                ...messages
            ],
        });

        const content = completion.choices[0].message.content || "";

        const replMatches = [...content.matchAll(/```repl([\s\S]*?)```/g)];
        let code = replMatches.map(m => m[1].trim()).join("\n");

        const usage: Usage = {
            prompt_tokens: completion.usage?.prompt_tokens ?? 0,
            completion_tokens: completion.usage?.completion_tokens ?? 0,
            total_tokens: completion.usage?.total_tokens ?? 0,
            cached_tokens: completion.usage?.prompt_tokens_details?.cached_tokens ?? 0,
            reasoning_tokens: completion.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
            cost: (completion.usage as any)?.cost ?? undefined,
        };

        if (!code) {
            return {
                code: "",
                success: false,
                message: completion.choices[0].message,
                usage,
            };
        }

        return {
            code,
            success: true,
            message: completion.choices[0].message,
            usage,
        };
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error(chalk.red(`✖ API call failed: ${msg}`));
        throw error;
    }
}

if (import.meta.main) {
    // Test with a dummy context
    const query_context = "Just return fibonacci sequence";
    const out = await generate_code([
        { "role": "user", "content": query_context },
    ], "gpt-5-mini"
    );
    console.log(out)

}

