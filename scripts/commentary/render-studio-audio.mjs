import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI, Modality } from '@google/genai';

/**
 * Studio audio batch renderer for NextGen Cricket using Gemini Live Native Audio (`gemini-4-live`).
 * Renders crystal-clear 24kHz PCM with verified prebuilt voices:
 *   - Nitin (lead): Puck
 *   - Jocelyn (analyst): Kore
 * Encodes via ffmpeg with EBU R128 broadcast loudness normalization (-16 LUFS, 24kHz mono 48kbps MP3)
 * and deploys directly into public/audio/commentary/.
 *
 * Usage:
 *   node scripts/commentary/render-studio-audio.mjs --scope podcast_en
 *   node scripts/commentary/render-studio-audio.mjs --scope podcast_hi
 *   node scripts/commentary/render-studio-audio.mjs --scope core_en
 *   node scripts/commentary/render-studio-audio.mjs --scope core_hi
 */

const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey) {
  console.error('Missing GEMINI_API_KEY in environment.');
  process.exit(1);
}

const liveAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const AUDIO_ROOT = path.resolve('public/audio/commentary');
const LEAD_VOICE = 'Puck';
const ANALYST_VOICE = 'Kore';

function cleanSpeechText(raw) {
  return String(raw || '')
    .replace(/\|([a-zA-Z]+)\|/g, '$1,')
    .replace(/<breath>/gi, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSystemPrompt(speaker, tone, lang, isPodcast) {
  const persona =
    speaker === 'analyst'
      ? 'You are Jocelyn, a warm, sharp former-cricketer TV analyst.'
      : 'You are Nitin, a charismatic, authoritative TV cricket play-by-play commentator.';
  const delivery =
    tone === 'climactic'
      ? 'Use thrilling, high-energy broadcast excitement.'
      : tone === 'excited'
        ? 'Use lively, energetic broadcast delivery.'
        : tone === 'calm'
          ? 'Use relaxed, conversational studio delivery.'
          : isPodcast
            ? 'Use warm, natural conversational podcast banter.'
            : 'Use crisp, focused live-broadcast delivery.';
  const langRule =
    lang === 'hi'
      ? 'Speak strictly in natural broadcast Hindi matching the exact Devanagari text.'
      : 'Speak in natural Commonwealth cricket broadcast English.';
  return `${persona} ${delivery} ${langRule} Read ONLY the exact sentence provided by the user verbatim. Do NOT add greetings, acknowledgements, or extra words.`;
}

function getCombinedRel(entry) {
  if (entry.format === 'pair' || entry.format === 'podcast') {
    return `${entry.lang}/${entry.id.replace(/^(en|hi)_/, '')}.mp3`;
  }
  return null;
}

function selectRepresentativeCore(entries, maxPerEvent = 3) {
  const byEvent = new Map();
  for (const e of entries) {
    const arr = byEvent.get(e.eventType) || [];
    arr.push(e);
    byEvent.set(e.eventType, arr);
  }

  const chosen = [];
  for (const [ev, list] of byEvent.entries()) {
    const picked = [];
    const seenSub = new Set();
    const pairs = list.filter((e) => e.format === 'pair');
    const solos = list.filter((e) => e.format === 'solo');
    const ordered = [...pairs, ...solos];

    const targetCap =
      ev === 'wicket' || ev === 'four' || ev === 'six' || ev === 'runs' || ev === 'dot' || ev === 'over_complete'
        ? Math.max(maxPerEvent, 4)
        : Math.max(2, maxPerEvent);

    for (const item of ordered) {
      if (picked.length >= targetCap) break;
      if (!seenSub.has(item.subType)) {
        picked.push(item);
        seenSub.add(item.subType);
      }
    }
    for (const item of ordered) {
      if (picked.length >= targetCap) break;
      if (!picked.includes(item)) picked.push(item);
    }
    chosen.push(...picked);
  }
  return chosen;
}

function loadClipJobs(scope) {
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.resolve(rel), 'utf8'));
  const entries = [];

  if (scope === 'podcast_en' || scope === 'podcast' || scope === 'all') {
    entries.push(...readJson('scripts/commentary/source/en_podcast_part3.json'));
  }
  if (scope === 'podcast_hi' || scope === 'podcast' || scope === 'all') {
    entries.push(...readJson('scripts/commentary/source/hi_podcast_part3.json'));
  }
  if (scope === 'core_en' || scope === 'all') {
    entries.push(
      ...selectRepresentativeCore(
        [
          ...readJson('scripts/commentary/source/en_part1.json'),
          ...readJson('scripts/commentary/source/en_part2.json'),
        ],
        3
      )
    );
  }
  if (scope === 'core_hi' || scope === 'all') {
    entries.push(
      ...selectRepresentativeCore(
        [
          ...readJson('scripts/commentary/source/hi_part1.json'),
          ...readJson('scripts/commentary/source/hi_part2.json'),
        ],
        3
      )
    );
  }

  const clipJobs = [];
  for (const entry of entries) {
    const combinedRel = getCombinedRel(entry);
    if (combinedRel && fs.existsSync(path.join(AUDIO_ROOT, combinedRel))) {
      // Combined studio MP3 already exists for this pair/podcast
      continue;
    }
    const isPodcast = entry.format === 'podcast';
    for (const clip of entry.clips) {
      const outPath = path.join(AUDIO_ROOT, clip.file);
      if (fs.existsSync(outPath)) continue;
      clipJobs.push({
        file: clip.file,
        outPath,
        speaker: clip.speaker,
        text: cleanSpeechText(clip.text),
        lang: entry.lang,
        tone: entry.tone,
        isPodcast,
      });
    }
  }
  return clipJobs;
}

async function synthesizeClip(job) {
  const voice = job.speaker === 'analyst' ? ANALYST_VOICE : LEAD_VOICE;
  const pcmChunks = [];
  let doneResolve;
  const done = new Promise((r) => {
    doneResolve = r;
  });

  const session = await Promise.race([
    liveAi.live.connect({
      model: 'gemini-4-live',
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voice },
          },
        },
        systemInstruction: buildSystemPrompt(job.speaker, job.tone, job.lang, job.isPodcast),
      },
      callbacks: {
        onmessage: (msg) => {
          for (const part of msg.serverContent?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              pcmChunks.push(Buffer.from(part.inlineData.data, 'base64'));
            }
          }
          if (msg.serverContent?.turnComplete) {
            doneResolve('ok');
          }
        },
        onerror: (err) => doneResolve(`err:${err?.message ?? err}`),
        onclose: (ev) => doneResolve(`close:${ev?.code ?? ''}:${ev?.reason ?? ''}`),
      },
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('live.connect timeout')), 15_000)),
  ]);

  try {
    session.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: job.text }] }],
      turnComplete: true,
    });

    const outcome = await Promise.race([
      done,
      new Promise((r) => setTimeout(() => r('timeout'), 22_000)),
    ]);

    const pcm = Buffer.concat(pcmChunks);
    if (outcome !== 'ok' || pcm.length < 4800) {
      throw new Error(`Live audio incomplete (${outcome}, ${pcm.length}B)`);
    }

    fs.mkdirSync(path.dirname(job.outPath), { recursive: true });
    const tmpPcm = `${job.outPath}.${process.pid}.tmp.pcm`;
    fs.writeFileSync(tmpPcm, pcm);
    try {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          's16le',
          '-ar',
          '24000',
          '-ac',
          '1',
          '-i',
          tmpPcm,
          '-af',
          'loudnorm=I=-16:TP=-1.5:LRA=9',
          '-ac',
          '1',
          '-ar',
          '24000',
          '-b:a',
          '48k',
          job.outPath,
        ],
        { stdio: 'ignore' }
      );
    } finally {
      if (fs.existsSync(tmpPcm)) fs.unlinkSync(tmpPcm);
    }

    return fs.statSync(job.outPath).size;
  } finally {
    try {
      session.close();
    } catch {
      // Ignore close error
    }
  }
}

const scopeIdx = process.argv.indexOf('--scope');
const scope = scopeIdx >= 0 ? process.argv[scopeIdx + 1] : 'podcast_en';
const limitIdx = process.argv.indexOf('--limit');
const limit = limitIdx >= 0 ? Math.max(1, Number(process.argv[limitIdx + 1]) || 0) : Infinity;
const concIdx = process.argv.indexOf('--concurrency');
const concurrency = concIdx >= 0 ? Math.max(1, Math.min(8, Number(process.argv[concIdx + 1]) || 4)) : 4;

const pending = loadClipJobs(scope).slice(0, limit);
console.log(`Studio Live-Audio Renderer [scope=${scope}, conc=${concurrency}]: pendingClips=${pending.length}`);

let rendered = 0;
let failed = 0;
let quotaStopped = false;
let cursor = 0;

async function worker() {
  while (cursor < pending.length && !quotaStopped) {
    const job = pending[cursor++];
    for (let attempt = 0; attempt < 2 && !quotaStopped; attempt += 1) {
      try {
        const bytes = await synthesizeClip(job);
        rendered += 1;
        console.log(`  OK [${rendered}/${pending.length}] ${job.file} (${bytes}B)`);
        break;
      } catch (err) {
        const msg = String(err?.message ?? err);
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('quota')) {
          console.error(`  QUOTA STOP on ${job.file}: ${msg.slice(0, 140)}`);
          quotaStopped = true;
          break;
        }
        if (attempt === 1) {
          failed += 1;
          console.warn(`  FAIL ${job.file}: ${msg.slice(0, 120)}`);
        } else {
          await new Promise((r) => setTimeout(r, 700));
        }
      }
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, worker));
console.log(`Done [scope=${scope}]: rendered=${rendered}, failed=${failed}, remaining=${pending.length - rendered}`);
process.exit(0);
