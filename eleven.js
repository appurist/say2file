const { Semaphore } = require('async-mutex');
const { openAsBlob } = require('node:fs');
const { basename } = require('node:path');

const LABSURL = process.env.LABSURL || 'https://api.elevenlabs.io';
const LABSKEY = process.env.ELEVENLABS_API_KEY || process.env.LABSKEY;
const DEFAULT_VOICE = 'JBFqnCBsd6RMkjVDRZzb'; // George
const DEFAULT_MODEL = 'eleven_v4';
const DEFAULT_TRANSCRIPTION_MODEL = 'scribe_v3';
const PAULCA_VOICE = 'EcOnXAJ3e2odu7bmr9M9';
const MODEL_ALIASES = {
  v3: 'eleven_v3', v4: 'eleven_v4',
  m2: 'eleven_multilingual_v2',
  e1: 'eleven_monolingual_v1', e2: 'eleven_monolingual_v2', m1: 'eleven_multilingual_v1'
};
const FORMATS = [
  'mp3_44100_64', 'mp3_44100_96', 'mp3_44100_128', 'mp3_44100_192',
  'wav_16000', 'wav_22050', 'wav_24000', 'wav_44100'
];
let apiURL = LABSURL.replace(/\/+$/, '');
let apiKey = LABSKEY;
const semaphore = new Semaphore(1);

function init(url = LABSURL, key = LABSKEY) {
  apiURL = url.replace(/\/+$/, '');
  const parsed = new URL(apiURL);
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('API URL must use HTTP or HTTPS');
  apiKey = key;
}

async function apiCall(method, path, body, accept = 'application/json') {
  if (!apiKey) throw new Error('An ElevenLabs API key is required: use --key, ELEVENLABS_API_KEY, or LABSKEY');
  return semaphore.runExclusive(async () => {
    const isMultipart = body instanceof FormData;
    const headers = { 'xi-api-key': apiKey, Accept: accept };
    if (body && !isMultipart) headers['Content-Type'] = 'application/json';
    const response = await fetch(apiURL + path, {
      method,
      headers,
      body: isMultipart ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(120000)
    });
    if (!response.ok) {
      const text = await response.text();
      let message = text || response.statusText;
      try {
        const data = JSON.parse(text);
        const detail = data.detail;
        message = detail?.message ?? data.message ??
          (typeof detail === 'string' ? detail : JSON.stringify(detail ?? data));
      } catch { /* Preserve non-JSON error bodies. */ }
      throw new Error(`ElevenLabs ${response.status}: ${message}`);
    }
    return response;
  });
}

async function listVoices() {
  const voices = [];
  const seenTokens = new Set();
  let token;
  while (true) {
    const query = new URLSearchParams({ page_size: '100' });
    if (token) query.set('next_page_token', token);
    const response = await apiCall('GET', `/v2/voices?${query}`);
    const data = await response.json();
    if (!Array.isArray(data.voices)) throw new Error('Invalid ElevenLabs voices response');
    voices.push(...data.voices);
    if (!data.has_more) return { voices };
    token = data.next_page_token;
    if (typeof token !== 'string' || !token || seenTokens.has(token)) {
      throw new Error('Invalid ElevenLabs voices pagination token');
    }
    seenTokens.add(token);
  }
}

async function listModels() {
  const response = await apiCall('GET', '/v1/models');
  const models = await response.json();
  if (!Array.isArray(models)) throw new Error('Invalid ElevenLabs models response');
  return models.filter(model => model.can_do_text_to_speech);
}

async function getSubscription() {
  const response = await apiCall('GET', '/v1/user/subscription');
  return response.json();
}

async function transcribe(filename, model = DEFAULT_TRANSCRIPTION_MODEL) {
  const form = new FormData();
  form.set('model_id', model);
  form.set('file', await openAsBlob(filename), basename(filename));
  const response = await apiCall('POST', '/v1/speech-to-text', form);
  const result = await response.json();
  if (typeof result?.text !== 'string') throw new Error('Invalid ElevenLabs transcript response');
  return result.text;
}

async function synthesize({ voice_id = DEFAULT_VOICE, output_format = 'mp3_44100_128', model_id = DEFAULT_MODEL, text }) {
  if (!FORMATS.includes(output_format)) throw new Error('Unsupported audio format: ' + output_format);
  const model = MODEL_ALIASES[model_id] || model_id;
  // Let the API use the voice/model defaults instead of forcing v2 voice settings onto newer models.
  const response = await apiCall('POST',
    `/v1/text-to-speech/${encodeURIComponent(voice_id)}?output_format=${encodeURIComponent(output_format)}`,
    { text, model_id: model }, output_format.startsWith('mp3_') ? 'audio/mpeg' : 'audio/wav');
  if (!response.body) throw new Error('ElevenLabs returned no audio');
  return response.body;
}

module.exports = {
  LABSURL, LABSKEY, DEFAULT_VOICE, DEFAULT_MODEL, PAULCA_VOICE, MODEL_ALIASES, FORMATS,
  DEFAULT_TRANSCRIPTION_MODEL, init, listVoices, listModels, getSubscription, synthesize, transcribe
};
