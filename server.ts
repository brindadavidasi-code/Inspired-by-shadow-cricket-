import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_ANALYST_VOICE,
  DEFAULT_LEAD_VOICE,
  resolveVerifiedLlmModel,
  resolveVerifiedTtsMultiModel,
  resolveVerifiedTtsSoloModel,
  resolveVerifiedVoice,
} from './src/game/commentary/commentaryConfig';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Officially verified Google-native Gemini models & prebuilt voices (server-side only)
const COMMENTARY_LLM_MODEL = resolveVerifiedLlmModel(process.env.COMMENTARY_LLM_MODEL);
const COMMENTARY_TTS_SOLO_MODEL = resolveVerifiedTtsSoloModel(process.env.COMMENTARY_TTS_SOLO_MODEL);
const COMMENTARY_TTS_MULTI_MODEL = resolveVerifiedTtsMultiModel(process.env.COMMENTARY_TTS_MULTI_MODEL);
const COMMENTARY_VOICE_LEAD = resolveVerifiedVoice(process.env.COMMENTARY_VOICE_LEAD, DEFAULT_LEAD_VOICE);
const COMMENTARY_VOICE_ANALYST = resolveVerifiedVoice(
  process.env.COMMENTARY_VOICE_ANALYST,
  DEFAULT_ANALYST_VOICE
);
const GEMINI_PCM_SAMPLE_RATE = 24_000;
const HAS_DEVANAGARI = /[\u0900-\u097F]/;
const LLM_CALL_TIMEOUT_MS = 6_000;
const TTS_CALL_TIMEOUT_MS = 3_500;
const TTS_QUOTA_COOLDOWN_MS = 30 * 60_000;
const TTS_TIMEOUT_COOLDOWN_MS = 10 * 60_000;
const LLM_QUOTA_COOLDOWN_MS = 2 * 60_000;
const LLM_TIMEOUT_COOLDOWN_MS = 60_000;

function parseNonNegativeIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.floor(parsed);
}

// Live Gemini commentary is disabled by default for offline studio production releases.
// Set non-zero caps AND GEMINI_API_KEY only if explicitly opting back in for private testing.
const DAILY_LLM_LIMIT = parseNonNegativeIntEnv('COMMENTARY_DAILY_LLM_LIMIT', 0);
const DAILY_TTS_LIMIT = parseNonNegativeIntEnv('COMMENTARY_DAILY_TTS_LIMIT', 0);

let dailyBucketDay = new Date().toISOString().slice(0, 10);
let dailyLlmCount = 0;
let dailyTtsCount = 0;

function consumeDailyQuota(kind: 'llm' | 'tts'): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== dailyBucketDay) {
    dailyBucketDay = today;
    dailyLlmCount = 0;
    dailyTtsCount = 0;
  }
  if (kind === 'llm') {
    if (dailyLlmCount >= DAILY_LLM_LIMIT) return false;
    dailyLlmCount += 1;
    return true;
  }
  if (dailyTtsCount >= DAILY_TTS_LIMIT) return false;
  dailyTtsCount += 1;
  return true;
}

let ttsBlockedUntilMs = 0;
let llmBlockedUntilMs = 0;

function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; message?: unknown };
  if (e.status === 429) return true;
  return typeof e.message === 'string' && (e.message.includes('429') || e.message.toLowerCase().includes('rate limit') || e.message.includes('RESOURCE_EXHAUSTED'));
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label}_TIMEOUT`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const ALLOWED_EMOTIONS = new Set(['neutral', 'calm', 'focused', 'excited', 'climactic']);
const DEFAULT_ORIGINS = new Set([
  'https://localhost',
  'capacitor://localhost',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]);

function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>(DEFAULT_ORIGINS);
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  const extra = process.env.ALLOWED_ORIGINS?.trim();
  if (extra) {
    for (const part of extra.split(',')) {
      const cleaned = part.trim().replace(/\/+$/, '');
      if (cleaned) origins.add(cleaned);
    }
  }
  return origins;
}

const allowedOrigins = buildAllowedOrigins();

function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  return allowedOrigins.has(origin.replace(/\/+$/, ''));
}

// Bounded in-memory sliding-window rate limiter per IP
interface RateBucket {
  count: number;
  resetAtMs: number;
}

function createRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, RateBucket>();
  let lastPrune = Date.now();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (now - lastPrune > windowMs * 2 || buckets.size > 2_000) {
      for (const [k, v] of buckets.entries()) {
        if (now >= v.resetAtMs) buckets.delete(k);
      }
      lastPrune = now;
    }

    const ip = req.ip || req.socket.remoteAddress || 'unknown';

    const existing = buckets.get(ip);
    if (!existing || now >= existing.resetAtMs) {
      buckets.set(ip, { count: 1, resetAtMs: now + windowMs });
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      res.status(429).json({ error: 'Rate limit exceeded' });
      return;
    }

    existing.count += 1;
    next();
  };
}

function getEnvTrimmed(name: string): string {
  const v = process.env[name];
  return typeof v === 'string' ? v.trim() : '';
}

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

function clampInt(value: unknown, min: number, max: number, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

interface SanitizedGenerateBody {
  language: 'en' | 'hi';
  eventType: string;
  subType?: string;
  category?: string;
  topic?: string;
  conversationStyle?: string;
  startingSpeaker?: 'lead' | 'analyst';
  targetTurns: number;
  preferPair: boolean;
  includeScore: boolean;
  avoidPlayerNames: string[];
  ballSeq: number;
  context: {
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    maxOvers: number;
    targetRuns: number | null;
    strikerName: string;
    strikerRuns: number;
    strikerBalls: number;
    nonStrikerName: string;
    nonStrikerRuns: number;
    nonStrikerBalls: number;
    bowlerName: string;
    bowlerStyle: string;
    bowlerOvers: string;
    bowlerRunsConceded: number;
    bowlerWickets: number;
    fieldPreset: string;
    momentum: string;
    overHistorySummary: string;
    partnershipRuns: number;
    partnershipBalls: number;
    consecutiveDots: number;
    recentWicketsIn12Balls: number;
    isPowerplay: boolean;
    isSuperOver: boolean;
    inningsNum: number;
  };
  recentTurns: Array<{ speaker: 'lead' | 'analyst'; eventType: string; summary: string }>;
}

interface SanitizedTtsBody {
  language: 'en' | 'hi';
  tone: 'neutral' | 'calm' | 'focused' | 'excited' | 'climactic';
  turns: Array<{ speaker: 'lead' | 'analyst'; text: string }>;
}

function validateGenerateBody(raw: unknown): SanitizedGenerateBody | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;
  const language = body.language === 'hi' ? 'hi' : body.language === 'en' ? 'en' : null;
  if (!language) return null;

  const eventType = clampString(body.eventType, 40);
  if (!eventType || !/^[a-z0-9_]+$/i.test(eventType)) return null;

  const subTypeRaw = clampString(body.subType, 40);
  const subType = subTypeRaw && /^[a-z0-9_]+$/i.test(subTypeRaw) ? subTypeRaw : undefined;

  const category = clampString(body.category, 32) || undefined;
  const topic = clampString(body.topic, 32) || undefined;
  const conversationStyle = clampString(body.conversationStyle, 32) || undefined;
  const startingSpeaker = body.startingSpeaker === 'analyst' ? 'analyst' : 'lead';
  const targetTurns = clampInt(
    body.targetTurns,
    1,
    4,
    body.preferPair ? 2 : 1
  );
  const includeScore = body.includeScore !== false;
  const avoidPlayerNames = Array.isArray(body.avoidPlayerNames)
    ? body.avoidPlayerNames
        .slice(0, 4)
        .map((n) => clampString(n, 40))
        .filter(Boolean)
    : [];

  if (!body.context || typeof body.context !== 'object') return null;
  const c = body.context as Record<string, unknown>;

  const rawTurns = Array.isArray(body.recentTurns) ? body.recentTurns.slice(-8) : [];
  const recentTurns = rawTurns
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      speaker: item.speaker === 'analyst' ? ('analyst' as const) : ('lead' as const),
      eventType: clampString(item.eventType, 32, 'runs'),
      summary: clampString(item.summary, 96),
    }));

  const targetRuns =
    typeof c.targetRuns === 'number' && Number.isFinite(c.targetRuns)
      ? clampInt(c.targetRuns, 1, 1000, 1)
      : null;

  const rawOverHistory = Array.isArray(c.overHistory) ? c.overHistory.slice(-4) : [];
  const overHistorySummary = rawOverHistory
    .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
    .map((o) => {
      const ov = clampInt(o.overNumber, 1, 50, 1);
      const r = clampInt(o.runs, 0, 40, 0);
      const w = clampInt(o.wickets, 0, 6, 0);
      const bn = clampString(o.bowlerName, 30, 'Bowler');
      return `Ov${ov}:${r}/${w}(${bn})`;
    })
    .join(', ');

  return {
    language,
    eventType,
    subType,
    category,
    topic,
    conversationStyle,
    startingSpeaker,
    targetTurns,
    preferPair: Boolean(body.preferPair),
    includeScore,
    avoidPlayerNames,
    ballSeq: clampInt(body.ballSeq, 0, 10_000, 0),
    context: {
      battingTeam: clampString(c.battingTeam, 40, 'Batting XI'),
      bowlingTeam: clampString(c.bowlingTeam, 40, 'Bowling XI'),
      runs: clampInt(c.runs, 0, 1000, 0),
      wickets: clampInt(c.wickets, 0, 10, 0),
      legalBalls: clampInt(c.legalBalls, 0, 600, 0),
      maxOvers: clampInt(c.maxOvers, 1, 50, 20),
      targetRuns,
      strikerName: clampString(c.strikerName, 40, 'Striker'),
      strikerRuns: clampInt(c.strikerRuns, 0, 500, 0),
      strikerBalls: clampInt(c.strikerBalls, 0, 350, 0),
      nonStrikerName: clampString(c.nonStrikerName, 40, 'Partner'),
      nonStrikerRuns: clampInt(c.nonStrikerRuns, 0, 500, 0),
      nonStrikerBalls: clampInt(c.nonStrikerBalls, 0, 350, 0),
      bowlerName: clampString(c.bowlerName, 40, 'Bowler'),
      bowlerStyle: clampString(c.bowlerStyle, 24, 'fast'),
      bowlerOvers: clampString(c.bowlerOvers, 10, '0.0'),
      bowlerRunsConceded: clampInt(c.bowlerRunsConceded, 0, 300, 0),
      bowlerWickets: clampInt(c.bowlerWickets, 0, 10, 0),
      fieldPreset: clampString(c.fieldPreset, 24, 'balanced'),
      momentum: clampString(c.momentum, 24, 'balanced'),
      overHistorySummary,
      partnershipRuns: clampInt(c.partnershipRuns, 0, 600, 0),
      partnershipBalls: clampInt(c.partnershipBalls, 0, 400, 0),
      consecutiveDots: clampInt(c.consecutiveDots, 0, 60, 0),
      recentWicketsIn12Balls: clampInt(c.recentWicketsIn12Balls, 0, 10, 0),
      isPowerplay: Boolean(c.isPowerplay),
      isSuperOver: Boolean(c.isSuperOver),
      inningsNum: c.inningsNum === 2 ? 2 : 1,
    },
    recentTurns,
  };
}

function validateTtsBody(raw: unknown): SanitizedTtsBody | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;
  const language = body.language === 'hi' ? 'hi' : body.language === 'en' ? 'en' : null;
  if (!language) return null;

  const toneRaw = typeof body.tone === 'string' ? body.tone.trim() : 'neutral';
  const tone = ALLOWED_EMOTIONS.has(toneRaw)
    ? (toneRaw as SanitizedTtsBody['tone'])
    : 'neutral';

  if (!Array.isArray(body.turns) || body.turns.length === 0) return null;
  const turns: SanitizedTtsBody['turns'] = [];
  for (const item of body.turns.slice(0, 4)) {
    if (!item || typeof item !== 'object') return null;
    const t = item as Record<string, unknown>;
    const speaker = t.speaker === 'analyst' ? 'analyst' : 'lead';
    const text = clampString(t.text, 280);
    if (!text) return null;

    // Enforce strict language purity before synthesizing speech
    if (language === 'en' && HAS_DEVANAGARI.test(text)) return null;
    if (language === 'hi' && !HAS_DEVANAGARI.test(text)) return null;
    turns.push({ speaker, text });
  }
  if (turns.length === 0) return null;
  return { language, tone, turns };
}

function styleForSpeakerTone(
  speaker: 'lead' | 'analyst',
  tone: SanitizedTtsBody['tone'],
  language: 'en' | 'hi'
): string {
  const langPrefix = language === 'hi' ? 'Hindi ' : '';
  const energy =
    tone === 'climactic'
      ? 'Thrilling, high-energy'
      : tone === 'excited'
        ? 'Excited, sharp'
        : tone === 'calm'
          ? 'Calm, composed'
          : tone === 'focused'
            ? 'Focused, crisp'
            : 'Natural, lively';
  if (speaker === 'analyst') {
    return `${energy} ${langPrefix}cricket analyst responding perceptively to the lead commentator`;
  }
  return `${energy} ${langPrefix}live cricket play-by-play lead commentator`;
}

const DIALOGUE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    turns: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          speaker: { type: 'string', enum: ['lead', 'analyst'] },
          text: { type: 'string' },
          emotion: {
            type: 'string',
            enum: ['neutral', 'calm', 'focused', 'excited', 'climactic'],
          },
          delayMs: { type: 'integer' },
        },
        required: ['speaker', 'text'],
      },
    },
  },
  required: ['turns'],
} as const;

// Module-scope shared Gemini clients (audioAi requires v1beta for Gemini 3.8 TTS)
let geminiClient: GoogleGenAI | null = null;
let audioAiClient: GoogleGenAI | null = null;
let cachedGeminiKey = '';

async function ensureGeminiClients(): Promise<{ ai: GoogleGenAI; audioAi: GoogleGenAI } | null> {
  if (DAILY_LLM_LIMIT <= 0 && DAILY_TTS_LIMIT <= 0) return null;
  const apiKey = getEnvTrimmed('GEMINI_API_KEY');
  if (!apiKey) return null;
  if (!geminiClient || !audioAiClient || cachedGeminiKey !== apiKey) {
    const { GoogleGenAI: GoogleGenAICtor } = await import('@google/genai');
    geminiClient = new GoogleGenAICtor({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    audioAiClient = new GoogleGenAICtor({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedGeminiKey = apiKey;
  }
  return { ai: geminiClient, audioAi: audioAiClient };
}

function buildSystemInstruction(req: SanitizedGenerateBody): string {
  const langRule =
    req.language === 'hi'
      ? 'Respond strictly in natural spoken Hindi using Devanagari script only. Never write English words in Latin script or Hinglish.'
      : 'Respond strictly in natural television cricket broadcast English. Never include Hindi or Devanagari script.';

  const count = req.targetTurns;
  const styleDesc =
    req.conversationStyle === 'disagreement'
      ? 'Have Nitin ("lead") and Jocelyn ("analyst") politely disagree or debate tactics naturally across turns.'
      : req.conversationStyle === 'extended_discussion'
        ? 'Build a fluid multi-turn television broadcast exchange that flows smoothly across turns with follow-ups and callbacks.'
        : req.conversationStyle === 'solo_analyst'
          ? 'Return 1 insightful spontaneous tactical observation from Jocelyn ("analyst").'
          : req.conversationStyle === 'followup'
            ? `Continue the ongoing commentary thread smoothly starting with "${req.startingSpeaker}", adding tactical or situational depth.`
            : count >= 2
              ? `Return ${count} natural conversational turns starting with "${req.startingSpeaker}". Do not fall into robotic Q&A loops.`
              : `Return 1 crisp spoken turn from "${req.startingSpeaker}".`;

  const scoreRule = req.includeScore
    ? 'You may mention the score naturally if relevant.'
    : 'Do NOT repeat the team score — it was just announced recently.';

  const nameRule =
    req.avoidPlayerNames.length > 0
      ? `Avoid repeating these names too often (use pronouns or roles instead): ${req.avoidPlayerNames.join(', ')}.`
      : 'Use player names sparingly and naturally rather than repeating them every line.';

  return [
    'You are Nitin ("lead" commentator — warm, energetic, authoritative storyteller) and Jocelyn ("analyst" — sharp, observant tactician analyzing bowling variations, technique, partnerships, and match momentum) on a live professional cricket TV broadcast.',
    'Commentary must feel like an ongoing live conversation between colleagues, NEVER isolated robotic sentences or generic AI clichés.',
    'STRICT FACTUALITY RULE: Use ONLY facts provided in the prompt. Never invent injuries, weather, dropped catches, unverified stats, or specific fielder placements beyond the given field setting.',
    'Never read abbreviations like RRR, CRR, kph, or LBW as raw acronyms; speak naturally.',
    'Keep each turn 7 to 24 words, spoken naturally with contractions and varied openings.',
    langRule,
    styleDesc,
    scoreRule,
    nameRule,
    'Avoid repeating phrasing or ideas already covered in recentTurns.',
  ].join(' ');
}

function buildMatchPrompt(req: SanitizedGenerateBody): string {
  const { context: c } = req;
  const overs = `${Math.floor(c.legalBalls / 6)}.${c.legalBalls % 6}`;
  const ballsLeft = Math.max(0, c.maxOvers * 6 - c.legalBalls);
  const chaseLine =
    c.targetRuns !== null
      ? `Chasing ${c.targetRuns}, needs ${Math.max(0, c.targetRuns - c.runs)} off ${ballsLeft} balls.`
      : `First innings (${c.maxOvers} overs).`;
  const recent =
    req.recentTurns.length > 0
      ? req.recentTurns
          .map((t) => `${t.speaker === 'analyst' ? 'Jocelyn' : 'Nitin'}(${t.eventType}): ${t.summary}`)
          .join(' | ')
      : 'none';

  return [
    `Event: ${req.eventType}${req.subType ? ` (${req.subType})` : ''} | Category: ${req.category ?? 'live_ball'} | Topic: ${req.topic ?? 'ball_action'}`,
    `Conversation Goal: ${req.conversationStyle ?? (req.preferPair ? 'short_exchange' : 'solo_lead')} (${req.targetTurns} turns, start=${req.startingSpeaker})`,
    `Language: ${req.language === 'hi' ? 'Hindi (Devanagari)' : 'English'}`,
    `Innings: ${c.inningsNum}${c.isSuperOver ? ' (Super Over)' : ''}${c.isPowerplay ? ' (Powerplay)' : ''} | Field Preset: ${c.fieldPreset} | Momentum: ${c.momentum}`,
    `Score: ${c.battingTeam} ${c.runs}/${c.wickets} in ${overs} overs vs ${c.bowlingTeam}. ${chaseLine}`,
    `Striker: ${c.strikerName} (${c.strikerRuns} off ${c.strikerBalls}), Non-Striker: ${c.nonStrikerName} (${c.nonStrikerRuns} off ${c.nonStrikerBalls})`,
    `Bowler: ${c.bowlerName} (${c.bowlerStyle}, figures ${c.bowlerWickets}-${c.bowlerRunsConceded} in ${c.bowlerOvers} overs)`,
    `Partnership: ${c.partnershipRuns} off ${c.partnershipBalls} balls. Consecutive dots: ${c.consecutiveDots}. Recent wickets (12 balls): ${c.recentWicketsIn12Balls}.`,
    c.overHistorySummary ? `Recent Overs: ${c.overHistorySummary}` : '',
    `Recent Broadcast History (do NOT repeat): ${recent}`,
  ]
    .filter(Boolean)
    .join('\n');
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Scoped CORS for browser dev and Capacitor Android APK origins
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && isOriginAllowed(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else if (origin && !isOriginAllowed(origin)) {
      res.status(403).json({ error: 'Origin not allowed' });
      return;
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '32kb' }));

  const healthLimiter = createRateLimiter(60, 60_000);
  const generateLimiter = createRateLimiter(45, 60_000);
  const ttsLimiter = createRateLimiter(60, 60_000);

  app.get('/api/commentary/health', healthLimiter, (_req: Request, res: Response) => {
    const liveEnabled = DAILY_LLM_LIMIT > 0 || DAILY_TTS_LIMIT > 0;
    const configured = liveEnabled && Boolean(getEnvTrimmed('GEMINI_API_KEY'));
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const llmUsed = today === dailyBucketDay ? dailyLlmCount : 0;
    const ttsUsed = today === dailyBucketDay ? dailyTtsCount : 0;
    const llmHealthy = configured && DAILY_LLM_LIMIT > 0 && now >= llmBlockedUntilMs && llmUsed < DAILY_LLM_LIMIT;
    const ttsHealthy = configured && DAILY_TTS_LIMIT > 0 && now >= ttsBlockedUntilMs && ttsUsed < DAILY_TTS_LIMIT;
    res.json({
      ok: true,
      provider: liveEnabled ? 'gemini' : 'offline_studio',
      llmConfigured: llmHealthy,
      ttsConfigured: ttsHealthy,
      llmModel: COMMENTARY_LLM_MODEL,
      ttsSoloModel: COMMENTARY_TTS_SOLO_MODEL,
      ttsMultiModel: COMMENTARY_TTS_MULTI_MODEL,
      ttsStatus: !liveEnabled ? 'offline_studio' : !configured ? 'unconfigured' : ttsHealthy ? 'available' : 'studio_fallback',
    });
  });

  app.post('/api/commentary/generate', generateLimiter, async (req: Request, res: Response) => {
    if (DAILY_LLM_LIMIT <= 0) {
      res.status(429).json({ error: 'Live cloud commentary is disabled — using offline studio commentary' });
      return;
    }
    const clients = await ensureGeminiClients();
    if (!clients) {
      res.status(503).json({ error: 'Gemini commentary service not configured' });
      return;
    }

    if (Date.now() < llmBlockedUntilMs) {
      res.status(429).json({ error: 'Gemini commentary in cooldown — retry later' });
      return;
    }

    const sanitized = validateGenerateBody(req.body);
    if (!sanitized) {
      res.status(400).json({ error: 'Invalid commentary request payload' });
      return;
    }

    if (!consumeDailyQuota('llm')) {
      res.status(429).json({ error: 'Daily commentary cap reached — using studio commentary clips' });
      return;
    }

    try {
      const interaction = await withTimeout(
        clients.ai.interactions.create({
          model: COMMENTARY_LLM_MODEL,
        input: buildMatchPrompt(sanitized),
        system_instruction: buildSystemInstruction(sanitized),
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: DIALOGUE_RESPONSE_SCHEMA,
        },
          store: false,
        }),
        LLM_CALL_TIMEOUT_MS,
        'GEMINI_LLM'
      );

      const rawText = typeof interaction.output_text === 'string' ? interaction.output_text.trim() : '';
      if (!rawText) {
        res.status(502).json({ error: 'Empty commentary generation output' });
        return;
      }

      let parsed: { turns?: unknown };
      try {
        parsed = JSON.parse(rawText) as { turns?: unknown };
      } catch {
        res.status(502).json({ error: 'Malformed commentary generation JSON' });
        return;
      }

      if (!Array.isArray(parsed.turns) || parsed.turns.length === 0) {
        res.status(502).json({ error: 'No commentary turns returned' });
        return;
      }

      const validTurns: Array<{
        speaker: 'lead' | 'analyst';
        text: string;
        emotion?: string;
        delayMs?: number;
      }> = [];

      for (const item of parsed.turns.slice(0, 4)) {
        if (!item || typeof item !== 'object') continue;
        const turn = item as Record<string, unknown>;
        const speaker = turn.speaker === 'analyst' ? 'analyst' : 'lead';
        const text = clampString(turn.text, 240);
        if (!text) continue;

        if (sanitized.language === 'en' && HAS_DEVANAGARI.test(text)) {
          res.status(502).json({ error: 'Language purity violation' });
          return;
        }
        if (sanitized.language === 'hi' && !HAS_DEVANAGARI.test(text)) {
          res.status(502).json({ error: 'Language purity violation' });
          return;
        }

        const emotion =
          typeof turn.emotion === 'string' && ALLOWED_EMOTIONS.has(turn.emotion)
            ? turn.emotion
            : undefined;
        const delayMs = validTurns.length > 0 ? clampInt(turn.delayMs, 200, 750, 340) : 0;

        validTurns.push({ speaker, text, ...(emotion ? { emotion } : {}), delayMs });
      }

      if (validTurns.length === 0) {
        res.status(502).json({ error: 'No valid commentary turns generated' });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({ turns: validTurns });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isRateLimitError(err)) {
        llmBlockedUntilMs = Date.now() + LLM_QUOTA_COOLDOWN_MS;
        res.status(429).json({ error: 'Gemini commentary quota reached — retry later' });
        return;
      }
      if (msg.includes('GEMINI_LLM_TIMEOUT')) {
        llmBlockedUntilMs = Date.now() + LLM_TIMEOUT_COOLDOWN_MS;
        res.status(429).json({ error: 'Gemini commentary timed out — switching to studio clips' });
        return;
      }
      res.status(502).json({ error: 'Commentary generation failed' });
    }
  });

  // Google-native Gemini 3.8 TTS streaming PCM proxy (disabled by default in offline production mode)
  app.post('/api/commentary/tts', ttsLimiter, async (req: Request, res: Response) => {
    if (DAILY_TTS_LIMIT <= 0) {
      res.status(429).json({ error: 'Live cloud TTS is disabled — using offline studio commentary' });
      return;
    }
    const clients = await ensureGeminiClients();
    if (!clients) {
      res.status(503).json({ error: 'Gemini TTS service not configured' });
      return;
    }

    if (Date.now() < ttsBlockedUntilMs) {
      res.status(429).json({ error: 'Gemini TTS in cooldown — using studio commentary clips' });
      return;
    }

    const sanitized = validateTtsBody(req.body);
    if (!sanitized) {
      res.status(400).json({ error: 'Invalid TTS request payload' });
      return;
    }

    if (!consumeDailyQuota('tts')) {
      res.status(429).json({ error: 'Daily TTS cap reached — using studio commentary clips' });
      return;
    }

    const isMultiSpeaker = sanitized.turns.length >= 2;
    const model = isMultiSpeaker ? COMMENTARY_TTS_MULTI_MODEL : COMMENTARY_TTS_SOLO_MODEL;
    const locale = sanitized.language === 'hi' ? 'hi-IN' : 'en-IN';
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    try {
      const streamPromise = isMultiSpeaker
        ? clients.audioAi.interactions.create({
            model,
            input: sanitized.turns.map((turn) => {
              const label = turn.speaker === 'analyst' ? 'Analyst' : 'Lead';
              return {
                type: 'text' as const,
                text: `${label}: ${turn.text}`,
                annotations: [
                  {
                    type: 'speech_metadata' as const,
                    speaker: label,
                    style: styleForSpeakerTone(turn.speaker, sanitized.tone, sanitized.language),
                  },
                ],
              };
            }),
            response_format: { type: 'audio' as const },
            generation_config: {
              speech_config: {
                speakers: [
                  { speaker: 'Lead', voice: COMMENTARY_VOICE_LEAD },
                  { speaker: 'Analyst', voice: COMMENTARY_VOICE_ANALYST },
                ],
              },
            },
            stream: true,
            store: false,
          })
        : clients.audioAi.interactions.create({
            model,
            input: [
              {
                type: 'text' as const,
                text: sanitized.turns[0].text,
                annotations: [
                  {
                    type: 'speech_metadata' as const,
                    style: styleForSpeakerTone(
                      sanitized.turns[0].speaker,
                      sanitized.tone,
                      sanitized.language
                    ),
                  },
                ],
              },
            ],
            response_format: { type: 'audio' as const },
            generation_config: {
              speech_config: [
                {
                  language: locale,
                  voice:
                    sanitized.turns[0].speaker === 'analyst'
                      ? COMMENTARY_VOICE_ANALYST
                      : COMMENTARY_VOICE_LEAD,
                },
              ],
            },
            stream: true,
            store: false,
          });
      const stream = await withTimeout(streamPromise, TTS_CALL_TIMEOUT_MS, 'GEMINI_TTS');

      let wroteHeaders = false;
      let sentBytes = 0;

      for await (const event of stream) {
        if (clientClosed) break;
        if (event.event_type === 'step.delta' && event.delta?.type === 'audio' && event.delta?.data) {
          const pcm = Buffer.from(event.delta.data, 'base64');
          if (pcm.length === 0) continue;
          if (!wroteHeaders) {
            wroteHeaders = true;
            res.status(200);
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Audio-Sample-Rate', String(GEMINI_PCM_SAMPLE_RATE));
            res.setHeader('X-Audio-Encoding', 'pcm_s16le');
            res.setHeader('X-TTS-Model', model);
            if (typeof res.flushHeaders === 'function') res.flushHeaders();
          }
          res.write(pcm);
          sentBytes += pcm.length;
        }
      }

      if (!clientClosed) {
        if (!wroteHeaders || sentBytes === 0) {
          res.status(502).json({ error: 'Empty TTS audio stream' });
        } else {
          res.end();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isRateLimitError(err)) {
        ttsBlockedUntilMs = Date.now() + TTS_QUOTA_COOLDOWN_MS;
        if (!clientClosed && !res.headersSent) {
          res.status(429).json({ error: 'Gemini TTS quota reached — using studio commentary clips' });
        }
        return;
      }
      if (msg.includes('GEMINI_TTS_TIMEOUT')) {
        // @google/genai retries 429s internally for ~32s before throwing, so treat timeout as quota cooldown
        ttsBlockedUntilMs = Date.now() + TTS_TIMEOUT_COOLDOWN_MS;
        if (!clientClosed && !res.headersSent) {
          res.status(429).json({ error: 'Gemini TTS timed out — switching to studio commentary clips' });
        }
        return;
      }
      if (!clientClosed && !res.headersSent) {
        res.status(502).json({ error: 'Gemini TTS synthesis failed' });
      } else if (!clientClosed) {
        res.end();
      }
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const modeLabel = DAILY_LLM_LIMIT > 0 || DAILY_TTS_LIMIT > 0 ? 'gemini_opt_in' : 'offline_studio';
    console.log(
      `NextGen Cricket server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'prod' : 'dev'}, commentary=${modeLabel})`
    );
  });
}

void createApp();
