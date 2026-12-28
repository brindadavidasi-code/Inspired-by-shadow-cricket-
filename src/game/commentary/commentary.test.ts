import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { DeliverySpec, ShotOutcome } from '../types';
import { CommentaryClipSelector } from './commentaryClipSelector';
import {
  DEFAULT_ANALYST_VOICE,
  DEFAULT_COMMENTARY_LLM_MODEL,
  DEFAULT_COMMENTARY_TTS_MULTI_MODEL,
  DEFAULT_COMMENTARY_TTS_SOLO_MODEL,
  DEFAULT_LEAD_VOICE,
  VERIFIED_GEMINI_VOICES,
  resolveVerifiedLlmModel,
  resolveVerifiedTtsMultiModel,
  resolveVerifiedTtsSoloModel,
  resolveVerifiedVoice,
} from './commentaryConfig';
import { CommentaryConnectivityMonitor } from './commentaryConnectivity';
import { CommentaryContextStore, classifyMatchPhase, classifyPressureLevel } from './commentaryContextStore';
import { CommentaryEventManager } from './commentaryEventManager';
import { CommentaryGenerator, type CommentaryMatchContext } from './commentaryGenerator';
import { CommentaryLanguageManager } from './commentaryLanguageManager';
import { CommentaryLlmClient } from './commentaryLlmClient';
import { CommentaryPacing } from './commentaryPacing';
import { CommentaryQueue, type CommentaryItem } from './commentaryQueue';
import {
  buildCommentarySettingsPatch,
  normalizeCommentaryLanguage,
  resolveCommentaryConfig,
} from './commentarySettings';
import type { CommentaryClipManifest } from './commentaryTypes';

const HAS_DEVANAGARI = /[\u0900-\u097F]/;

function makeDelivery(overrides: Partial<DeliverySpec> = {}): DeliverySpec {
  return {
    kind: 'fast',
    label: 'Fast Delivery',
    style: 'fast',
    side: 'over',
    speedKph: 142,
    bounceX: 0.1,
    bounceZ: 0.65,
    lineBand: 'off_stump',
    lengthBand: 'good',
    swingAmount: 0.1,
    spinTurn: 0,
    bounceMult: 1,
    color: '#38BDF8',
    targetHitStumps: false,
    ...overrides,
  };
}

function makeOutcome(overrides: Partial<ShotOutcome> = {}): ShotOutcome {
  return {
    runs: 0,
    isFour: false,
    isSix: false,
    isWide: false,
    isNoBall: false,
    dismissal: null,
    shotZone: 'front_off',
    shotLabel: 'Cover Drive',
    lofted: false,
    timing: 'PERFECT',
    timingDelta: 0,
    exitSpeedKph: 118,
    distanceM: 0,
    radarAngle: 35,
    radarDistFrac: 0.3,
    loftHeight: 0.05,
    commentary: '',
    ballLabel: '0',
    timingClass: 'PERFECT',
    contactResult: 'HIT',
    ...overrides,
  };
}

function makeContext(overrides: Partial<CommentaryMatchContext> = {}): CommentaryMatchContext {
  return {
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 64,
    wickets: 2,
    legalBalls: 42,
    maxOvers: 20,
    targetRuns: null,
    strikerName: 'R. Sharma',
    strikerRuns: 34,
    strikerBalls: 22,
    nonStrikerName: 'V. Kohli',
    bowlerName: 'M. Starc',
    bowlerStyle: 'fast',
    partnershipRuns: 40,
    partnershipBalls: 25,
    previousBallRuns: 1,
    previousBallWasWicket: false,
    previousBallWasBoundary: false,
    consecutiveDots: 0,
    recentWicketsIn12Balls: 0,
    isPowerplay: false,
    inningsNum: 1,
    ...overrides,
  };
}

function loadManifest(): CommentaryClipManifest {
  const manifestPath = path.resolve('public/audio/commentary/commentaryClips.json');
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CommentaryClipManifest;
}

test('commentary settings default to English and normalize legacy flags cleanly', () => {
  assert.equal(normalizeCommentaryLanguage(undefined, undefined), 'en');
  assert.equal(normalizeCommentaryLanguage(undefined, false), 'off');
  assert.equal(normalizeCommentaryLanguage('hi', true), 'hi');
  assert.equal(normalizeCommentaryLanguage('invalid', true), 'en');

  const cfg = resolveCommentaryConfig({ commentaryLanguage: 'hi', commentaryVolume: 1.5 });
  assert.equal(cfg.language, 'hi');
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.volume, 1);

  const offPatch = buildCommentarySettingsPatch('off');
  assert.equal(offPatch.commentaryLanguage, 'off');
  assert.equal(offPatch.commentaryEnabled, false);
});

test('runtime manifest contains 500 scripts (250 EN, 250 HI), 604 clips, 104 pairs, and zero transcripts', () => {
  const manifest = loadManifest();
  assert.equal(manifest.totalScripts, 500);
  assert.equal(manifest.totalClips, 604);
  assert.equal(manifest.entries.length, 500);

  const enEntries = manifest.entries.filter((e) => e.lang === 'en');
  const hiEntries = manifest.entries.filter((e) => e.lang === 'hi');
  assert.equal(enEntries.length, 250);
  assert.equal(hiEntries.length, 250);

  const pairs = manifest.entries.filter((e) => e.format === 'pair');
  assert.equal(pairs.length, 104);
  assert.equal(pairs.filter((e) => e.lang === 'en').length, 52);
  assert.equal(pairs.filter((e) => e.lang === 'hi').length, 52);

  for (const entry of manifest.entries) {
    const raw = entry as unknown as Record<string, unknown>;
    assert.equal('text' in raw, false, `Unexpected text field in manifest entry ${entry.id}`);
    assert.equal('transcript' in raw, false, `Unexpected transcript field in manifest entry ${entry.id}`);
    for (const clip of entry.clips) {
      const rawClip = clip as unknown as Record<string, unknown>;
      assert.equal('text' in rawClip, false);
      assert.equal('transcript' in rawClip, false);
      assert.ok(clip.file.startsWith(`${entry.lang}/`));
    }
  }
});

test('CommentaryClipSelector respects language purity, subType, anti-repeat, sibling fallback, and pair integrity', () => {
  const fullCatalog = loadManifest().entries.map(({ available: _a, ...rest }) => rest);
  const selector = new CommentaryClipSelector(fullCatalog, () => 0.1);

  const wicketEn = selector.select({
    lang: 'en',
    eventType: 'wicket',
    subType: 'bowled',
    phase: 'middle',
    pressure: 'high',
    preferPair: true,
  });
  assert.ok(wicketEn);
  assert.equal(wicketEn.lang, 'en');
  assert.equal(wicketEn.eventType, 'wicket');
  if (wicketEn.format === 'pair') {
    assert.ok(wicketEn.clips.length === 1 || wicketEn.clips.length === 2);
    assert.equal(wicketEn.clips[0].speaker, 'lead');
    if (wicketEn.clips.length === 2) {
      assert.equal(wicketEn.clips[1].speaker, 'analyst');
    }
  }

  // Second consecutive call should avoid repeating the exact same entry ID when alternatives exist
  const wicketEn2 = selector.select({
    lang: 'en',
    eventType: 'wicket',
    subType: 'bowled',
    phase: 'middle',
    pressure: 'high',
    preferPair: true,
  });
  assert.ok(wicketEn2);
  assert.notEqual(wicketEn2.id, wicketEn.id);

  // Hindi selection stays strictly in hi/
  const sixHi = selector.select({
    lang: 'hi',
    eventType: 'six',
    phase: 'death',
    pressure: 'clutch',
    preferPair: true,
  });
  assert.ok(sixHi);
  assert.equal(sixHi.lang, 'hi');
  assert.ok(sixHi.clips.every((c) => c.file.startsWith('hi/')));

  // Sibling fallback resolves even if exact eventType has no direct clip
  const fallback = selector.select({
    lang: 'en',
    eventType: 'near_boundary',
    phase: 'middle',
    pressure: 'medium',
    preferPair: false,
  });
  assert.ok(fallback);
  assert.equal(fallback.lang, 'en');
});

test('CommentaryPacing speaks 100% of mandatory events and scales routine deliveries with pressure', () => {
  const alwaysSpeakLowRng = new CommentaryPacing(() => 0.01);
  const midRng = new CommentaryPacing(() => 0.5);

  const calmCtx = makeContext({ isPowerplay: false, legalBalls: 36, consecutiveDots: 0 });
  const clutchCtx = makeContext({
    maxOvers: 20,
    legalBalls: 115,
    runs: 170,
    targetRuns: 182,
    inningsNum: 2,
    consecutiveDots: 3,
  });

  // Mandatory event ALWAYS speaks even with high RNG
  const highRng = new CommentaryPacing(() => 0.99);
  assert.equal(
    highRng.evaluate({
      eventType: 'wicket',
      ctx: calmCtx,
      consecutiveSilentBalls: 0,
      timeSinceLastSpokenMs: 100,
    }).shouldSpeak,
    true
  );
  assert.equal(
    highRng.evaluate({
      eventType: 'six',
      ctx: calmCtx,
      consecutiveSilentBalls: 0,
      timeSinceLastSpokenMs: 100,
    }).shouldSpeak,
    true
  );

  // Quiet routine delivery skips when probability < 0.5
  assert.equal(
    midRng.evaluate({
      eventType: 'dot',
      ctx: calmCtx,
      consecutiveSilentBalls: 0,
      timeSinceLastSpokenMs: 10_000,
    }).shouldSpeak,
    false
  );

  // After 4 silent balls, pacing guarantees commentary resumes
  assert.equal(
    highRng.evaluate({
      eventType: 'dot',
      ctx: calmCtx,
      consecutiveSilentBalls: 4,
      timeSinceLastSpokenMs: 20_000,
    }).shouldSpeak,
    true
  );

  // High-pressure death chase dot ball with streak speaks more readily
  assert.equal(
    alwaysSpeakLowRng.evaluate({
      eventType: 'dot',
      ctx: clutchCtx,
      consecutiveSilentBalls: 1,
      timeSinceLastSpokenMs: 8_000,
    }).shouldSpeak,
    true
  );
});

test('CommentaryConnectivityMonitor resolves all 5 modes with independent breakers and 2-probe hysteresis', async () => {
  const healthResponse = {
    ok: true,
    provider: 'gemini',
    llmConfigured: true,
    ttsConfigured: true,
  };
  const mockFetch: typeof fetch = async () =>
    new Response(JSON.stringify(healthResponse), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  const monitor = new CommentaryConnectivityMonitor({ baseUrl: 'https://example.test', fetchImpl: mockFetch });

  // Initial startup probe confirms live mode
  await monitor.probeHealth(true);
  assert.equal(monitor.getEffectiveMode(), 'live');

  // LLM failure while Gemini TTS healthy -> cloud_voice
  monitor.recordLlmFailure(true, 1_000);
  assert.equal(monitor.getEffectiveMode(), 'cloud_voice');

  // Gemini TTS also fails -> offline
  monitor.recordTtsFailure(true, 1_000);
  assert.equal(monitor.getEffectiveMode(), 'offline');

  // Off switch -> off
  monitor.setEnabled(false);
  assert.equal(monitor.getEffectiveMode(), 'off');
  monitor.setEnabled(true);
  assert.equal(monitor.getEffectiveMode(), 'offline');

  // Recovery requires dwell + 2 probe successes
  assert.equal(await monitor.probeHealth(true, 5_000), true);
  // First recovery probe moves open -> half_open only
  assert.equal(monitor.getEffectiveMode(), 'offline');

  // Simulate device offline
  monitor.setDeviceOnline(false, 25_000);
  assert.equal(monitor.getEffectiveMode(), 'offline');

  // LLM healthy + Gemini TTS down -> device_voice
  const devMon = new CommentaryConnectivityMonitor({
    baseUrl: 'https://example.test',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ ok: true, provider: 'gemini', llmConfigured: true, ttsConfigured: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });
  await devMon.probeHealth(true);
  assert.equal(devMon.getEffectiveMode(), 'device_voice');

  monitor.destroy();
  devMon.destroy();
});

test('CommentaryContextStore tracks partnerships, collapse window, 6-turn memory cap, and forward-only ballSeq', () => {
  const store = new CommentaryContextStore();
  store.applyPreBallState(4, false, false, false, 1);
  store.markBallProcessed(1);
  store.applyPostBallMemory(4, true, false, false, false, false);
  store.applyPreBallState(6, false, false, false, 2);
  store.markBallProcessed(2);
  assert.deepEqual(store.getPartnershipStats(), { runs: 10, balls: 2 });

  // Stale ballSeq must never move backward
  store.markBallProcessed(1);
  assert.equal(store.getLastProcessedBallSeq(), 2);

  // 3 wickets in 12 legal balls triggers collapse detection
  store.applyPreBallState(0, false, false, true, 3);
  store.applyPreBallState(0, false, false, true, 6);
  store.applyPreBallState(0, false, false, true, 9);
  const ctx = store.buildContext(makeContext({ legalBalls: 10, wickets: 3 }));
  assert.equal(ctx.recentWicketsIn12Balls, 3);
  assert.equal(classifyPressureLevel(ctx), 'clutch');
  assert.equal(classifyMatchPhase(makeContext({ isPowerplay: true })), 'powerplay');

  // Turn memory capped at 6 entries
  for (let i = 1; i <= 9; i += 1) {
    store.recordSpokenTurn({
      eventKey: `k${i}`,
      eventType: 'runs',
      speaker: 'lead',
      lang: 'en',
      mode: 'live',
      summary: `turn_${i}`,
      ballSeq: i,
      timestampMs: 1_000 + i * 100,
    });
  }
  const recent = store.getRecentTurns();
  assert.equal(recent.length, 6);
  assert.equal(recent[0].eventKey, 'k4');
  assert.equal(recent[5].eventKey, 'k9');
});

test('English and Hindi fallback generator strictly separates scripts and covers match situations', () => {
  const lm = new CommentaryLanguageManager('en');
  const gen = new CommentaryGenerator(lm, () => 0.25);

  const events: Array<{ out: ShotOutcome; del: DeliverySpec; ctx?: Partial<CommentaryMatchContext> }> = [
    { out: makeOutcome({ runs: 0, shotLabel: 'Forward Defense' }), del: makeDelivery({ lengthBand: 'good' }) },
    { out: makeOutcome({ runs: 4, isFour: true, exitSpeedKph: 132 }), del: makeDelivery({ kind: 'fast' }) },
    { out: makeOutcome({ runs: 6, isSix: true, lofted: true, distanceM: 88 }), del: makeDelivery({ kind: 'bouncer' }) },
    { out: makeOutcome({ runs: 0, dismissal: 'BOWLED' }), del: makeDelivery({ kind: 'yorker' }) },
    { out: makeOutcome({ runs: 0, dismissal: 'CAUGHT', caughtBy: 'G. Maxwell' }), del: makeDelivery({ kind: 'googly', style: 'spin' }) },
  ];

  for (const ev of events) {
    const ctx = makeContext(ev.ctx);
    const en = gen.generateBallCommentary(ev.out, ev.del, ctx, 'en');
    const hi = gen.generateBallCommentary(ev.out, ev.del, ctx, 'hi');
    assert.ok(en.text.length > 10);
    assert.equal(HAS_DEVANAGARI.test(en.text), false);
    assert.ok(hi.text.length > 10);
    assert.equal(HAS_DEVANAGARI.test(hi.text), true);
    assert.equal(en.eventType, hi.eventType);
  }
});

test('CommentaryQueue orders by priority, preempts lower priority, prevents duplicates, and drops stale lines', () => {
  const q = new CommentaryQueue(4);
  const makeItem = (
    id: string,
    key: string,
    priority: 1 | 2 | 3 | 4 | 5,
    createdAtMs = 1000,
    maxAgeMs = 5000
  ): CommentaryItem => ({
    id,
    eventKey: key,
    eventType: 'runs',
    badge: '',
    text: '',
    language: 'en',
    priority,
    tone: 'calm',
    overLabel: '',
    createdAtMs,
    maxAgeMs,
  });

  assert.equal(q.enqueue(makeItem('normal', 'k1', 5, 1000), 1000).accepted, true);
  assert.equal(q.dequeueNext(1000)?.id, 'normal');
  assert.equal(q.enqueue(makeItem('dup', 'k1', 5, 1200), 1200).accepted, false);

  q.enqueue(makeItem('sit', 'k2', 4, 1100), 1100);
  const wktRes = q.enqueue(makeItem('wicket', 'k3', 1, 1300), 1300);
  assert.equal(wktRes.accepted, true);
  assert.equal(wktRes.shouldPreemptActive, true);
  assert.equal(q.getPendingCount(), 1);
  assert.equal(q.peekNext(1300)?.id, 'wicket');

  q.clear(true);
  q.enqueue(makeItem('old', 'k4', 4, 1000, 1000), 1000);
  assert.equal(q.dequeueNext(3000), null);
});

test('CommentaryEventManager is strictly audio-only, skips LLM in Device Voice mode, and switches languages cleanly', async () => {
  let llmCalls = 0;
  const mockLlmFetch: typeof fetch = async () => {
    llmCalls += 1;
    return new Response(
      JSON.stringify({ turns: [{ speaker: 'lead', text: 'Driven cleanly through cover.' }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const connectivity = new CommentaryConnectivityMonitor({
    baseUrl: 'https://example.test',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ ok: true, provider: 'gemini', llmConfigured: true, ttsConfigured: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });
  await connectivity.probeHealth(true);
  assert.equal(connectivity.getEffectiveMode(), 'device_voice');

  const mgr = new CommentaryEventManager(
    { language: 'en', enabled: true, volume: 0.8 },
    {
      connectivity,
      clipSelector: new CommentaryClipSelector(loadManifest(), () => 0.1),
      llmClient: new CommentaryLlmClient({ baseUrl: 'https://example.test', fetchImpl: mockLlmFetch }),
    }
  );

  // Audio-only snapshot MUST contain zero text/caption/transcript fields
  const snap = mgr.getSnapshot();
  assert.deepEqual(Object.keys(snap).sort(), ['activeSpeaker', 'language', 'mode', 'speaking']);
  assert.equal(snap.mode, 'device_voice');

  mgr.processDeliveryOutcome(
    makeOutcome({ runs: 4, isFour: true }),
    makeDelivery(),
    {
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      runs: 4,
      wickets: 0,
      legalBalls: 1,
      maxOvers: 20,
      targetRuns: null,
      strikerName: 'R. Sharma',
      strikerRuns: 4,
      strikerBalls: 1,
      nonStrikerName: 'S. Gill',
      bowlerName: 'M. Starc',
      bowlerStyle: 'fast',
      isPowerplay: true,
      inningsNum: 1,
    },
    1
  );

  // Wait a microtask tick to confirm Device Voice never calls LLM API
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(llmCalls, 0);
  assert.equal(mgr.getPartnershipStats().runs, 4);

  // Switch cleanly to Hindi and Off
  mgr.configure({ language: 'hi', enabled: true, volume: 0.8 });
  assert.equal(mgr.getSnapshot().language, 'hi');
  mgr.configure({ language: 'off', enabled: false, volume: 0.8 });
  assert.equal(mgr.getSnapshot().language, 'off');
  assert.equal(mgr.getSnapshot().mode, 'off');

  mgr.destroy();
});

test('commentaryConfig enforces verified Google Gemini models and prebuilt voices', () => {
  assert.equal(resolveVerifiedLlmModel('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(resolveVerifiedLlmModel('gemini-helium'), 'gemini-helium');
  assert.equal(resolveVerifiedLlmModel('gemini-3.8-flash'), DEFAULT_COMMENTARY_LLM_MODEL);
  assert.equal(resolveVerifiedLlmModel('gemini-1.5-flash'), DEFAULT_COMMENTARY_LLM_MODEL);

  assert.equal(resolveVerifiedTtsSoloModel('gemini-3.8-flash-lite-tts'), 'gemini-3.8-flash-lite-tts');
  assert.equal(resolveVerifiedTtsSoloModel('gemini-3.8-flash-tts'), 'gemini-3.8-flash-tts');
  assert.equal(resolveVerifiedTtsSoloModel('unknown-tts'), DEFAULT_COMMENTARY_TTS_SOLO_MODEL);

  assert.equal(resolveVerifiedTtsMultiModel('gemini-3.8-flash-tts'), 'gemini-3.8-flash-tts');
  assert.equal(resolveVerifiedTtsMultiModel('invalid'), DEFAULT_COMMENTARY_TTS_MULTI_MODEL);

  assert.equal(DEFAULT_LEAD_VOICE, 'Puck');
  assert.equal(DEFAULT_ANALYST_VOICE, 'Kore');
  for (const voice of VERIFIED_GEMINI_VOICES) {
    assert.equal(resolveVerifiedVoice(voice, DEFAULT_LEAD_VOICE), voice);
  }
  assert.equal(resolveVerifiedVoice('NonExistentVoice', DEFAULT_LEAD_VOICE), DEFAULT_LEAD_VOICE);
  assert.equal(resolveVerifiedVoice('', DEFAULT_ANALYST_VOICE), DEFAULT_ANALYST_VOICE);
});

test('HTTP 429 rate-limit triggers extended 60s circuit cooldown and flags LLM client', async () => {
  const monitor = new CommentaryConnectivityMonitor({
    baseUrl: 'https://example.test',
    fetchImpl: async () =>
      new Response(JSON.stringify({ ok: true, provider: 'gemini', llmConfigured: true, ttsConfigured: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  await monitor.probeHealth(true);
  assert.equal(monitor.getEffectiveMode(), 'live');

  monitor.recordTtsFailure(true, 10_000, 60_000);
  assert.equal(monitor.getEffectiveMode(), 'device_voice');
  const diag = monitor.getDiagnostics();
  assert.equal(diag.tts.nextProbeAtMs, 70_000);
  assert.equal(diag.tts.retryDelayMs, 60_000);

  const client = new CommentaryLlmClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => new Response(JSON.stringify({ error: 'quota' }), { status: 429 }),
  });
  const res = await client.generate({
    language: 'en',
    eventType: 'four',
    preferPair: false,
    ballSeq: 1,
    context: makeContext(),
    recentTurns: [],
  });
  assert.equal(res, null);
  assert.equal(client.wasLastRateLimited(), true);
  monitor.destroy();
});

test('offline Option B manifest covers core cricket event types in both English and Hindi', () => {
  const manifest = loadManifest();
  const requiredEvents = [
    'runs',
    'dot',
    'four',
    'six',
    'wicket',
    'partnership',
    'over_complete',
    'innings_break',
    'match_win',
  ];
  for (const lang of ['en', 'hi'] as const) {
    const present = new Set(manifest.entries.filter((e) => e.lang === lang).map((e) => e.eventType));
    for (const ev of requiredEvents) {
      assert.ok(present.has(ev), `Missing offline event "${ev}" for language "${lang}"`);
    }
  }
});

test('CommentaryClipSelector strictly prefers available bundled MP3 entries to prevent 404 misses', () => {
  const manifest = loadManifest();
  assert.equal(manifest.version, 2);
  assert.ok((manifest.availableScripts ?? 0) >= 2);

  const selector = new CommentaryClipSelector(manifest, () => 0.1);
  const enWkt = selector.select({
    lang: 'en',
    eventType: 'wicket',
    subType: 'bowled',
    phase: 'middle',
    pressure: 'high',
    preferPair: true,
  });
  assert.ok(enWkt);
  assert.equal(enWkt.available, true);
  assert.ok(fs.existsSync(path.resolve('public/audio/commentary', enWkt.clips[0].file)));

  const hiWkt = selector.select({
    lang: 'hi',
    eventType: 'wicket',
    subType: 'caught',
    phase: 'death',
    pressure: 'clutch',
    preferPair: true,
  });
  assert.ok(hiWkt);
  assert.equal(hiWkt.available, true);
  assert.ok(fs.existsSync(path.resolve('public/audio/commentary', hiWkt.clips[0].file)));

  // Sibling fallback ('collapse') must resolve to an available wicket clip instead of returning missing audio
  const collapse = selector.select({
    lang: 'en',
    eventType: 'collapse',
    phase: 'death',
    pressure: 'clutch',
    preferPair: true,
  });
  assert.ok(collapse);
  assert.equal(collapse.available, true);
  assert.equal(collapse.eventType, 'wicket');
});

test('CommentaryEventManager defaults to offline-first broadcast mode with zero network probes', () => {
  const mgr = new CommentaryEventManager({ language: 'en', enabled: true, volume: 0.9 });
  assert.equal(mgr.getMode(), 'offline');
  assert.equal(mgr.getSnapshot().mode, 'offline');
  assert.equal(mgr.getSnapshot().language, 'en');

  mgr.configure({ language: 'hi', enabled: true, volume: 0.9 });
  assert.equal(mgr.getMode(), 'offline');
  assert.equal(mgr.getSnapshot().language, 'hi');

  mgr.configure({ language: 'off', enabled: false, volume: 0.9 });
  assert.equal(mgr.getMode(), 'off');
  mgr.destroy();
});
