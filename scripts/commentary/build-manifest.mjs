import fs from 'node:fs';
import path from 'node:path';

const SOURCE_FILES = [
  'scripts/commentary/source/en_part1.json',
  'scripts/commentary/source/en_part2.json',
  'scripts/commentary/source/hi_part1.json',
  'scripts/commentary/source/hi_part2.json',
  'scripts/commentary/source/en_podcast_part3.json',
  'scripts/commentary/source/hi_podcast_part3.json',
];

const AUDIO_ROOT = path.resolve('public/audio/commentary');
const OUT_MANIFEST = 'public/audio/commentary/commentaryClips.json';
const HAS_DEVANAGARI = /[\u0900-\u097F]/;
const BANNED_VISUAL_TOKENS = /\b(RRR|CRR|kph|LBW)\b/;

const entries = [];
for (const rel of SOURCE_FILES) {
  const full = path.resolve(rel);
  if (!fs.existsSync(full)) continue;
  const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
  if (!Array.isArray(raw)) {
    throw new Error(`Expected array in ${rel}`);
  }
  entries.push(...raw);
}

const seenIds = new Set();
const seenFiles = new Set();
const counts = {
  en: { scripts: 0, clips: 0, pairs: 0, podcasts: 0, availableScripts: 0, availableClips: 0 },
  hi: { scripts: 0, clips: 0, pairs: 0, podcasts: 0, availableScripts: 0, availableClips: 0 },
};

const runtimeEntries = entries.map((entry) => {
  if (!entry.id || seenIds.has(entry.id)) {
    throw new Error(`Duplicate or missing script id: ${entry.id}`);
  }
  seenIds.add(entry.id);

  if (entry.lang !== 'en' && entry.lang !== 'hi') {
    throw new Error(`Invalid lang for ${entry.id}: ${entry.lang}`);
  }
  if (!Array.isArray(entry.clips) || entry.clips.length === 0) {
    throw new Error(`Empty clips for ${entry.id}`);
  }
  if (entry.format === 'pair' && entry.clips.length !== 2) {
    throw new Error(`Pair ${entry.id} must have exactly 2 clips`);
  }
  if (entry.format === 'podcast' && (entry.clips.length < 2 || entry.clips.length > 4)) {
    throw new Error(`Podcast ${entry.id} must have 2 to 4 clips`);
  }
  if (entry.format === 'solo' && entry.clips.length !== 1) {
    throw new Error(`Solo ${entry.id} must have exactly 1 clip`);
  }

  counts[entry.lang].scripts += 1;
  if (entry.format === 'pair') counts[entry.lang].pairs += 1;
  if (entry.format === 'podcast') counts[entry.lang].podcasts += 1;

  // Check if either all individual clip files OR a seamless combined multi-speaker MP3 exists
  const combinedRel =
    entry.format === 'pair' || entry.format === 'podcast'
      ? `${entry.lang}/${entry.id.replace(/^(en|hi)_/, '')}.mp3`
      : null;
  const hasCombined = combinedRel ? fs.existsSync(path.join(AUDIO_ROOT, combinedRel)) : false;
  const allSeparateExist = entry.clips.every((c) => fs.existsSync(path.join(AUDIO_ROOT, c.file)));

  const runtimeClips = entry.clips.map((clip) => {
    if (!clip.file || seenFiles.has(clip.file)) {
      throw new Error(`Duplicate or missing audio file: ${clip.file}`);
    }
    seenFiles.add(clip.file);

    if (typeof clip.text !== 'string' || clip.text.trim().length < 8) {
      throw new Error(`Invalid script text for ${clip.file}`);
    }
    if (entry.lang === 'en' && HAS_DEVANAGARI.test(clip.text)) {
      throw new Error(`Devanagari leaked into English script ${clip.file}`);
    }
    if (entry.lang === 'hi' && !HAS_DEVANAGARI.test(clip.text)) {
      throw new Error(`Missing Devanagari in Hindi script ${clip.file}`);
    }
    if (BANNED_VISUAL_TOKENS.test(clip.text)) {
      throw new Error(`Visual abbreviation found in audio script ${clip.file}: ${clip.text}`);
    }

    counts[entry.lang].clips += 1;

    const estimatedMs = Math.max(1800, Math.min(9500, Math.round(clip.text.length * 58)));
    return {
      speaker: clip.speaker,
      file: clip.file,
      estimatedMs,
    };
  });

  // If a seamless dual-speaker combined MP3 exists, ship it directly as the single playable clip!
  const finalClips =
    hasCombined && !allSeparateExist
      ? [
          {
            speaker: entry.clips[0].speaker === 'analyst' ? 'analyst' : 'lead',
            file: combinedRel,
            estimatedMs: runtimeClips.reduce((sum, c) => sum + c.estimatedMs, 0) + 340,
          },
        ]
      : runtimeClips;

  const available = hasCombined || allSeparateExist;
  if (available) {
    counts[entry.lang].availableScripts += 1;
    counts[entry.lang].availableClips += finalClips.length;
  }

  return {
    id: entry.id,
    lang: entry.lang,
    format: entry.format,
    eventType: entry.eventType,
    subType: entry.subType,
    phase: entry.phase,
    pressure: entry.pressure,
    tone: entry.tone,
    cooldownGroup: entry.cooldownGroup,
    available,
    clips: finalClips,
  };
});

const manifest = {
  version: 2,
  audioFormat: 'mp3',
  targetBitrateKbps: 48,
  channels: 1,
  sampleRateHz: 24000,
  totalScripts: runtimeEntries.length,
  totalClips: seenFiles.size,
  availableScripts: counts.en.availableScripts + counts.hi.availableScripts,
  availableClips: counts.en.availableClips + counts.hi.availableClips,
  counts,
  entries: runtimeEntries,
};

const outFull = path.resolve(OUT_MANIFEST);
fs.mkdirSync(path.dirname(outFull), { recursive: true });
fs.writeFileSync(outFull, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

console.log(
  `Built ${OUT_MANIFEST}: ${manifest.totalScripts} scripts (${counts.en.scripts} EN, ${counts.hi.scripts} HI), ` +
    `${manifest.totalClips} clip entries | Bundled playable right now: ${manifest.availableScripts} scripts ` +
    `(${counts.en.availableScripts} EN, ${counts.hi.availableScripts} HI). Transcripts stripped.`
);
