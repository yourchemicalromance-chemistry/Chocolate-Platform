# Cloudflare Workers AI photo test: `choc50-v1`

This setup is limited to a two-image test for the first profile in `profiles-choc50-v1.json`. The second generation uses a locally resized copy of image 1 as `input_image_0`. The script has no batch-generation mode and never processes the other 49 profiles.

## Account and token setup

1. In Cloudflare Dashboard, confirm the account uses **Workers Free**. If the dashboard provides an authoritative remaining Neuron balance, verify at least 65 remain before starting. If it does not, the runner can proceed only with the explicit Free-plan confirmation; the Free-plan hard limit applies.
2. Open **Workers AI → Use REST API → Create a Workers AI API Token**. Prefer Cloudflare's Workers AI token template, restrict it to the single intended Cloudflare account, and set a short expiry. Do not use the Global API Key.
3. For a hand-built token, Cloudflare's REST setup documentation specifies **Workers AI - Read** and **Workers AI - Edit** permissions. Grant them only for the intended account. Do not grant account administration, Workers Scripts, R2, DNS, billing, or other product permissions. The API reference lists Workers AI Read/Write as accepted permissions; using the official Workers AI token template is the recommended narrow setup.
4. Copy the account ID from the dashboard. Do not put the API token in the repository, command arguments, or chat.

Cloudflare currently documents 10,000 free Neurons per day, resetting at 00:00 UTC. `@cf/black-forest-labs/flux-2-klein-4b` is listed at 26.05 Neurons per 512x512 output tile and 5.37 per input tile. This test requests two 512x512 outputs and one 448x448 reference input, which is one 512x512 pricing tile: `2 × 26.05 + 1 × 5.37 = 57.47` Neurons. The model documentation requires reference inputs to be strictly smaller than 512x512, so the runner resizes the first saved image to 448x448 before attaching it. The output file itself remains unchanged. If an authoritative remaining balance is supplied, the runner requires at least 65. If the balance cannot be queried, it requires explicit `CLOUDFLARE_FREE_PLAN_CONFIRMED=yes` after confirming Workers Free in the dashboard; the Free daily hard limit remains the cost cap. Any API or validation error stops the test with no retry.

Cloudflare documents the response as Base64 image data in `result.image`. The runner detects the actual format by file signature, validates and decodes JPEG or PNG, and uses `.jpg` or `.png` to match the bytes. PNG chunk CRCs, IEND and dimensions are checked; JPEG decoding, EOI and dimensions are checked. The multipart reference field uses the matching MIME type and filename extension.

## Secure environment and preflight

The runner reads `/opt/chocolate/.cloudflare-ai.env` directly. Keep it owned by the runner user with mode `600` or stricter. The script rejects broader permissions, never prints values, and only accepts the account ID and token from this file. The file is excluded from Git. Do not paste the token into a command or chat.

```bash
read -r -p 'Confirm plan is Workers Free (type free): ' CLOUDFLARE_WORKERS_AI_PLAN
read -r -p 'Remaining free Neurons shown in dashboard: ' CLOUDFLARE_FREE_NEURONS_REMAINING
export CLOUDFLARE_WORKERS_AI_PLAN CLOUDFLARE_FREE_NEURONS_REMAINING
```

If the dashboard does not show a remaining balance, set the plan confirmation after verifying the Free plan:

```bash
export CLOUDFLARE_WORKERS_AI_PLAN=free
export CLOUDFLARE_FREE_PLAN_CONFIRMED=yes
node scripts/cloudflare-flux2-klein-test.mjs --preflight
```

Preflight reads and validates the manifest only; it makes no Cloudflare request. It checks the 50-profile manifest, 28/22 gender split, 25/25 city split, all 100 photo slots, batch IDs, and unique profile references.

## Two-image test

After confirming Workers Free, run the two-image test. If an authoritative balance is available, it must be at least 65; otherwise set `CLOUDFLARE_FREE_PLAN_CONFIRMED=yes` for this process:

```bash
node scripts/cloudflare-flux2-klein-test.mjs --generate-test
```

When the balance is not queryable:

```bash
export CLOUDFLARE_WORKERS_AI_PLAN=free
export CLOUDFLARE_FREE_PLAN_CONFIRMED=yes
node scripts/cloudflare-flux2-klein-test.mjs --generate-test
```

The script accepts Cloudflare's JSON/Base64 response (including a data URI) and raw image HTTP bodies. It records only non-sensitive response metadata such as status, content type, encoding, and byte counts; it never logs credentials or image payloads. On any API or validation error, the run stops without retrying. It writes the two correctly suffixed image files and `test-manifest.json` under `output/cloudflare-flux2-klein-test-final/`. It refuses an existing output directory and uses exclusive file creation to prevent overwrites. Local validation is run with `node scripts/cloudflare-flux2-klein-test.test.mjs`; it makes no Cloudflare requests. No database, migration, or deployment is involved.

The exact model page and schemas are available at [FLUX.2 Klein 4B](https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/), [input schema](https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/schema-input.json), and [output schema](https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/schema-output.json). Cloudflare's [model launch notes](https://developers.cloudflare.com/changelog/post/2026-01-15-flux-2-klein-4b-workers-ai/) document multipart binary reference fields and the below-512x512 reference constraint. Current [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) documents this model's input/output Neuron rates and Free-plan daily allowance.
