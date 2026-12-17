const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const arg = require('arg');
const eleven = require('./eleven.js');
const { version } = require('./package.json');

// Bun loads .env automatically. With Node, use node --env-file=.env say2file.js.
const HELP = `say2file [options] [text to convert to audio]
say2file --transcribe [-o NAME] AUDIO [AUDIO ...]
ElevenLabs text-to-speech (default model: ${eleven.DEFAULT_MODEL}).

  --transcribe, -x      Write one text transcript for the audio files in input order
                        Default transcription model: ${eleven.DEFAULT_TRANSCRIPTION_MODEL}
  --file, -f FILE       Read UTF-8 text from a file
  --split, -s           Write one numbered audio file per nonempty, uncommented line
  --out, -o NAME        Output root (default: audio or transcript in transcription mode)
  --voice, -w ID        Voice ID from --list (default: George, ${eleven.DEFAULT_VOICE})
  --model, -m ID        Override the speech or transcription model
  --list, -l            List all pages of voices available to your account
  --models             List currently available text-to-speech models
  --type, -t TYPE       mp3 (default) or wav (native WAV with headers)
  --rate, -r RATE       MP3 kbps: 64, 96, 128 (default), 192
                       WAV Hz: 16000, 22050, 24000, 44100 (default)
  --key, -k KEY         Override ELEVENLABS_API_KEY or legacy LABSKEY
  --url, -u URL         Override LABSURL (default: https://api.elevenlabs.io)
  --usage              Show subscription usage after generation
  --version, -v        Show version
  --help, -h, -?        Show help

IBM Watson support was removed in v4. Existing -p eleven / -p 11 commands still work.
Use --models for model IDs, including newer models; legacy e1/e2/m1/m2 aliases remain.
Voice, model, and output-format availability depend on your account and plan.
Eleven v4 supports delivery tags such as [whispers] in the input text.`;

async function transcribeFiles(args) {
  const files = args._;
  if (!files.length) throw new Error('Provide one or more audio file paths after --transcribe.');
  for (const option of ['--file', '--split', '--type', '--rate', '--voice']) {
    if (args[option] !== undefined) throw new Error(`${option} is only available for text-to-speech.`);
  }

  const root = args['--out'] ?? 'transcript';
  const output = /\.txt$/i.test(root) ? root : root + '.txt';
  const outputStat = await fs.promises.stat(output, { bigint: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  for (const filename of files) {
    const info = await fs.promises.stat(filename, { bigint: true });
    if (!info.isFile() || info.size === 0n) throw new Error(`Expected a nonempty audio file: ${filename}`);
    if (outputStat && outputStat.dev === info.dev && outputStat.ino === info.ino) {
      throw new Error(`Transcript output would overwrite an input file: ${filename}`);
    }
  }

  const sections = [];
  for (const filename of files) {
    console.log('Transcribing ' + filename);
    try {
      const transcript = await eleven.transcribe(filename, args['--model']);
      sections.push(`=== ${path.basename(filename)} ===\n${transcript.trim()}`);
    } catch (error) {
      throw new Error(`${filename}: ${error.message}`, { cause: error });
    }
  }
  const temporary = path.join(path.dirname(output), `.say2file-${randomUUID()}.tmp`);
  try {
    await fs.promises.writeFile(temporary, sections.join('\n\n') + '\n', 'utf8');
    await fs.promises.rename(temporary, output);
  } finally {
    await fs.promises.rm(temporary, { force: true });
  }
  console.log(' --> ' + output);
}

async function showUsage() {
  const { character_limit, character_count, tier } = await eleven.getSubscription();
  console.log(`ElevenLabs "${tier}" tier: ${character_limit - character_count} remain of ${character_limit} characters.`);
}

async function main() {
  const args = arg({
    '--key': String, '--url': String, '--file': String, '--out': String,
    '--provider': String, '--type': String, '--rate': Number, '--voice': String,
    '--model': String, '--split': Boolean, '--list': Boolean, '--models': Boolean,
    '--usage': Boolean, '--help': Boolean, '--version': Boolean, '--transcribe': Boolean,
    '--reverse': '--transcribe', '-x': '--transcribe',
    '-k': '--key', '-u': '--url', '-f': '--file', '-o': '--out', '-p': '--provider',
    '-t': '--type', '-r': '--rate', '-w': '--voice', '-m': '--model', '-s': '--split',
    '-l': '--list', '-v': '--version', '-h': '--help', '-?': '--help'
  });
  if (args['--help']) { console.log(HELP); return; }
  if (args['--version']) { console.log('say2file version ' + version); return; }
  const provider = (args['--provider'] || 'eleven').toLowerCase();
  if (!['eleven', '11'].includes(provider)) {
    throw new Error('IBM Watson and other providers are no longer supported. Use ElevenLabs with --key or ELEVENLABS_API_KEY.');
  }
  eleven.init(args['--url'] ?? eleven.LABSURL, args['--key'] ?? eleven.LABSKEY);
  if (args['--list']) {
    const { voices } = await eleven.listVoices();
    for (const voice of voices) console.log(`  ${voice.voice_id}: "${voice.name}"`);
    return;
  }
  if (args['--models']) {
    for (const model of await eleven.listModels()) console.log(`  ${model.model_id}: "${model.name}"`);
    return;
  }
  if (args['--transcribe']) {
    await transcribeFiles(args);
    if (args['--usage']) await showUsage();
    return;
  }

  const type = args['--type'] ?? 'mp3';
  const rate = args['--rate'] ?? (type === 'mp3' ? 128 : 44100);
  const format = type === 'mp3' ? `mp3_44100_${rate}` : `wav_${rate}`;
  if (!['mp3', 'wav'].includes(type) || !eleven.FORMATS.includes(format)) {
    throw new Error('Unsupported audio type/rate. See --help for supported formats.');
  }
  let voice = args['--voice'] || eleven.DEFAULT_VOICE;
  if (voice.toLowerCase() === 'default') voice = eleven.DEFAULT_VOICE;
  if (voice.toLowerCase() === 'paulca') voice = eleven.PAULCA_VOICE;
  const requestedModel = args['--model'] || eleven.DEFAULT_MODEL;
  const model = eleven.MODEL_ALIASES[requestedModel] || requestedModel;
  const commandText = args._.join(' ').trim();
  const text = commandText || (args['--file'] ? fs.readFileSync(args['--file'], 'utf8') : '');
  let lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (!lines.length) throw new Error('No input text specified. Use text arguments or --file.');
  if (!args['--split']) lines = [lines.join('\n')];
  const root = args['--out'] ?? 'audio';
  console.log(`Using voice: ${voice} (${format}); model: ${model}`);
  for (const [index, line] of lines.entries()) {
    const filename = args['--split'] ? `${root}-${index + 1}.${type}` : `${root}.${type}`;
    const audio = await eleven.synthesize({ voice_id: voice, model_id: model, output_format: format, text: line });
    await pipeline(Readable.fromWeb(audio), fs.createWriteStream(filename));
    console.log(' --> ' + filename);
  }
  if (args['--usage']) await showUsage();
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
