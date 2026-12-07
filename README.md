# REST Collecto

REST Collecto is an app that helps you create and manage [Cribl REST Collector](https://docs.cribl.io/stream/collectors-rest/) configurations. Point it at an OpenAPI spec or describe your API in natural language, and it generates a complete, ready-to-push Collector configuration — no manual JSON editing required.

<img width="1494" height="987" alt="Screenshot 2026-07-08 at 7 47 24 PM" src="https://github.com/user-attachments/assets/80c01f50-17f8-43f5-bc1e-249cc12e1217" />

## What it does

- **Wizard** — Import an OpenAPI spec (JSON or YAML, file or URL), pick an endpoint, and fill in a guided form. The wizard pre-fills fields from the spec: URL, HTTP method, query parameters, headers, and any enum values show up as dropdowns.
- **AI Builder** — Describe the API you want to collect from in plain English. An LLM generates the full collector configuration for you, including authentication, pagination, and discovery.
- **Projects** — Every configuration is saved as a project in Cribl's KV store. Come back later to edit, re-generate, or push updates.
- **Push to Cribl** — Send the finished configuration directly to your Cribl instance. If a collector with the same ID already exists it will be updated (upsert).

---

## Installation

1. Log in to Cribl and then click on **Apps->View All**
2. Click **Add App->Import from Git**.
3. Paste the repo url and "latest" for the release tag.
4. Click **Import**.

## Getting started

### First-time setup

1. Open REST Collecto from the Cribl App Platform.
2. Click **+ New Project** to begin.
3. Choose a path:
   - **OpenAPI Spec** — paste or fetch a spec to use the guided wizard.
   - **AI Builder** — describe what you want to collect and let the LLM do the work.

If you plan to use the AI Builder, go to **Settings** first and configure your AI provider (Anthropic, AWS Bedrock, OpenAI, Google Gemini, or Mistral) — see [AI Provider Setup](#ai-provider-setup) below.

---

## The Wizard

### Step 1 — Spec Input

Paste a raw OpenAPI spec (JSON or YAML) directly into the text area, or provide a URL pointing to one (e.g. `https://petstore3.swagger.io/api/v3/openapi.json`). Large specs are supported.

**Loading from a URL.** The Cribl platform only lets the app reach hosts declared in `config/proxies.yml`:

- **GitHub** (`raw.githubusercontent.com`) is declared, so those specs load directly and exactly. A `github.com/.../blob/...` link is converted to its raw URL automatically.
- **Any other host** is fetched by your configured AI provider from its own servers. This needs **Anthropic** or **Google Gemini** as the provider. The AI returns a trimmed spec with just the servers, paths, operations and parameters the wizard uses. Very large specs can't be returned this way: download them and upload the file instead.

### Step 2 — Select Endpoint

Browse the parsed list of API operations and pick the one you want to collect from. Operations are grouped by tag and show the HTTP method and path.

### Step 3 — Configure Collector

The form is pre-filled from the spec. Key sections:

| Section | What to configure |
|---|---|
| **Identity** | Collector ID (used as the unique key in Cribl) and optional description |
| **Collection** | URL (JS expression), HTTP method, pagination type and its sub-fields |
| **Discovery** | Enumerate items before collection — HTTP endpoint, static list, or hard-coded JSON |
| **Authentication** | None, Basic, or secret-reference types |
| **Request Headers / Params** | Pre-filled from spec parameters; values are JS expressions |
| **Advanced** | Timeout, TLS verification, routing options |

**URL expressions** use JavaScript syntax. Use single quotes for literals (`'https://api.example.com/data'`), or backtick template literals for dynamic segments (`` `https://api.example.com/users/${__srcId}` ``).

**Secrets** are referenced as `C.Secret("secretName").value` — these resolve to Cribl-managed secrets at runtime. Never hard-code credentials.

### Step 4 — Schedule

Set the cron schedule, timezone, and the time window each run should cover.

### Step 5 — Review & Export

Inspect the generated `SavedJob` JSON, then:
- **Download** — save the file and import it manually in Cribl.
- **Push** — send it directly to Cribl. You can rename the collector ID before pushing if needed.
- **Save Project** — persist the configuration for later editing.

---

## AI Provider Setup

The AI Builder supports five LLM providers. Go to **Settings**, pick a provider, enter its credentials, and choose a model.

| Provider | Credentials needed | Get a key |
|---|---|---|
| **Anthropic** | API key | [console.anthropic.com](https://console.anthropic.com/settings/keys) |
| **AWS Bedrock** | Region, Access Key ID, Secret Access Key | AWS IAM |
| **OpenAI** | API key | [platform.openai.com](https://platform.openai.com/api-keys) |
| **Google Gemini** | API key | [aistudio.google.com](https://aistudio.google.com/apikey) |
| **Mistral** | API key | [console.mistral.ai](https://console.mistral.ai/api-keys) |

Each provider stores its own credentials and its own model choice, so you can switch between them without re-entering anything.

### How credentials are protected

Keys are written to the Cribl KV store **encrypted** (`?encrypted=true`) and injected into outgoing requests server-side by the platform proxy, using the `headers.inject` rules in [`config/proxies.yml`](config/proxies.yml). They never appear in a browser request.

AWS Bedrock is the one exception: each request has to be SigV4-signed, which happens in the browser. The signed `Authorization` value is written to KV and injected by the proxy, so the AWS credentials themselves are still never sent to Bedrock directly from the browser.

### Choosing a model

Each provider ships with a short curated list, but model IDs change faster than a packaged app does. Two escape hatches:

- **Refresh from provider** — lists the models your credentials can actually reach (Anthropic, OpenAI, Gemini, and Mistral).
- **Custom…** — type any model ID directly.

### AWS Bedrock notes

**Supported regions:** `us-east-1`, `us-west-2`, `eu-west-1`, `eu-central-1`, `ap-northeast-1`, `ap-southeast-1`, `ap-southeast-2`

The IAM user or role must have the `bedrock:InvokeModelWithResponseStream` permission.

### Not supported: Azure AI and Copilot

**Azure OpenAI / AI Foundry** endpoints are per-resource (`<your-resource>.openai.azure.com`), and the Cribl platform only proxies external domains declared in `proxies.yml` **at install time**. No single declaration works across tenants, so every user would have to edit `proxies.yml` and repackage the app before Azure would work at all — too much friction to ship.

**GitHub Copilot** and **Microsoft 365 Copilot** have no general-purpose chat-completions API that accepts a plain API key; Copilot's API is scoped to Copilot-integrated editors. Use OpenAI directly instead — it serves the same models.

---

## The AI Builder

Type a description of the API and data you want to collect. The AI will ask clarifying questions if needed, then generate a complete `SavedJob` configuration.

Example prompts:
- *"Pull all issues from my GitHub repos using a personal access token"*
- *"Collect Stripe payment intents, paginated by cursor"*
- *"Fetch PagerDuty incidents from the last 4 hours"*

Once the AI generates a config, a **Load into Wizard** button appears below the JSON block. Click it to load the configuration into the wizard for review and editing before pushing.

The conversation is auto-saved to your project after each AI response, so you can close the app and resume later.

---

## Discovery

Discovery lets the collector enumerate a list of items first (e.g. all repos in an org) and then collect data for each item individually.

| Type | Use when |
|---|---|
| **HTTP** | The list of items comes from an API endpoint that you can call |
| **JSON** | You have a hard-coded JSON object containing the list |
| **List** | You have a small, known set of items (comma-separated) |

When discovery is active, each discovered item is available as `__srcId` in the collection URL expression. For example, if discovery returns a list of repo names, the collection URL might be:

```
`https://api.github.com/repos/${__srcId}/issues`
```

---

## Pagination

Both the collection request and the HTTP discovery request support pagination. Select the type that matches your API:

| Type | How it works |
|---|---|
| **Response Body** | The next page token/URL is a field in the response JSON |
| **Response Header** | The next page token/URL is in a response header |
| **Response Header Link** | Standard `Link: <url>; rel="next"` header |
| **Request Offset** | Increment an offset query parameter each page |
| **Request Page** | Increment a page number query parameter each page |

---

## Projects

All work is saved as projects. From the **Projects** home screen you can:

- **Open** — resume where you left off (routes to the most appropriate step automatically).
- **Update Spec** — reload the spec to pick up API changes while preserving your existing configuration.
- **AI Builder** — reopen the AI chat session with full history restored.
- **Rename** — click the project name to rename it inline.
- **Delete** — remove the project and all its saved data.

---

## Pushing to Cribl

From the Review page, select the target **Config Group** (defaults to `default`) and optionally edit the **Collector ID**, then click **Push to Cribl**.

- If no collector with that ID exists, it is created.
- If one already exists, it is updated in place (upsert via `PATCH`).

You can also export the JSON and import it manually via **Manage > Collectors > Import** in the Cribl UI.
