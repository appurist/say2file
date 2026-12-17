# say2file

Convert text to MP3 or WAV files and transcribe audio files with ElevenLabs. Speech generation defaults to **Eleven v4** (`eleven_v4`) with George's voice.

## Setup

Use Bun, or Node.js 22 or newer. Install dependencies:

```sh
bun install --frozen-lockfile
```

Copy `.env-example` to `.env` and set your key:

```dotenv
ELEVENLABS_API_KEY=your-api-key
# Optional: LABSURL=https://api.elevenlabs.io
```

Bun loads `.env` automatically. Legacy `LABSKEY` is still supported; `ELEVENLABS_API_KEY` takes precedence. CLI `--key` and `--url` override environment values for every API operation. For Node, use `node --env-file=.env say2file.js ...`, or export the environment variables yourself.

## Usage

```sh
bun say2file.js "Hello there."
bun say2file.js --list
bun say2file.js --models
bun say2file.js --voice YOUR_VOICE_ID "[whispers] Hello there."
bun say2file.js --model eleven_v3 "Hello there."
bun say2file.js --model m2 --file sample.txt
bun say2file.js --file sample.txt --split --out chapter
bun say2file.js --type wav --rate 24000 "Hello there."
bun say2file.js --usage "Hello there."
```

Compiled executables accept the same arguments without the `bun say2file.js` prefix. Run `--help` for the full syntax.

| Option | Purpose |
| --- | --- |
| `--file`, `-f FILE` | Read UTF-8 text from a file |
| `--split`, `-s` | Generate a numbered file per nonempty, uncommented line |
| `--out`, `-o NAME` | Output root name; defaults to `audio` |
| `--voice`, `-w ID` | Voice ID from `--list`; defaults to George (`JBFqnCBsd6RMkjVDRZzb`) |
| `--model`, `-m ID` | Model ID; defaults to `eleven_v4` |
| `--list`, `-l` | Fetch all pages of account voices |
| `--models` | Discover currently available text-to-speech models |
| `--transcribe`, `-x` | Write one text transcript from the supplied audio files |
| `--type`, `-t TYPE` | `mp3` (default) or `wav` |
| `--rate`, `-r RATE` | MP3 kbps: 64, 96, 128 (default), 192; WAV Hz: 16000, 22050, 24000, 44100 (default) |
| `--key`, `-k KEY` | Override the environment API key |
| `--url`, `-u URL` | Override the API base URL |
| `--usage` | Show subscription usage after generation |
| `--version`, `-v` | Show version |
| `--help`, `-h`, `-?` | Show help |

Command-line text takes precedence over `--file`. Blank lines and lines whose first non-space character is `#` are ignored. Without `--split`, the remaining lines are joined into one generation. With `--split`, files are written in input order as `chapter-1.mp3`, `chapter-2.mp3`, etc. Each output is fully written before the next generation starts.

## Transcribe audio files

```sh
bun say2file.js -x "first recording.mp3" second.wav -o transcript.txt
```

The CLI transcribes each file with Scribe v3 and writes one UTF-8 text file with a section per input, in command-line order. The text contains the transcript of each recording. Output defaults to `transcript.txt`. The CLI writes the output only after all files succeed.

Use `--model` to select a different transcription model. The key must have Speech to Text access. Transcription uses the [ElevenLabs batch endpoint](https://elevenlabs.io/docs/api-reference/speech-to-text/convert).

## Models, voices, and API compatibility

Eleven v4 is the default. Select v3 with `--model eleven_v3` (or `v3`) and multilingual v2 with `--model eleven_multilingual_v2` (or `m2`). Full model IDs are passed through, so newly available TTS models need no CLI update. `v4` also aliases `eleven_v4`; older `e1`, `e2`, and `m1` aliases remain for compatibility, subject to API availability. See the [current model reference](https://elevenlabs.io/docs/overview/models).

The client uses the current [create-speech endpoint](https://elevenlabs.io/docs/api-reference/text-to-speech/convert), `POST /v1/text-to-speech/{voice_id}`, with an explicit model and output format. The model version is independent of the endpoint version. Voice/model defaults are left to the API; the client no longer forces older voice settings onto newer models. Delivery tags such as `[whispers]` are passed through as text.

Voice discovery uses [paginated `GET /v2/voices`](https://elevenlabs.io/docs/api-reference/voices/search). Use a returned voice ID with `--voice`. The old bundled voice snapshot has been removed because account access and voice availability change. The legacy `paulca` alias remains, but requires access to that voice.

MP3 defaults to `mp3_44100_128`. WAV requests use native `wav_*` output, preserving the API's RIFF/WAV headers. Some output formats require a paid plan; requests are never silently downgraded. Authentication, permission, rate-limit, network, and file-write failures print an error to stderr and exit with a nonzero status. API calls time out after two minutes. Requests are not automatically retried, to avoid duplicate paid generation.

`--usage` calls `/v1/user/subscription` after successful generation. It requires subscription-read permission; an error there fails the command even though audio may already have been saved. Normal generation does not require subscription-read permission.

## Migrating from 3.x

- IBM Watson support, its credentials, and its audio-format options have been removed. `--provider ibm` and `--provider watson` now fail with a migration message. `-p eleven` and `-p 11` remain accepted.
- The default model changes from multilingual v2 to Eleven v4. Use `--model m2` to retain multilingual v2.
- The default voice changes from the old Michael ID to George. Pass your previous voice ID explicitly if required.
- MP3 now defaults to 128 kbps. Explicit `--rate 192` is honored and can fail if your plan does not support it.
- WAV files now contain native WAV output rather than raw PCM with a `.wav` extension.
- Usage reporting is opt-in with `--usage`.
- Errors now return a failing exit status, including failed listing and output writes.

## Development

```sh
bun run test
bun run build:win
bun run build:linux
bun run build:mac-x64
bun run build:mac-arm64
```

`pnpm install --frozen-lockfile` and `pnpm test` are also supported. Keep both `bun.lock` and `pnpm-lock.yaml` current when dependencies change.

Tests use a local mock HTTP API and temporary files; no ElevenLabs credentials or paid requests are used. To run the same CLI tests against Bun, set `CLI_RUNTIME=bun` before running `node --test`. CI runs both runtimes before building release binaries.
