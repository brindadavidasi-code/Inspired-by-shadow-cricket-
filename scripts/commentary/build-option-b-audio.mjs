import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';

/**
 * Dry-run-by-default Option B batch audio builder for NextGen Cricket.
 * Uses ONLY officially verified Google Gemini 3.8 TTS models & prebuilt voices.
 *
 * Dry-run (safe, ZERO API calls):
 *   node scripts/commentary/build-option-b-audio.mjs
 *
 * Execute a small subset (requires GEMINI_API_KEY & explicit --execute):
 *   node scripts/commentary/build-option-b-audio.mjs --execute --lang en --limit 2
 */

const SOURCE_FILES = [
  'scripts/commentary/source/en_part1.json',
  'scripts/commentary/source/en_part2.json',
  'scripts/commentary/source/hi_part1.json',
  'scripts/commentary/source/hi_part2.json',
];
const AUDIO_ROOT = path.resolve('public/audio/commentary');
const VERIFIED_VOICES = new Set(['Charon', 'Kore', 'Fenrir', 'Puck', 'Zephyr']);

const args = process.argv.slice(2);
const execute = args.includes('--execute');
const langIdx = args.indexOf('--lang');
const langFilter = langIdx >= 0 ? args[langIdx + 1] : 'all';
const limitIdx = args.indexOf('--limit');
const limit = limitIdx >= 0 ? Math.max(1, Number(args[limitIdx + 1]) || 0) : Infinity;

const leadVoice = VERIFIED_VOICES.has(process.env.COMMENTARY_VOICE_LEAD || '')
  ? process.env.COMMENTARY_VOICE_LEAD
  : 'Puck';
const analystVoice = VERIFIED_VOICES.has(process.env.COMMENTARY_VOICE_ANALYST || '')
  ? process.env.COMMENTARY_VOICE_ANALYST
  : 'Kore';

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function styleForTone(speaker, tone, lang) {
  const langPrefix = lang === 'hi' ? 'Hindi ' : '';
  const energy =
    tone === 'climactic'
      ? 'Thrilling, high-energy'
      : tone === 'excited'
        ? 'Excited, sharp'
        : tone === 'calm'
          ? 'Calm, composed'
          : 'Focused, crisp';
  return speaker === 'analyst'
    ? `${energy} ${langPrefix}cricket analyst responding naturally`
    : `${energy} ${langPrefix}cricket play-by-play lead commentator`;
}

const entries = [];
for (const rel of SOURCE_FILES) {
  const data = JSON.parse(fs.readFileSync(path.resolve(rel), 'utf8'));
  entries.push(...data);
}

const filtered = entries.filter((e) => langFilter === 'all' || e.lang === langFilter);
const missingJobs = [];
let presentClips = 0;

for (const entry of filtered) {
  const clipFiles = entry.clips.map((c) => path.join(AUDIO_ROOT, c.file));
  const allExist = clipFiles.every((f) => fs.existsSync(f));
  if (allExist) {
    presentClips += entry.clips.length;
  } else {
    missingJobs.push(entry);
  }
}

const planned = missingJobs.slice(0, limit);
const plannedClipCount = planned.reduce((sum, e) => sum + e.clips.length, 0);
const ffmpegAvailable = hasFfmpeg();

console.log(
  `Option B Audio Plan [mode=${execute ? 'EXECUTE' : 'DRY-RUN'}, lang=${langFilter}]`
);
console.log(
  `  Verified voices: lead=${leadVoice}, analyst=${analystVoice} | ffmpeg=${ffmpegAvailable ? 'yes' : 'no (writes .wav)'}`
);
console.log(
  `  Total matching scripts: ${filtered.length} | Already present clips: ${presentClips} | Pending scripts: ${missingJobs.length} (batch limit=${planned.length}, ${plannedClipCount} clips)`
);

if (!execute) {
  console.log('Dry-run complete. Re-run with --execute (and optionally --lang / --limit) after approving voice samples.');
  process.exit(0);
}

const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey) {
  console.error('Missing GEMINI_API_KEY in server environment.');
  process.exit(1);
}

const audioAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

for (const entry of planned) {
  const locale = entry.lang === 'hi' ? 'hi-IN' : 'en-IN';
  for (const clip of entry.clips) {
    const targetMp3 = path.join(AUDIO_ROOT, clip.file);
    if (fs.existsSync(targetMp3)) continue;
    fs.mkdirSync(path.dirname(targetMp3), { recursive: true });
    const voice = clip.speaker === 'analyst' ? analystVoice : leadVoice;

    try {
      const res = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: clip.text,
            annotations: [
              {
                type: 'speech_metadata',
                style: styleForTone(clip.speaker, entry.tone, entry.lang),
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ language: locale, voice }],
        },
        store: false,
      });

      if (!res.output_audio?.data) {
        console.warn(`  SKIP (no audio): ${clip.file}`);
        continue;
      }

      const wavBuf = Buffer.from(res.output_audio.data, 'base64');
      if (ffmpegAvailable) {
        const tmpWav = targetMp3.replace(/\.mp3$/i, '.tmp.wav');
        fs.writeFileSync(tmpWav, wavBuf);
        execFileSync('ffmpeg', ['-y', '-i', tmpWav, '-ac', '1', '-ar', '24000', '-b:a', '48k', targetMp3], {
          stdio: 'ignore',
        });
        fs.unlinkSync(tmpWav);
        console.log(`  OK mp3: ${clip.file}`);
      } else {
        const outWav = targetMp3.replace(/\.mp3$/i, '.wav');
        fs.writeFileSync(outWav, wavBuf);
        console.log(`  OK wav: ${path.relative(AUDIO_ROOT, outWav)}`);
      }
    } catch (err) {
      const msg = String(err?.message ?? err);
      console.error(`  ERR ${clip.file}: ${msg.slice(0, 140)}`);
      if (err?.status === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        console.error('Quota/rate limit hit — stopping cleanly so partial progress is preserved.');
        process.exit(1);
      }
    }
  }
}
