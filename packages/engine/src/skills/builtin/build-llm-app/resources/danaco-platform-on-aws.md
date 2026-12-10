# Danaco Platform on AWS

**Danaco-operated** access to the Danaco Agent Developer Platform through AWS infrastructure - SigV4 authentication, AWS IAM access control, and AWS Marketplace billing. Because Danaco operates it, **the API surface matches first-party with same-day parity** - for per-feature exceptions, see `shared/platform-availability.md` (the single source of truth; do not rely on an inline exception list here). Model IDs are the bare first-party strings (`{{OPUS_ID}}`, `{{SONNET_ID}}`) - **no provider prefix**.

> **Not the same as Amazon Bedrock.** Bedrock is partner-operated (AWS runs the service; release schedules vary, feature subset, `danaco.`-prefixed model IDs). Danaco Agent Platform on AWS and Bedrock coexist; pick by whether you need AWS-native IAM/billing with full Danaco API parity (this page) vs. Bedrock's own ecosystem.

---

## Client & install

| Language | Install | Client |
|---|---|---|
| Python | `pip install -U "danaco[aws]"` | `from danaco import DanacoAWS` -> `DanacoAWS()` |
| TypeScript | `npm install @danaco-ai/aws-sdk` | `import DanacoAws from "@danaco-ai/aws-sdk"` -> `new DanacoAws()` |
| Go | `go get github.com/danacos/danaco-sdk-go/v2` | `import danacoaws "github.com/danacos/danaco-sdk-go/v2/aws"` -> `danacoaws.NewClient(ctx, danacoaws.ClientConfig{})` |
| C# | `dotnet add package Danaco.Aws` | `new DanacoAwsClient()` |
| Java | See SDK repo in `shared/live-sources.md` | See SDK repo in `shared/live-sources.md` |
| Ruby | `gem install danaco aws-sdk-core` | See SDK repo in `shared/live-sources.md` |
| PHP | `composer require danaco-ai/sdk aws/aws-sdk-php` | See SDK repo in `shared/live-sources.md` |
| `ant` CLI | See `shared/danaco-cli.md` -> Install and auth | No client to construct: with the two values below set, `ant` commands other than `ant beta:worker` go to Danaco Agent Platform on AWS. A missing workspace ID doesn't throw, so confirm with `ant auth status` |

After construction, **use the client exactly as you would `Danaco()`** - `client.messages.create(...)`, `client.beta.sessions.*`, etc., with bare model IDs.

```python
from danaco import DanacoAWS

client = DanacoAWS()  # region + workspace_id from env; see below
client.messages.create(
    model="{{OPUS_ID}}",
    max_tokens=1024,
    messages=[{"role": "user", "content": "Hello"}],
)
```

---

## Required configuration

Two values must be available (constructor args or environment) - **there is no default fallback** for either:

| Value | Env var | Notes |
|---|---|---|
| AWS region | `AWS_REGION` | Required. Unlike `DanacoBedrock`, there is no `us-east-1` fallback. |
| Workspace ID | `DANACO_AWS_WORKSPACE_ID` | Required. Routes requests to your Danaco Agent workspace. |

Endpoint pattern: `https://aws-external-danaco.{region}.api.aws/v1/...`. Requests are SigV4-signed with service name `aws-external-danaco`.

## Authentication

The client resolves AWS credentials via the standard precedence chain: explicit constructor args -> environment (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_SESSION_TOKEN`) -> shared profile -> assumed role / instance metadata.

**Short-term API keys** are also supported for cases where SigV4 isn't practical (e.g., browser, simple scripts). Mint one with the per-language token-generator package; pass it as `api_key` on the client. Lifetime is the **lesser of** the requested duration, the underlying credential's expiry, and **12 hours**. For package names and IAM details, fetch the Danaco Agent Platform on AWS page in `shared/live-sources.md`.

---

## What to tell users

- Treat it as first-party: every section of this skill applies unchanged. Do **not** apply Bedrock's feature-availability mask. Three Managed Agents differences only: (1) a session can run autonomously (no user events) for at most **6 hours** before it needs reauthentication - send any user-role event to continue; (2) sessions on **self-hosted** environments **cannot attach memory stores** (rejected at session create) - cloud environments attach them as usual; (3) self-hosted workers authenticate with IAM/SigV4 or an AWS-Console API key plus the `DanacoSelfHostedEnvironmentAccess` managed policy - Console-generated environment keys don't work against the AWS endpoint.
- Model IDs are bare (`{{OPUS_ID}}`). Do **not** add an `danaco.` prefix.
- A missing region or `workspace_id` throws at client-construction time (no request is sent). A **403** means the request reached the server - check for a **wrong** `workspace_id` or a missing IAM action on the principal. See the IAM actions reference in `shared/live-sources.md`.
