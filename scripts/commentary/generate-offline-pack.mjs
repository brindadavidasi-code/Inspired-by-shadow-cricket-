import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';

/**
 * Generates loudness-normalized offline broadcast MP3 clips using the approved
 * NextGen Cricket voices: Puck (Lead) + Kore (Analyst) via gemini-3.8-flash-tts.
 *
 * Dual-speaker pairs are rendered in ONE seamless multi-speaker call (faster,
 * natural conversational timing, half the API quota!) and saved to:
 *   public/audio/commentary/{lang}/{shortId}.mp3
 *
 * Solo clips are saved to their exact manifest path (e.g. en/dot_solo_01.mp3).
 *
 * Usage:
 *   node scripts/commentary/generate-offline-pack.mjs --limit 20
 */

const SOURCE_FILES = [
  'scripts/commentary/source/en_part1.json',
  'scripts/commentary/source/en_part2.json',
  'scripts/commentary/source/hi_part1.json',
  'scripts/commentary/source/hi_part2.json',
];
const AUDIO_ROOT = path.resolve('public/audio/commentary');
const LEAD_VOICE = 'Puck';
const ANALYST_VOICE = 'Kore';

const args = process.argv.slice(2);
const limitIdx = args.indexOf('--limit');
const maxCalls = limitIdx >= 0 ? Math.max(1, Number(args[limitIdx + 1]) || 20) : 20;
const dryRun = args.includes('--dry-run');

const allEntries = [];
for (const rel of SOURCE_FILES) {
  allEntries.push(...JSON.parse(fs.readFileSync(path.resolve(rel), 'utf8')));
}

// Pick balanced high-impact coverage per eventType in alternating EN/HI order
// so every key cricket moment sounds great right away even on modest quotas!
const PRIORITY_EVENTS = [
  { eventType: 'wicket', preferPair: true },
  { eventType: 'six', preferPair: true },
  { eventType: 'four', preferPair: true },
  { eventType: 'dot', preferPair: false },
  { eventType: 'runs', preferPair: false },
  { eventType: 'over_complete', preferPair: true },
  { eventType: 'match_win', preferPair: true },
  { eventType: 'innings_start', preferPair: true },
  { eventType: 'toss', preferPair: true },
  { eventType: 'innings_break', preferPair: true },
  { eventType: 'partnership', preferPair: true },
  { eventType: 'fifty', preferPair: true },
  // Second wave for natural variety & anti-repeat rotation!
  { eventType: 'four', preferPair: false },
  { eventType: 'six', preferPair: false },
  { eventType: 'wicket', preferPair: false },
  { eventType: 'dot', preferPair: false },
  { eventType: 'runs', preferPair: false },
  { eventType: 'dot', preferPair: false },
  { eventType: 'runs', preferPair: false },
  { eventType: 'four', preferPair: true },
  { eventType: 'six', preferPair: true },
  { eventType: 'wicket', preferPair: true },
  { eventType: 'over_complete', preferPair: false },
  { eventType: 'beaten', preferPair: false },
  { eventType: 'wide', preferPair: false },
  { eventType: 'noball', preferPair: false },
];

function outRelPath(entry) {
  if (entry.format === 'pair') {
    return `${entry.lang}/${entry.id.replace(/^(en|hi)_/, '')}.mp3`;
  }
  return entry.clips[0].file;
}

const pickedIds = new Set();
const queue = [];

for (const spec of PRIORITY_EVENTS) {
  for (const lang of ['en', 'hi']) {
    const candidates = allEntries.filter(
      (e) => e.lang === lang && e.eventType === spec.eventType && !pickedIds.has(e.id)
    );
    const chosen =
      candidates.find((e) => (spec.preferPair ? e.format === 'pair' : e.format === 'solo')) ||
      candidates[0];
    if (!chosen) continue;
    pickedIds.add(chosen.id);
    const relOut = outRelPath(chosen);
    if (fs.existsSync(path.join(AUDIO_ROOT, relOut))) continue;
    queue.push({ entry: chosen, relOut });
  }
}

console.log(`Offline pack queue: ${queue.length} missing priority scripts (limit=${maxCalls}, voices=${LEAD_VOICE}+${ANALYST_VOICE})`);
if (dryRun) {
  for (const item of queue.slice(0, maxCalls)) {
    console.log(`  PLAN ${item.relOut} [${item.entry.eventType}/${item.entry.format}]`);
  }
  process.exit(0);
}

const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey) {
  console.error('Missing GEMINI_API_KEY.');
  process.exit(1);
}

const audioAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function styleFor(speaker, tone, lang) {
  const prefix = lang === 'hi' ? 'Hindi ' : '';
  const energy =
    tone === 'climactic'
      ? 'Thrilling, climactic'
      : tone === 'excited'
        ? 'Excited, punchy'
        : tone === 'calm'
          ? 'Calm, warm'
          : 'Focused, crisp';
  return speaker === 'analyst'
    ? `${energy} ${prefix}cricket analyst responding naturally`
    : `${energy} ${prefix}cricket play-by-play lead commentator`;
}

function saveNormalizedMp3(wavBuf, targetPath) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpWav = path.join('/tmp', `ngc_off_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`);
  fs.writeFileSync(tmpWav, wavBuf);
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      tmpWav,
      '-af',
      'loudnorm=I=-16:TP=-1.5:LRA=9',
      '-ac',
      '1',
      '-ar',
      '24000',
      '-b:a',
      '48k',
      targetPath,
    ],
    { stdio: 'ignore' }
  );
  fs.unlinkSync(tmpWav);
}

let generated = 0;
for (const item of queue.slice(0, maxCalls)) {
  const { entry, relOut } = item;
  const targetPath = path.join(AUDIO_ROOT, relOut);
  const t0 = performance.now();

  try {
    const res =
      entry.format === 'pair'
        ? await audioAi.interactions.create({
            model: 'gemini-3.8-flash-tts',
            input: entry.clips.map((c) => {
              const label = c.speaker === 'analyst' ? 'Analyst' : 'Lead';
              return {
                type: 'text',
                text: `${label}: ${c.text}`,
                annotations: [
                  {
                    type: 'speech_metadata',
                    speaker: label,
                    style: styleFor(c.speaker, entry.tone, entry.lang),
                  },
                ],
              };
            }),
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
            model: 'gemini-3.8-flash-tts',
            input: [
              {
                type: 'text',
                text: entry.clips[0].text,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: styleFor(entry.clips[0].speaker, entry.tone, entry.lang),
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  language: entry.lang === 'hi' ? 'hi-IN' : 'en-IN',
                  voice: entry.clips[0].speaker === 'analyst' ? ANALYST_VOICE : LEAD_VOICE,
                },
              ],
            },
            store: false,
          });

    const dt = Math.round(performance.now() - t0);
    if (!res.output_audio?.data) {
      console.log(`  SKIP_NO_AUDIO ${relOut} (${dt}ms)`);
      continue;
    }

    const wavBuf = Buffer.from(res.output_audio.data, 'base64');
    saveNormalizedMp3(wavBuf, targetPath);
    const sz = fs.statSync(targetPath).size;
    generated += 1;
    console.log(`  OK ${relOut} [${entry.eventType}/${entry.format}] ${sz}B ${dt}ms`);
  } catch (err) {
    const msg = String(err?.message ?? err);
    console.log(`  ERR ${relOut}: ${err?.status ?? ''} ${msg.slice(0, 140)}`);
    if (err?.status === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      console.log(`Stopping cleanly at rate limit after ${generated} clips generated.`);
      break;
    }
  }
}

console.log(`Finished offline pack run: generated ${generated} normalized broadcast MP3 clips.`);
