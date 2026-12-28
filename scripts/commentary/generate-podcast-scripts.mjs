import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

/**
 * Fast, batched LLM generator for authentic TV-broadcast & podcast-style
 * 2-4 turn commentary scripts between Nitin (lead) and Jocelyn (analyst).
 * Uses gemini-helium with minimal thinking and strict EN/Devanagari-HI rules.
 *
 * Outputs:
 *   scripts/commentary/source/en_podcast_part3.json
 *   scripts/commentary/source/hi_podcast_part3.json
 */

const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey) {
  console.error('Missing GEMINI_API_KEY in environment.');
  process.exit(1);
}

const ai = new GoogleGenAI({
  apiKey,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const HAS_DEVANAGARI = /[\u0900-\u097F]/;
const HAS_LATIN = /[A-Za-z]/;
const BANNED_VISUAL_TOKENS = /\b(RRR|CRR|kph|LBW)\b/;

const PRE_MATCH_CUES = [
  {
    eventType: 'pre_match',
    subType: 'stadium_opening',
    phase: ['powerplay'],
    pressure: ['low', 'medium'],
    tone: 'excited',
    prefix: 'pre',
    startingLeadOnly: true,
    desc: 'Pre-match stadium broadcast open: atmosphere, floodlights or sunshine, crowd buzz, setting up the contest without naming any specific players or teams.',
  },
  {
    eventType: 'pre_match',
    subType: 'pitch_report',
    phase: ['powerplay'],
    pressure: ['low', 'medium'],
    tone: 'focused',
    prefix: 'pre',
    startingLeadOnly: true,
    desc: 'Pre-match pitch inspection: grass cover, pace vs spin bounce, overhead conditions, whether captains want to bat or bowl first.',
  },
  {
    eventType: 'pre_match',
    subType: 'squad_intro',
    phase: ['powerplay'],
    pressure: ['low', 'medium'],
    tone: 'focused',
    prefix: 'pre',
    startingLeadOnly: true,
    desc: 'Pre-match team combination & balance check: batting depth, death-bowling options, and key tactical matchups before ball one.',
  },
  {
    eventType: 'pre_match',
    subType: 'team_walkout',
    phase: ['powerplay'],
    pressure: ['medium', 'high'],
    tone: 'excited',
    prefix: 'pre',
    startingLeadOnly: true,
    desc: 'Fielding side marching out onto the turf into their huddle as the stadium roars before the first ball.',
  },
  {
    eventType: 'pre_match',
    subType: 'batsman_walkout',
    phase: ['powerplay'],
    pressure: ['medium', 'high'],
    tone: 'focused',
    prefix: 'pre',
    startingLeadOnly: true,
    desc: 'Opening batters walking down the steps to the middle, taking guard, and soaking in the early new-ball test.',
  },
  {
    eventType: 'pre_match',
    subType: 'practice_intro',
    phase: ['any'],
    pressure: ['low'],
    tone: 'calm',
    prefix: 'pre',
    startingLeadOnly: true,
    desc: 'Warm welcome to open nets and practice session: focusing on timing, watching seam movement early, and finding rhythm.',
  },
];

const BETWEEN_BALL_TOPICS = [
  {
    eventType: 'between_ball',
    subType: 'bowler_spell',
    phase: ['powerplay', 'middle', 'death'],
    pressure: ['medium', 'high'],
    tone: 'focused',
    prefix: 'btb',
    desc: 'Podcast-style tactical chat on bowler rhythm, seam/spin adjustments, wrist position, and setting up the batter.',
  },
  {
    eventType: 'between_ball',
    subType: 'batter_form',
    phase: ['middle', 'death'],
    pressure: ['low', 'medium', 'high'],
    tone: 'calm',
    prefix: 'btb',
    desc: 'Banter analysing how settled batters look at the crease, footwork clarity, picking length early, and rotating strike.',
  },
  {
    eventType: 'between_ball',
    subType: 'momentum_shift',
    phase: ['middle', 'death'],
    pressure: ['high', 'clutch'],
    tone: 'excited',
    prefix: 'btb',
    desc: 'Lively broadcast exchange about momentum swinging over recent overs and how captains respond tactically.',
  },
  {
    eventType: 'between_ball',
    subType: 'field_restrictions',
    phase: ['powerplay', 'middle'],
    pressure: ['medium', 'high'],
    tone: 'focused',
    prefix: 'btb',
    desc: 'Analysing captaincy & field placements: gaps in the ring, deeper boundary protection, inviting risky shots.',
  },
  {
    eventType: 'between_ball',
    subType: 'powerplay_tactics',
    phase: ['powerplay'],
    pressure: ['low', 'medium', 'high'],
    tone: 'focused',
    prefix: 'btb',
    desc: 'Making fielding restrictions count — balancing clean hitting with protecting early wickets against the new ball.',
  },
  {
    eventType: 'between_ball',
    subType: 'partnership',
    phase: ['middle'],
    pressure: ['low', 'medium', 'high'],
    tone: 'calm',
    prefix: 'btb',
    desc: 'Warm conversational appreciation of how two batters complement each other, running hard and communicating well.',
  },
  {
    eventType: 'between_ball',
    subType: 'chase_equation',
    phase: ['middle', 'death'],
    pressure: ['high', 'clutch'],
    tone: 'focused',
    prefix: 'btb',
    desc: 'Tense run-chase breakdown: balancing risk against required rate, targeting matchups, keeping cool heads.',
  },
  {
    eventType: 'between_ball',
    subType: 'final_overs',
    phase: ['death'],
    pressure: ['high', 'clutch'],
    tone: 'climactic',
    prefix: 'btb',
    desc: 'High-stakes death-overs podcast analysis: wide yorkers vs slower cutters into the pitch, deep fielders on the rope.',
  },
  {
    eventType: 'between_ball',
    subType: 'drinks_break',
    phase: ['middle'],
    pressure: ['low', 'medium'],
    tone: 'calm',
    prefix: 'btb',
    desc: 'Relaxed mid-innings drinks-break reflection: summing up the contest so far, dressing room messages, what comes next.',
  },
  {
    eventType: 'between_ball',
    subType: 'over_review',
    phase: ['any'],
    pressure: ['low', 'medium', 'high'],
    tone: 'focused',
    prefix: 'btb',
    desc: 'End-of-over debrief: what worked in that six-ball battle, where the next over might turn, sharp analytical take.',
  },
];

const EXTRAS_PODCAST = [
  {
    eventType: 'over_complete',
    subType: 'generic',
    phase: ['middle', 'death'],
    pressure: ['medium', 'high'],
    tone: 'focused',
    prefix: 'extp',
    desc: 'End of a gripping over where the tactical battle sharpened — 3 turns of rich Nitin & Jocelyn wrap-up and lookahead.',
  },
  {
    eventType: 'situation',
    subType: 'balanced',
    phase: ['middle'],
    pressure: ['medium'],
    tone: 'calm',
    prefix: 'extp',
    desc: 'Middle-overs match-situation chat with friendly disagreement/banter between Nitin and Jocelyn on who holds the slight edge.',
  },
  {
    eventType: 'innings_break',
    subType: 'generic',
    phase: ['death'],
    pressure: ['medium', 'high'],
    tone: 'focused',
    prefix: 'extp',
    desc: 'Mid-match innings break panel discussion: weighing whether the total on the board is par, chaseable, or tough to defend.',
  },
];

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          variant: { type: 'integer' },
          turns: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                speaker: { type: 'string', enum: ['lead', 'analyst'] },
                text: { type: 'string' },
              },
              required: ['speaker', 'text'],
            },
          },
        },
        required: ['variant', 'turns'],
      },
    },
  },
  required: ['items'],
};

function sanitizeText(raw, lang) {
  let t = String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/^(Nitin|Jocelyn|Lead|Analyst)\s*:\s*/i, '')
    .trim();
  if (lang === 'en') {
    t = t
      .replace(/\bRRR\b/g, 'required rate')
      .replace(/\bCRR\b/g, 'current run rate')
      .replace(/\bkph\b/gi, 'kilometres an hour')
      .replace(/\bLBW\b/g, 'L B W');
  } else {
    t = t
      .replace(/RRR/g, 'ज़रूरी रन रेट')
      .replace(/CRR/g, 'मौजूदा रन रेट')
      .replace(/kph/gi, 'किलोमीटर प्रति घंटा')
      .replace(/LBW/g, 'एल बी डब्ल्यू');
  }
  return t;
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms (${label})`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function generateVariantsForSpec(lang, spec, count = 2) {
  const isHindi = lang === 'hi';
  const langRules = isHindi
    ? `LANGUAGE: 100% natural broadcast Hindi strictly in Devanagari script ONLY (NO English/Latin letters at all — write क्रिकेट, ओवर, यॉर्कर, पावरप्ले, एल बी डब्ल्यू in Devanagari). Never use abbreviations like RRR/CRR/kph/LBW.`
    : `LANGUAGE: 100% natural Commonwealth TV cricket broadcast English. Zero Devanagari. Never use abbreviations like RRR/CRR/kph/LBW (spell out "required rate", "L B W", etc.).`;

  const prompt = `Write ${count} distinct 3-turn podcast-style cricket broadcast conversations between:
- Nitin ("lead"): warm, vivid play-by-play host who sets the scene, asks sharp questions, and reacts naturally.
- Jocelyn ("analyst"): sharp tactician analysing pitch behavior, bowling angles, batter footwork, and field settings, who agrees, expands, or gently disagrees with friendly banter.

Topic: eventType="${spec.eventType}", subType="${spec.subType}" — ${spec.desc}

Rules:
1. Exactly 3 conversational turns per variant. ${spec.startingLeadOnly ? 'Start with "lead".' : 'One variant may start with "analyst" making an unsolicited observation!'}
2. Sound like real TV cricket banter/podcast flow — natural phrases ("Hold on, look at...", "Spot on...", "अरे एक सेकंड...", "बिल्कुल सही..."), 10–22 words per turn. Never robotic Q&A.
3. UNIVERSAL MATCH REUSE: Do NOT invent player names, city/stadium names, or specific scores. Speak universally ("the batter", "this opening pair", "the captain", "the surface", "this chase").
4. ${langRules}
5. Never put speaker prefixes ("Nitin:", "Lead:") inside "text".`;

  const res = await withTimeout(
    ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: prompt,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: RESPONSE_SCHEMA,
      },
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
    }),
    25_000,
    `${lang}/${spec.eventType}/${spec.subType}`
  );

  const textOut =
    (typeof res.output_text === 'string' ? res.output_text : '') ||
    (res.outputs || []).find((o) => o.type === 'text')?.text ||
    '';
  if (!textOut.trim()) throw new Error(`Empty response for ${lang}/${spec.eventType}/${spec.subType}`);
  const parsed = JSON.parse(textOut.trim());
  const items = Array.isArray(parsed.items) ? parsed.items : [];

  const valid = [];
  for (const item of items) {
    const rawTurns = Array.isArray(item.turns) ? item.turns : [];
    const turns = rawTurns
      .slice(0, 4)
      .map((t) => ({
        speaker: t.speaker === 'analyst' ? 'analyst' : 'lead',
        text: sanitizeText(t.text, lang),
      }))
      .filter((t) => t.text.length >= 12);

    if (turns.length < 2) continue;
    if (lang === 'en' && turns.some((t) => HAS_DEVANAGARI.test(t.text))) continue;
    if (lang === 'hi' && turns.some((t) => !HAS_DEVANAGARI.test(t.text) || HAS_LATIN.test(t.text))) continue;
    if (turns.some((t) => BANNED_VISUAL_TOKENS.test(t.text))) continue;
    valid.push(turns);
  }
  return valid;
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function buildLanguagePack(lang, fillOnly) {
  const outPath = path.resolve(`scripts/commentary/source/${lang}_podcast_part3.json`);
  const existing =
    fillOnly && fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : [];
  const existingByKey = new Map();
  for (const e of existing) {
    const key = `${e.eventType}:${e.subType}`;
    const arr = existingByKey.get(key) || [];
    arr.push(e);
    existingByKey.set(key, arr);
  }

  const allSpecs = [...PRE_MATCH_CUES, ...BETWEEN_BALL_TOPICS, ...EXTRAS_PODCAST];
  const pendingSpecs = allSpecs.filter((spec) => {
    const key = `${spec.eventType}:${spec.subType}`;
    return (existingByKey.get(key)?.length ?? 0) < 2;
  });

  if (pendingSpecs.length === 0) {
    console.log(`[${lang}] All ${allSpecs.length} topic groups already have 2 scripts.`);
    return existing;
  }

  console.log(`Generating [${lang}] ${pendingSpecs.length} remaining topic groups (concurrency=2)...`);
  const generated = await runPool(pendingSpecs, 2, async (spec) => {
    const key = `${spec.eventType}:${spec.subType}`;
    const needed = 2 - (existingByKey.get(key)?.length ?? 0);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const variants = await generateVariantsForSpec(lang, spec, needed);
        if (variants.length > 0) {
          console.log(`  OK ${lang}/${spec.eventType}/${spec.subType}: +${Math.min(needed, variants.length)} scripts`);
          return { spec, variants: variants.slice(0, needed) };
        }
      } catch (e) {
        console.warn(`  Retry ${lang}/${spec.eventType}/${spec.subType}: ${String(e?.message || e).slice(0, 90)}`);
      }
      await new Promise((r) => setTimeout(r, 600));
    }
    return { spec, variants: [] };
  });

  const counters = { pre: 1, btb: 1, extp: 1 };
  const mergedTurns = new Map();
  for (const e of existing) {
    const key = `${e.eventType}:${e.subType}`;
    const list = mergedTurns.get(key) || [];
    list.push(e.clips.map((c) => ({ speaker: c.speaker, text: c.text })));
    mergedTurns.set(key, list);
  }
  for (const { spec, variants } of generated) {
    const key = `${spec.eventType}:${spec.subType}`;
    const list = mergedTurns.get(key) || [];
    for (const v of variants) {
      if (list.length < 2) list.push(v);
    }
    mergedTurns.set(key, list);
  }

  const entries = [];
  for (const spec of allSpecs) {
    const key = `${spec.eventType}:${spec.subType}`;
    const list = mergedTurns.get(key) || [];
    for (const turns of list) {
      const num = String(counters[spec.prefix]++).padStart(2, '0');
      const shortId = `${spec.prefix}_pod_${num}`;
      const id = `${lang}_${shortId}`;
      entries.push({
        id,
        lang,
        format: 'podcast',
        eventType: spec.eventType,
        subType: spec.subType,
        phase: spec.phase,
        pressure: spec.pressure,
        tone: spec.tone,
        cooldownGroup: `pod_${spec.eventType}_${spec.subType}_${num}`,
        clips: turns.map((t, idx) => ({
          speaker: t.speaker,
          file: `${lang}/${shortId}_${String.fromCharCode(97 + idx)}.mp3`,
          text: t.text,
        })),
      });
    }
  }
  return entries;
}

const langArg = process.argv.includes('--lang')
  ? process.argv[process.argv.indexOf('--lang') + 1]
  : 'all';
const fillOnly = process.argv.includes('--fill');
const langs = langArg === 'en' ? ['en'] : langArg === 'hi' ? ['hi'] : ['en', 'hi'];

for (const lang of langs) {
  const t0 = Date.now();
  const entries = await buildLanguagePack(lang, fillOnly);
  const outPath = path.resolve(`scripts/commentary/source/${lang}_podcast_part3.json`);
  if (entries.length === 0) {
    console.warn(`Skipping write for ${lang}: 0 entries generated`);
    continue;
  }
  fs.writeFileSync(outPath, `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
  console.log(`Wrote ${entries.length} podcast scripts in ${Math.round((Date.now() - t0) / 1000)}s -> ${outPath}`);
}
