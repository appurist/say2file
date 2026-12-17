# Repository guidance

say2file 4.x is an ElevenLabs-only text-to-speech CLI, defaulting to eleven_v4.

- say2file.js: argument parsing, file/split input, ordered audio writes, optional usage reporting.
- eleven.js: authenticated fetch calls, paginated v2 voices, live model discovery, native WAV and MP3 synthesis.
- test/cli.test.js: offline CLI tests using a local mock HTTP server and temporary files.

Use `bun install --frozen-lockfile` or `pnpm install --frozen-lockfile`.
Run `bun run test` (Node test runner); set CLI_RUNTIME=bun to exercise the Bun CLI.
Build with `bun run build:win`, `build:linux`, `build:mac-x64`, or `build:mac-arm64`.

Configuration: ELEVENLABS_API_KEY (preferred), LABSKEY (legacy), LABSURL (optional).
Bun loads .env automatically; Node supports --env-file=.env.
CLI --key/--url override environment configuration for all operations.

Model versions and endpoint versions are independent. Synthesis uses /v1/text-to-speech;
voice listing uses /v2/voices with has_more/next_page_token pagination.
Use native wav_* formats, never raw PCM for .wav files. Preserve explicit format requests.
Do not hardcode plan restrictions or force old model-specific voice settings.
API and write errors must propagate to a nonzero CLI exit status.
IBM support was removed in v4; see README.md for migration details.
Keep bun.lock and pnpm-lock.yaml synchronized when updating dependencies.
