const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const entry = path.resolve(__dirname, '../say2file.js');
const runtime = process.env.CLI_RUNTIME || process.execPath;

async function fixture(t, handler) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'say2file-test-'));
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const request = { method: req.method, url: new URL(req.url, 'http://localhost'), headers: req.headers,
      body: req.headers['content-type']?.startsWith('application/json') && body.length
        ? JSON.parse(body.toString('utf8')) : body };
    requests.push(request);
    try { await handler(request, res); }
    catch (error) { res.writeHead(500); res.end(error.message); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    // Verify the temporary target before recursive cleanup.
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith('say2file-test-'));
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { dir, url, requests, async run(args, env = {}, overrides = true) {
    const child = spawn(runtime, [entry, ...(overrides ? ['--url', url + '/', '--key', 'cli-key'] : []), ...args], {
      cwd: dir, env: { ...process.env, LABSKEY: 'env-key', ELEVENLABS_API_KEY: '', LABSURL: 'http://invalid.invalid', ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const [code] = await once(child, 'close');
    return { code, stdout, stderr };
  } };
}
function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value));
}
function audio(res, bytes = Buffer.from('mock audio')) {
  res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(bytes);
}

test('list follows v2 pagination and CLI key/URL overrides', async t => {
  const f = await fixture(t, (req, res) => {
    assert.equal(req.url.pathname, '/v2/voices');
    assert.equal(req.url.searchParams.get('page_size'), '100');
    assert.equal(req.headers['xi-api-key'], 'cli-key');
    const token = req.url.searchParams.get('next_page_token');
    if (!token) json(res, { voices: [{ voice_id: 'one', name: 'First' }], has_more: true, next_page_token: 'a+/ =?' });
    else { assert.equal(token, 'a+/ =?'); json(res, { voices: [{ voice_id: 'two', name: 'Second' }], has_more: false }); }
  });
  const result = await f.run(['--list']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /one: "First"/); assert.match(result.stdout, /two: "Second"/);
  assert.equal(f.requests.length, 2);
});

for (const [name, data] of [
  ['empty', { voices: [], has_more: false }],
  ['missing voices', {}],
  ['missing token', { voices: [], has_more: true }],
  ['repeated token', { voices: [], has_more: true, next_page_token: 'same' }]
]) test(`list handles ${name}`, async t => {
  const f = await fixture(t, (req, res) => json(res, data));
  const result = await f.run(['--list']);
  assert.equal(result.code, name === 'empty' ? 0 : 1, result.stderr);
  assert.ok(f.requests.length <= 2);
});

test('model discovery filters out non-TTS models', async t => {
  const f = await fixture(t, (req, res) => {
    assert.equal(req.url.pathname, '/v1/models');
    json(res, [{ model_id: 'eleven_v3', name: 'Eleven v3', can_do_text_to_speech: true },
      { model_id: 'eleven_v4', name: 'Eleven v4', can_do_text_to_speech: true },
      { model_id: 'transcriber', name: 'ASR', can_do_text_to_speech: false }]);
  });
  const result = await f.run(['--models']);
  assert.equal(result.code, 0, result.stderr); assert.match(result.stdout, /eleven_v4/);
  assert.doesNotMatch(result.stdout, /transcriber/);
});

const formats = [
  [[], 'mp3_44100_128', 'mp3'],
  ...[64, 96, 128, 192].map(rate => [['--rate', String(rate)], `mp3_44100_${rate}`, 'mp3']),
  [['--type', 'wav'], 'wav_44100', 'wav'],
  ...[16000, 22050, 24000, 44100].map(rate => [['--type', 'wav', '--rate', String(rate)], `wav_${rate}`, 'wav'])
];
for (const [args, format, ext] of formats) test(`generation ${format} ${args.join(' ')}`, async t => {
  // A minimal valid PCM WAV fixture: verify native RIFF bytes are saved unchanged.
  const bytes = ext === 'wav' ? Buffer.alloc(46) : Buffer.from('mock mp3 bytes');
  if (ext === 'wav') {
    bytes.write('RIFF'); bytes.writeUInt32LE(38, 4); bytes.write('WAVEfmt ', 8);
    bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
    const sampleRate = Number(format.split('_')[1]);
    bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28);
    bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(2, 40);
  }
  const f = await fixture(t, (req, res) => {
    assert.equal(req.method, 'POST'); assert.equal(req.url.pathname, '/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb');
    assert.equal(req.url.searchParams.get('output_format'), format);
    assert.equal(req.headers.accept, ext === 'wav' ? 'audio/wav' : 'audio/mpeg');
    assert.deepEqual(req.body, { text: '[whispers] Hello.', model_id: 'eleven_v4' });
    audio(res, bytes);
  });
  const result = await f.run([...args, '[whispers] Hello.']);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(await fs.readFile(path.join(f.dir, `audio.${ext}`)), bytes);
  assert.equal(f.requests.length, 1); // No prerequisite user/subscription permission.
});

for (const [model, expected] of [['m2', 'eleven_multilingual_v2'], ['v3', 'eleven_v3'], ['v4', 'eleven_v4'], ['eleven_future_model', 'eleven_future_model']]) {
  test(`model selection ${model} and voice path encoding`, async t => {
    const f = await fixture(t, (req, res) => {
      assert.equal(req.body.model_id, expected);
      assert.equal(req.url.pathname, '/v1/text-to-speech/custom%2Fvoice%3F'); audio(res);
    });
    const result = await f.run(['--model', model, '--voice', 'custom/voice?', 'Hello']);
    assert.equal(result.code, 0, result.stderr);
  });
}

for (const mode of ['--list', '--models', 'Hello']) {
  for (const [status, body, expected] of [[401, { detail: { message: 'Invalid key' } }, 'Invalid key'],
    [402, { detail: 'Paid plan required' }, 'Paid plan required'],
    [429, 'Rate limited', 'Rate limited'], [500, '<html>Unavailable</html>', 'Unavailable']]) {
    test(`${mode} propagates HTTP ${status}`, async t => {
      const f = await fixture(t, (req, res) => typeof body === 'string' ? (res.writeHead(status), res.end(body)) : json(res, body, status));
      const result = await f.run([mode]);
      assert.equal(result.code, 1); assert.match(result.stderr, new RegExp(`${status}`));
      assert.ok(result.stderr.includes(expected), result.stderr);
      assert.equal((await fs.readdir(f.dir)).length, 0);
    });
  }
}

test('split waits for each file and preserves numbering and text', async t => {
  const f = await fixture(t, (req, res) => audio(res, Buffer.from(req.body.text)));
  await fs.writeFile(path.join(f.dir, 'input.txt'), '# comment\r\nFirst\r\n\r\n  # comment\r\nSecond\r\n');
  const result = await f.run(['--file', 'input.txt', '--split', '--out', 'chapter']);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(f.dir, 'chapter-1.mp3'), 'utf8'), 'First');
  assert.equal(await fs.readFile(path.join(f.dir, 'chapter-2.mp3'), 'utf8'), 'Second');
});

test('usage is opt-in and uses subscription endpoint', async t => {
  const f = await fixture(t, (req, res) => req.url.pathname === '/v1/user/subscription'
    ? json(res, { tier: 'creator', character_limit: 100, character_count: 25 }) : audio(res));
  const result = await f.run(['--usage', 'Hello']);
  assert.equal(result.code, 0, result.stderr); assert.match(result.stdout, /75 remain of 100/);
  assert.equal(f.requests.length, 2);
});

test('output write errors fail the command', async t => {
  const f = await fixture(t, (req, res) => audio(res));
  const result = await f.run(['--out', 'missing/dir/audio', 'Hello']);
  assert.equal(result.code, 1); assert.match(result.stderr, /ENOENT/);
});

test('network failures fail the command', async t => {
  const f = await fixture(t, (req, res) => res.destroy());
  const result = await f.run(['--list']);
  assert.equal(result.code, 1); assert.ok(result.stderr);
});

for (const args of [['--provider', 'ibm', 'Hello'], ['--type', 'flac', 'Hello'], ['--rate', '22050', 'Hello'], []]) {
  test(`invalid invocation: ${args.join(' ') || 'no input'}`, async t => {
    const f = await fixture(t, (req, res) => audio(res));
    const result = await f.run(args); assert.equal(result.code, 1); assert.equal(f.requests.length, 0);
  });
}

test('help and major version succeed without API calls', async t => {
  const f = await fixture(t, (req, res) => audio(res));
  const help = await f.run(['--help']); assert.equal(help.code, 0); assert.match(help.stdout, /eleven_v4/);
  const version = await f.run(['--version']); assert.equal(version.code, 0); assert.equal(version.stdout.trim(), 'say2file version 4.1.0');
  assert.equal(f.requests.length, 0);
});
for (const [name, env] of [
  ['preferred key', { ELEVENLABS_API_KEY: 'preferred', LABSKEY: 'legacy' }],
  ['legacy key', { ELEVENLABS_API_KEY: '', LABSKEY: 'legacy' }]
]) test(`environment configuration: ${name}`, async t => {
  const expected = env.ELEVENLABS_API_KEY || env.LABSKEY;
  const f = await fixture(t, (req, res) => {
    assert.equal(req.headers['xi-api-key'], expected);
    json(res, { voices: [], has_more: false });
  });
  const result = await f.run(['--list'], { ...env, LABSURL: f.url }, false);
  assert.equal(result.code, 0, result.stderr); assert.equal(f.requests.length, 1);
});

test('missing credentials fail before calling API', async t => {
  const f = await fixture(t, (req, res) => json(res, { voices: [] }));
  const result = await f.run(['--list'], { LABSKEY: '', ELEVENLABS_API_KEY: '', LABSURL: f.url }, false);
  assert.equal(result.code, 1); assert.match(result.stderr, /API key is required/);
  assert.equal(f.requests.length, 0);
});

test('interrupted audio stream fails the command', async t => {
  const f = await fixture(t, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': '1000' });
    res.write('partial');
    setTimeout(() => res.destroy(), 30);
  });
  const result = await f.run(['Hello']);
  assert.equal(result.code, 1); assert.ok(result.stderr);
  assert.doesNotMatch(result.stdout, / --> /);
});

test('subscription permission failures are surfaced after saved audio', async t => {
  const f = await fixture(t, (req, res) => req.url.pathname === '/v1/user/subscription'
    ? json(res, { detail: 'Subscription read denied' }, 403) : audio(res));
  const result = await f.run(['--usage', 'Hello']);
  assert.equal(result.code, 1); assert.match(result.stderr, /403.*Subscription read denied/);
  assert.equal(await fs.readFile(path.join(f.dir, 'audio.mp3'), 'utf8'), 'mock audio');
});

test('transcribes multipart uploads in input order with -x', async t => {
  const fixtureFiles = ['First note.mp3', 'Second.wav'];
  const fixtures = [Buffer.from([0, 255, 128, 33]), Buffer.from('mock WAV data')];
  let uploadCount = 0;
  const f = await fixture(t, async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url.pathname, '/v1/speech-to-text');
    assert.equal(req.headers['xi-api-key'], 'cli-key');
    const multipart = new Response(req.body, { headers: { 'content-type': req.headers['content-type'] } });
    const form = await multipart.formData();
    assert.equal(form.get('model_id'), 'scribe_v3');
    const file = form.get('file');
    const index = uploadCount++;
    assert.equal(file.name, fixtureFiles[index]);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), fixtures[index]);
    json(res, { text: ['First transcript.', 'Second transcript.'][index] });
  });
  for (const [index, filename] of fixtureFiles.entries()) {
    await fs.writeFile(path.join(f.dir, filename), fixtures[index]);
  }
  const result = await f.run(['-x', ...fixtureFiles, '-o', 'combined.txt']);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(uploadCount, 2);
  assert.equal(await fs.readFile(path.join(f.dir, 'combined.txt'), 'utf8'),
    '=== First note.mp3 ===\nFirst transcript.\n\n=== Second.wav ===\nSecond transcript.\n');
});

test('failed transcription preserves the previous output', async t => {
  let uploadCount = 0;
  const f = await fixture(t, (req, res) => {
    if (++uploadCount === 1) json(res, { text: 'First transcript.' });
    else json(res, { detail: { message: 'Speech to Text permission required' } }, 403);
  });
  await fs.writeFile(path.join(f.dir, 'first.mp3'), 'mock first');
  await fs.writeFile(path.join(f.dir, 'second.wav'), 'mock second');
  await fs.writeFile(path.join(f.dir, 'transcript.txt'), 'previous output');
  const result = await f.run(['--transcribe', 'first.mp3', 'second.wav']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /second\.wav.*403.*Speech to Text permission required/);
  assert.equal(await fs.readFile(path.join(f.dir, 'transcript.txt'), 'utf8'), 'previous output');
});
