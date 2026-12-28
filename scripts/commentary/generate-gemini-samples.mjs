import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

/**
 * Generates a small audition sample set (NOT the full 500-script production library)
 * using Google Gemini 3.8 TTS to evaluate English & Hindi voice quality and
 * Lead/Analyst multi-speaker consistency before approving production audio generation.
 *
 * Usage: GEMINI_API_KEY=... node scripts/commentary/generate-gemini-samples.mjs
 */
const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey) {
  console.error('Missing GEMINI_API_KEY in environment.');
  process.exit(1);
}

const VERIFIED_VOICES = new Set(['Charon', 'Kore', 'Fenrir', 'Puck', 'Zephyr']);
const LEAD_VOICE = VERIFIED_VOICES.has((process.env.COMMENTARY_VOICE_LEAD || '').trim())
  ? process.env.COMMENTARY_VOICE_LEAD.trim()
  : 'Puck';
const ANALYST_VOICE = VERIFIED_VOICES.has((process.env.COMMENTARY_VOICE_ANALYST || '').trim())
  ? process.env.COMMENTARY_VOICE_ANALYST.trim()
  : 'Kore';
const OUT_DIR = path.resolve('/tmp/ngc-gemini-auditions');
fs.mkdirSync(OUT_DIR, { recursive: true });

const audioAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const SAMPLES = [
  {
    file: 'en_calm_discussion.wav',
    mode: 'pair',
    turns: [
      { speaker: 'Lead', style: 'Calm, poised cricket lead commentator', text: 'Lead: Steady start here, two quiet overs keeping things tight early on.' },
      { speaker: 'Analyst', style: 'Warm, perceptive cricket analyst', text: 'Analyst: Good discipline outside off stump |yeah| they are making the batters earn every run.' },
    ],
  },
  {
    file: 'en_exciting_four.wav',
    mode: 'solo',
    lang: 'en-IN',
    voice: LEAD_VOICE,
    style: 'Excited, energetic cricket lead commentator',
    text: 'Threaded right through cover! Racing across the outfield for a glorious four!',
  },
  {
    file: 'en_wicket_pair.wav',
    mode: 'pair',
    turns: [
      { speaker: 'Lead', style: 'Climactic, thrilling cricket lead commentator', text: 'Lead: Gone! Clean bowled right through the gate! What a delivery!' },
      { speaker: 'Analyst', style: 'Sharp, analytical cricket commentator', text: 'Analyst: That nipped back sharply off the seam, leaving no room at all.' },
    ],
  },
  {
    file: 'hi_calm_discussion.wav',
    mode: 'pair',
    turns: [
      { speaker: 'Lead', style: 'Calm Hindi cricket lead commentator', text: 'Lead: सधी हुई शुरुआत है, दोनों टीमें अभी परिस्थितियों को परख रही हैं।' },
      { speaker: 'Analyst', style: 'Warm, perceptive Hindi cricket analyst', text: 'Analyst: बिल्कुल, गेंदबाज़ ऑफ स्टंप के बाहर लगातार सही लाइन पर डाल रहे हैं।' },
    ],
  },
  {
    file: 'hi_exciting_four.wav',
    mode: 'solo',
    lang: 'hi-IN',
    voice: LEAD_VOICE,
    style: 'Excited Hindi cricket lead commentator',
    text: 'कवर के बीच से शानदार ड्राइव! गेंद बिजली की तरह सीमा रेखा के पार चार रन!',
  },
  {
    file: 'hi_wicket_pair.wav',
    mode: 'pair',
    turns: [
      { speaker: 'Lead', style: 'Climactic Hindi cricket lead commentator', text: 'Lead: आउट! स्टंप्स बिखर गए! क्या कमाल की गेंद थी ये!' },
      { speaker: 'Analyst', style: 'Sharp Hindi cricket analyst', text: 'Analyst: गेंद टप्पा खाकर तेजी से अंदर आई, बल्लेबाज़ पूरी तरह चकमा खा गए।' },
    ],
  },
];

function wavDurationMs(buf) {
  if (buf.length < 44) return 0;
  const byteRate = buf.readUInt32LE(28);
  return byteRate > 0 ? Math.round(((buf.length - 44) / byteRate) * 1000) : 0;
}

for (const s of SAMPLES) {
  const t0 = performance.now();
  const res =
    s.mode === 'pair'
      ? await audioAi.interactions.create({
          model: 'gemini-3.8-flash-tts',
          input: s.turns.map((t) => ({
            type: 'text',
            text: t.text,
            annotations: [{ type: 'speech_metadata', speaker: t.speaker, style: t.style }],
          })),
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: {
              speakers: [
                { speaker: 'Lead', voice: LEAD_VOICE },
                { speaker: 'Analyst', voice: ANALYST_VOICE },
              ],
            },
          },
          store: false,
        })
      : await audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text: s.text,
              annotations: [{ type: 'speech_metadata', style: s.style }],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ language: s.lang, voice: s.voice }],
          },
          store: false,
        });

  const elapsed = Math.round(performance.now() - t0);
  if (!res.output_audio?.data) {
    console.log(`${s.file}: NO_AUDIO (${elapsed}ms)`);
    continue;
  }
  const buf = Buffer.from(res.output_audio.data, 'base64');
  const outPath = path.join(OUT_DIR, s.file);
  fs.writeFileSync(outPath, buf);
  console.log(`${s.file}: OK ${elapsed}ms, ${buf.length} bytes, ~${wavDurationMs(buf)}ms -> ${outPath}`);
}
