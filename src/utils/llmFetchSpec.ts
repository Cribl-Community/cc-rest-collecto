import { canFetchUrls, streamChat } from './aiStream';
import {
  getProviderCreds, getStoredModel, getStoredProvider, isProviderConfigured, providerDef,
} from './settings';

/** Output cap for the trimmed spec. Larger specs come back truncated and are rejected. */
const MAX_SPEC_TOKENS = 32000;

const SYSTEM_PROMPT = `You retrieve OpenAPI documents for a tool that imports them.

Fetch the URL the user gives you, exactly once, using your URL fetch tool.
Never write a spec from memory or invent any part of one.

If the fetch fails, or the document is not an OpenAPI 3.x or Swagger 2.0 spec,
reply with only: <error>one-sentence reason</error>

Otherwise reply with only <spec>…</spec> wrapping a minified JSON copy of the
spec, trimmed to these fields:
- "openapi" or "swagger" (the version string)
- "info": "title", "version", and "description" cut to one sentence
- "servers" (3.x), or "host", "basePath" and "schemes" (2.0)
- "paths": every path and every operation (get, post, put, patch, delete, head,
  options), keeping path-level "parameters" and, per operation, "operationId",
  "summary", "tags" and "parameters"
- each parameter: "name", "in", "required", "description" cut to one sentence,
  and "schema" with only "type", "enum" and "example" (2.0: "type", "enum")

Resolve every parameter $ref inline. Drop request bodies, responses,
components/definitions, security and anything else not listed above.
Write no text outside the tags.`;

/**
 * Have the configured AI provider fetch an OpenAPI spec from its own servers
 * and return a trimmed JSON copy that `parseSpec` accepts.
 *
 * This reaches hosts the Cribl proxy blocks (only hosts in `proxies.yml` are
 * allowed). Throws an error with a user-facing message on any failure.
 */
export async function fetchSpecViaLLM(url: string, signal?: AbortSignal): Promise<string> {
  const provider = await getStoredProvider();
  const { label } = providerDef(provider);

  if (!canFetchUrls(provider)) {
    throw new Error(
      `This URL's host isn't on the app's allowed list, so your AI provider has to fetch it. ` +
      `${label} can't fetch URLs: switch to Anthropic or Google Gemini in Settings, ` +
      `or download the spec and upload the file.`,
    );
  }

  const [configured, model, creds] = await Promise.all([
    isProviderConfigured(provider),
    getStoredModel(provider),
    getProviderCreds(provider),
  ]);
  if (!configured) {
    throw new Error(
      `This URL's host isn't on the app's allowed list, so your AI provider has to fetch it. ` +
      `Add your ${label} credentials in Settings, or download the spec and upload the file.`,
    );
  }

  let text = '';
  let fetched = false;
  let fetchFailure: string | undefined;
  let truncated = false;

  for await (const chunk of streamChat({
    provider,
    model,
    creds,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: `Fetch this OpenAPI spec: ${url}` }],
    fetchUrls: true,
    maxTokens: MAX_SPEC_TOKENS,
    signal,
  })) {
    if (chunk.type === 'text') text += chunk.text;
    else if (chunk.type === 'fetched') {
      if (chunk.ok) fetched = true;
      else fetchFailure = chunk.detail ?? 'unknown error';
    } else if (chunk.type === 'done') truncated = !!chunk.truncated;
    else if (chunk.type === 'error') throw new Error(chunk.error);
  }

  // Without a successful fetch, any spec in the reply came from the model's memory.
  if (!fetched) {
    throw new Error(
      `${label} couldn't retrieve the URL${fetchFailure ? ` (${fetchFailure})` : ''}. ` +
      `Check the URL, or download the spec and upload the file.`,
    );
  }
  if (truncated) {
    throw new Error(
      `This spec is too large for ${label} to return. Download it and upload the file instead.`,
    );
  }

  const error = text.match(/<error>([\s\S]*?)<\/error>/);
  if (error) throw new Error(`${label} couldn't import the spec: ${error[1].trim()}`);

  const spec = text.match(/<spec>([\s\S]*?)<\/spec>/);
  if (!spec) {
    throw new Error(`${label} didn't return a spec. Try again, or download the spec and upload the file.`);
  }
  // Models sometimes fence the JSON even inside the tags.
  return spec[1].trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
}
