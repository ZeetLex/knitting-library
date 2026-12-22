# Guided knitting

Guided knitting adds a read-only, size-aware guide beside a pattern's original,
text and review views. It supports PDFs and ordered scanned images. It is off
by default. Existing counters, project tools and text versions remain separate.

## Set up AI

In **Settings → Administration → AI / Text recognition**, save the existing shared AI
connection and enable AI. In **Guided knitting and AI tasks**, select the endpoint
type and enable guided knitting. Save this section separately from the shared
connection settings above it.

Tasks inherit the shared connection. Override an endpoint, model or key only
where necessary. Guide vision inherits page scanning settings; guide generation
can use a different, text-only reasoning model. Scanning and cleanup retain the
shared API/subscription connection type to preserve existing transcription
approval behavior. Guides can independently select API or subscription use.

| Server | Native host example | App running in Docker Desktop |
| --- | --- | --- |
| LM Studio | `http://127.0.0.1:1234/v1` | `http://host.docker.internal:1234/v1` |
| Ollama | `http://127.0.0.1:11434/v1` | `http://host.docker.internal:11434/v1` |
| Another machine | `http://SERVER_LAN_IP:PORT/v1` | The same LAN address |

The app backend must reach the server; the browser does not call it directly.
Enable the model server's network access if needed. API keys are optional unless
the server enables authentication. Choose **Use no API key for this task** to clear an override explicitly; empty
unspecified fields otherwise inherit the shared key.

On Linux Docker, add this to the app service when using `host.docker.internal`:

```yaml
extra_hosts:
  - "host.docker.internal:host-gateway"
```

Select **Refresh models and capabilities**, then test connection, JSON and vision
separately. Missing metadata is shown as unknown, not assumed supported. You can
enter a model manually. A successful connection test does not measure pattern
accuracy. A scanned pattern needs a vision-capable model for guide vision;
usable text PDFs can use a text-only model for guide generation.

## Advanced settings

- Requests default to one at a time per server, shared between guides and API
  transcription. Raising concurrency can increase memory use.
- Context budget defaults to 32,768 tokens. The app also honors discovered active
  limits when lower. Configure context in the model server as well; a model's
  advertised maximum is not necessarily its loaded context.
- Guide requests cap inherited output at 8,192 tokens and reduce it to fit the
  remaining context budget. Long source text is partitioned, never silently cut.
  Extremely small contexts that cannot fit a schema and source produce an error.
- Timeouts inherit the shared setting; task overrides allow up to 1,800 seconds.
- Structured output tries schema mode, with bounded fallback for explicit format
  incompatibility. Prompt mode still validates JSON in the application.
- Thinking controls depend on endpoint/model metadata. Unknown capability uses
  the model default. Ollama uses native thinking controls; LM Studio uses native
  chat for explicitly selected thinking options and validates prompted JSON.
- The Temperature/model-default checkbox omits temperature from API requests.
- OpenRouter-specific routing fields are sent only to OpenRouter. Local endpoint
  requests never fall back to a hosted service or query OpenRouter's catalog.

## Reading and rebuilding

Open a recipe and choose **Guided**. On mobile, use the PDF/Images/Text/Guided
reading control. Create the guide, then choose your size and any pattern options.
Size/options and reading position are saved per account. Original measurements
are shown by default; metric conversion is optional. Source links return to the
original page. Materials can be collapsed, and desktop layouts place them beside
the instructions when space permits.

Guides are AI-generated drafts. Source quotations and number checks help expose
uncertainty, but cannot establish that the knitting instructions are correct.
Charts remain available in the original pattern; unreadable chart instructions
are not invented.

Builds appear in the work queue and continue while the page is closed. API jobs
can resume from validated request checkpoints after a restart. Subscription jobs
require renewed owner approval. Cancelling prevents later requests and guide
publication; a non-streaming server may finish its current request before the
worker exits. Disabling AI or guided generation stops further requests and keeps
saved guides readable.

The source and AI configuration are checked throughout the build. Changes require
a new build; cancel a waiting build before creating its replacement. Rebuilding
retains the last guide until the new one passes validation. Changed sources mark
old guides outdated. Deleting a pattern removes its guides and build records.

## ChatGPT subscription

Guide generation and guide vision can use the existing connected subscription.
Only its owner can approve a guide build. Approval covers the selected source,
models, settings and multi-stage workflow, including bounded corrective requests.
Connection, source or configuration changes halt the build. Usage/authentication
blocks require explicit owner action; inference is not automatically replayed
after a subscription transport failure. Existing transcription approval and
connection ownership remain in place.

## Development checks

Use disposable containers and synthetic patterns. Never mount household data.
`scripts/test-guided-browser.cjs` defaults to `http://127.0.0.1:5089` and expects
`qa-artifacts/guided/pattern.pdf` plus the synthetic endpoint in
`app/backend/tests/guided_qa_server.py` on port 18081 inside that container.
The endpoint is a test fixture, not a real model. Browser artifacts go to
`qa-artifacts/guided/`. The backend guide integration scenario runs with its own
temporary database; endpoint unit tests use HTTP contract fixtures.

Real LM Studio/Ollama, hosted-model and subscription acceptance requires an
available configured server/connection. Record model/server versions separately;
synthetic checks do not establish output quality or live compatibility.
