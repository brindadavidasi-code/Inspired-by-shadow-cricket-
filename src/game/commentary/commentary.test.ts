import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { soundEngine } from '../audio';
import type { DeliverySpec, ShotOutcome } from '../types';
import { CommentaryAudioEngine } from './commentaryAudioEngine';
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
import { CommentaryDecisionEngine, isTopicFactuallySupported } from './commentaryDecisionEngine';
import { CommentaryEventManager } from './commentaryEventManager';
import { CommentaryGenerator, type CommentaryMatchContext } from './commentaryGenerator';
import { CommentaryLanguageManager } from './commentaryLanguageManager';
import { CommentaryLlmClient } from './commentaryLlmClient';
import { CommentaryMemoryManager } from './commentaryMemory';
import { CommentaryPacing } from './commentaryPacing';
import { CommentaryQueue, type CommentaryItem } from './commentaryQueue';
import {
  buildCommentarySettingsPatch,
  normalizeCommentaryLanguage,
  resolveCommentaryConfig,
} from './commentarySettings';
import type { CommentaryClipManifest, CommentaryDecision } from './commentaryTypes';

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

test('runtime manifest contains 576 scripts (288 EN, 288 HI), 832 clips, 104 pairs, 76 podcasts, and zero transcripts', () => {
  const manifest = loadManifest();
  assert.equal(manifest.totalScripts, 576);
  assert.equal(manifest.totalClips, 832);
  assert.equal(manifest.entries.length, 576);
  assert.ok((manifest.availableScripts ?? 0) >= 244);

  const enEntries = manifest.entries.filter((e) => e.lang === 'en');
  const hiEntries = manifest.entries.filter((e) => e.lang === 'hi');
  assert.equal(enEntries.length, 288);
  assert.equal(hiEntries.length, 288);

  const pairs = manifest.entries.filter((e) => e.format === 'pair');
  assert.equal(pairs.length, 104);
  assert.equal(pairs.filter((e) => e.lang === 'en').length, 52);
  assert.equal(pairs.filter((e) => e.lang === 'hi').length, 52);

  const podcasts = manifest.entries.filter((e) => e.format === 'podcast');
  assert.equal(podcasts.length, 76);
  assert.equal(podcasts.filter((e) => e.lang === 'en').length, 38);
  assert.equal(podcasts.filter((e) => e.lang === 'hi').length, 38);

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

  const monitor = new CommentaryConnectivityMonitor({ baseUrl: 'https://example.test', fetchImpl: mockFetch, offlineOnly: false });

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
    offlineOnly: false,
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
    offlineOnly: false,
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
      offlineOnly: false,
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
    offlineOnly: false,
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

  // Sibling fallback ('collapse') must resolve to an available collapse/wicket clip instead of returning missing audio
  const collapse = selector.select({
    lang: 'en',
    eventType: 'collapse',
    phase: 'death',
    pressure: 'clutch',
    preferPair: true,
  });
  assert.ok(collapse);
  assert.equal(collapse.available, true);
  assert.ok(collapse.eventType === 'collapse' || collapse.eventType === 'wicket');

  // Studio MP3 coverage for pre_match cutscenes, between_ball podcasts, and core match events in EN & HI
  const studioCoveredEvents = [
    'pre_match',
    'between_ball',
    'wicket',
    'four',
    'six',
    'over_complete',
    'innings_start',
    'innings_break',
    'match_win',
  ];
  for (const lang of ['en', 'hi'] as const) {
    for (const eventType of studioCoveredEvents) {
      const pick = selector.select({
        lang,
        eventType,
        phase: 'middle',
        pressure: 'medium',
        preferPair: true,
      });
      assert.ok(pick, `Expected studio clip for ${lang}/${eventType}`);
      assert.equal(pick.available, true);
      for (const clip of pick.clips) {
        assert.ok(
          fs.existsSync(path.resolve('public/audio/commentary', clip.file)),
          `Missing studio MP3 on disk: ${clip.file}`
        );
      }
    }
  }

  // Zero robotic browser SpeechSynthesis anywhere in CommentaryAudioEngine
  const audioSrc = fs.readFileSync(path.resolve('src/game/commentary/commentaryAudioEngine.ts'), 'utf8');
  assert.equal(audioSrc.includes('speechSynthesis'), false);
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

test('CommentaryDecisionEngine strictly verifies factual match support before approving topics', () => {
  const earlyFirstInnings = makeContext({
    inningsNum: 1,
    targetRuns: null,
    legalBalls: 4,
    runs: 5,
    wickets: 0,
    recentWicketsIn12Balls: 0,
    partnershipRuns: 5,
    partnershipBalls: 4,
    maxOvers: 20,
    ballsRemaining: 116,
  });

  assert.equal(isTopicFactuallySupported('chase_equation', earlyFirstInnings), false);
  assert.equal(isTopicFactuallySupported('collapse', earlyFirstInnings), false);
  assert.equal(isTopicFactuallySupported('partnership', earlyFirstInnings), false);
  assert.equal(isTopicFactuallySupported('final_overs', earlyFirstInnings), false);
  assert.equal(isTopicFactuallySupported('over_review', earlyFirstInnings), false);

  const tenseChase = makeContext({
    inningsNum: 2,
    targetRuns: 175,
    runs: 158,
    wickets: 4,
    legalBalls: 110,
    maxOvers: 20,
    ballsRemaining: 10,
    recentWicketsIn12Balls: 2,
    partnershipRuns: 32,
    partnershipBalls: 18,
  });

  assert.equal(isTopicFactuallySupported('chase_equation', tenseChase), true);
  assert.equal(isTopicFactuallySupported('collapse', tenseChase), true);
  assert.equal(isTopicFactuallySupported('partnership', tenseChase), true);
  assert.equal(isTopicFactuallySupported('final_overs', tenseChase), true);
});

async function runSimulatedInnings(params: {
  totalBalls: number;
  maxOvers: number;
  inningsNum: 1 | 2;
  targetRuns: number | null;
  ballPlan: Array<{
    runs: number;
    isFour?: boolean;
    isSix?: boolean;
    dismissal?: 'BOWLED' | 'CAUGHT' | 'LBW' | null;
    bowlerStyle?: 'fast' | 'spin';
    contactResult?: 'HIT' | 'EDGE' | 'MISS';
    timing?: 'PERFECT' | 'EARLY' | 'LATE' | 'MISSED';
  }>;
  triggerBetweenBallEvery?: number;
}) {
  let seed = 0.13;
  const deterministicRng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const mgr = new CommentaryEventManager(
    { language: 'en', enabled: true, volume: 0.9 },
    { offlineOnly: true, rng: deterministicRng }
  );

  let runs = 0;
  let wickets = 0;
  let strikerRuns = 0;
  let strikerBalls = 0;
  let nonStrikerRuns = 12;
  let nonStrikerBalls = 10;
  const bowlers = [
    { name: 'J. Bumrah', style: 'fast' as const },
    { name: 'R. Jadeja', style: 'spin' as const },
    { name: 'M. Siraj', style: 'fast' as const },
    { name: 'K. Yadav', style: 'spin' as const },
  ];
  const batters = ['R. Sharma', 'V. Kohli', 'S. Gill', 'S. Yadav', 'K. Rahul', 'H. Pandya', 'R. Pant'];

  let betweenBallSpoken = 0;
  for (let b = 1; b <= params.totalBalls; b += 1) {
    if (wickets >= 10) break;
    if (params.targetRuns !== null && runs >= params.targetRuns) break;

    const spec = params.ballPlan[(b - 1) % params.ballPlan.length];
    const overIdx = Math.floor((b - 1) / 6);
    const bowler = bowlers[overIdx % bowlers.length];
    const strikerName = batters[Math.min(batters.length - 1, wickets)];
    const nonStrikerName = batters[Math.min(batters.length - 1, wickets + 1)];

    // Live delivery locks between-ball gaps cleanly
    mgr.setLifecyclePhase('flight');

    runs += spec.runs;
    if (spec.dismissal) {
      wickets += 1;
      strikerRuns = 0;
      strikerBalls = 0;
    } else {
      strikerRuns += spec.runs;
      strikerBalls += 1;
    }

    const isPP = overIdx < Math.min(6, Math.max(1, Math.round(params.maxOvers * 0.3)));
    const partialCtx = {
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      runs,
      wickets,
      legalBalls: b,
      maxOvers: params.maxOvers,
      targetRuns: params.targetRuns,
      strikerName,
      strikerRuns,
      strikerBalls,
      nonStrikerName,
      nonStrikerRuns,
      nonStrikerBalls,
      bowlerName: bowler.name,
      bowlerStyle: spec.bowlerStyle ?? bowler.style,
      fieldPreset: isPP ? ('aggressive' as const) : ('balanced' as const),
      isPowerplay: isPP,
      isSuperOver: params.maxOvers === 1,
      inningsNum: params.inningsNum,
    };

    mgr.processDeliveryOutcome(
      makeOutcome({
        runs: spec.runs,
        isFour: Boolean(spec.isFour),
        isSix: Boolean(spec.isSix),
        dismissal: spec.dismissal ?? null,
        contactResult: spec.contactResult ?? (spec.timing === 'MISSED' ? 'MISS' : 'HIT'),
        timing: spec.timing ?? (spec.isFour || spec.isSix ? 'PERFECT' : 'LATE'),
      }),
      makeDelivery({
        style: spec.bowlerStyle ?? bowler.style,
        kind: (spec.bowlerStyle ?? bowler.style) === 'spin' ? 'off_spin' : 'fast',
      }),
      partialCtx,
      b
    );

    if (b % 6 === 0 && b < params.totalBalls) {
      const nextBowler = bowlers[(overIdx + 1) % bowlers.length];
      mgr.emitOverComplete(
        overIdx + 1,
        Math.min(18, spec.runs + 5),
        spec.dismissal ? 1 : 0,
        bowler.name,
        nextBowler.name,
        partialCtx,
        6
      );
    }

    if (params.triggerBetweenBallEvery && b % params.triggerBetweenBallEvery === 0) {
      mgr.setLifecyclePhase('ready');
      const spoke = await mgr.evaluateAndDispatchBetweenBall(Date.now() + 3_000 + b * 100);
      if (spoke) betweenBallSpoken += 1;
    }

    // Yield event loop so queued delivery/special commentary drains sequentially like real balls
    await new Promise((r) => setTimeout(r, 0));
  }

  await new Promise((r) => setTimeout(r, 10));
  return { mgr, runs, wickets, betweenBallSpoken };
}

test('Full T20 innings simulation produces continuous varied Nitin/Jocelyn broadcast without robotic loops', async () => {
  const { mgr, betweenBallSpoken } = await runSimulatedInnings({
    totalBalls: 120,
    maxOvers: 20,
    inningsNum: 1,
    targetRuns: null,
    triggerBetweenBallEvery: 7,
    ballPlan: [
      { runs: 0, timing: 'LATE' },
      { runs: 1 },
      { runs: 4, isFour: true },
      { runs: 0, contactResult: 'MISS', timing: 'MISSED' },
      { runs: 2 },
      { runs: 0 },
      { runs: 6, isSix: true },
      { runs: 1 },
      { runs: 0, contactResult: 'EDGE' },
      { runs: 0 },
      { runs: 0, dismissal: 'BOWLED' },
      { runs: 1 },
    ],
  });

  const history = mgr.getPlannedHistory();
  assert.ok(history.length >= 25, `Expected rich broadcast history, got ${history.length}`);
  assert.ok(betweenBallSpoken >= 2, `Expected between-ball discussions during gaps, got ${betweenBallSpoken}`);

  // Must mix styles (not stuck on a single rigid turn shape)
  const styles = new Set(history.map((h) => h.decision.conversationStyle));
  assert.ok(styles.size >= 3, `Expected varied conversation styles, got ${[...styles].join(',')}`);

  // Both Nitin ('lead') and Jocelyn ('analyst') must participate organically, including analyst-led starts
  const allTurns = history.flatMap((h) => h.turns);
  const leadCount = allTurns.filter((t) => t.speaker === 'lead').length;
  const analystCount = allTurns.filter((t) => t.speaker === 'analyst').length;
  const analystStarts = history.filter((h) => h.turns[0]?.speaker === 'analyst').length;
  assert.ok(leadCount > 10 && analystCount > 10);
  assert.ok(analystStarts >= 1, 'Expected Jocelyn (analyst) to initiate observations organically');

  // Strict audio-only UI contract remains intact
  assert.deepEqual(Object.keys(mgr.getSnapshot()).sort(), [
    'activeSpeaker',
    'language',
    'mode',
    'speaking',
  ]);
  mgr.destroy();
});

test('Simulations cover low-scoring, high-scoring, collapse, partnership, quiet middle overs, and close finish', async () => {
  // 1. Low-scoring squeeze
  const low = await runSimulatedInnings({
    totalBalls: 36,
    maxOvers: 20,
    inningsNum: 1,
    targetRuns: null,
    triggerBetweenBallEvery: 6,
    ballPlan: [
      { runs: 0 },
      { runs: 0, contactResult: 'MISS', timing: 'MISSED' },
      { runs: 1 },
      { runs: 0 },
      { runs: 0 },
      { runs: 0, dismissal: 'CAUGHT' },
    ],
  });
  assert.equal(low.mgr.contextStore.getLatestContext()?.momentum, 'bowling_squeeze');
  low.mgr.destroy();

  // 2. High-scoring batting surge
  const high = await runSimulatedInnings({
    totalBalls: 30,
    maxOvers: 20,
    inningsNum: 1,
    targetRuns: null,
    ballPlan: [
      { runs: 4, isFour: true },
      { runs: 6, isSix: true },
      { runs: 2 },
      { runs: 4, isFour: true },
      { runs: 1 },
    ],
  });
  assert.equal(high.mgr.contextStore.getLatestContext()?.momentum, 'batting_surge');
  high.mgr.destroy();

  // 3. Frequent wickets / collapse detection
  const collapse = await runSimulatedInnings({
    totalBalls: 10,
    maxOvers: 20,
    inningsNum: 1,
    targetRuns: null,
    ballPlan: [
      { runs: 0, dismissal: 'BOWLED' },
      { runs: 1 },
      { runs: 0, dismissal: 'CAUGHT' },
      { runs: 0, dismissal: 'LBW' },
    ],
  });
  assert.ok(
    collapse.mgr.getPlannedHistory().some((h) => h.eventType === 'collapse'),
    'Expected collapse broadcast on 3 rapid wickets'
  );
  collapse.mgr.destroy();

  // 4. Long partnership (no collapse, triggers partnership stand)
  const partnership = await runSimulatedInnings({
    totalBalls: 30,
    maxOvers: 20,
    inningsNum: 1,
    targetRuns: null,
    ballPlan: [{ runs: 2 }, { runs: 4, isFour: true }, { runs: 1 }],
  });
  assert.ok(partnership.mgr.getPartnershipStats().runs >= 50);
  assert.ok(partnership.mgr.getPlannedHistory().some((h) => h.eventType === 'partnership'));
  assert.equal(
    partnership.mgr.getPlannedHistory().some((h) => h.eventType === 'collapse'),
    false
  );
  partnership.mgr.destroy();

  // 5. Close finish chase triggers chase_equation / final_overs context cleanly
  const closeFinish = await runSimulatedInnings({
    totalBalls: 18,
    maxOvers: 3,
    inningsNum: 2,
    targetRuns: 34,
    triggerBetweenBallEvery: 4,
    ballPlan: [{ runs: 2 }, { runs: 1 }, { runs: 4, isFour: true }, { runs: 0 }, { runs: 2 }],
  });
  const closeTopics = new Set(closeFinish.mgr.getPlannedHistory().map((h) => h.decision.topic));
  assert.ok(closeTopics.has('chase_equation') || closeTopics.has('final_overs'));
  closeFinish.mgr.destroy();
});

test('Mid-match internet disconnection switches safely to offline engine and reconnects cleanly', async () => {
  let serverReachable = true;
  let llmCalls = 0;

  const mockConnectivity = new CommentaryConnectivityMonitor({
    baseUrl: 'https://example.test',
    offlineOnly: false,
    fetchImpl: async () => {
      if (!serverReachable) {
        throw new Error('network down');
      }
      return new Response(
        JSON.stringify({ ok: true, provider: 'gemini', llmConfigured: true, ttsConfigured: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  await mockConnectivity.probeHealth(true, 1_000);
  assert.equal(mockConnectivity.getEffectiveMode(), 'live');

  const mockLlm = new CommentaryLlmClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => {
      llmCalls += 1;
      if (!serverReachable) {
        throw new Error('offline');
      }
      return new Response(
        JSON.stringify({
          turns: [
            { speaker: 'lead', text: 'Cracked through extra cover for four!' },
            { speaker: 'analyst', text: 'Lovely weight transfer — held his shape right through the shot.' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  const mgr = new CommentaryEventManager(
    { language: 'en', enabled: true, volume: 0.9 },
    { offlineOnly: false, connectivity: mockConnectivity, llmClient: mockLlm }
  );

  const baseCtx = {
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 18,
    wickets: 0,
    legalBalls: 10,
    maxOvers: 20,
    targetRuns: null,
    strikerName: 'R. Sharma',
    strikerRuns: 12,
    strikerBalls: 6,
    nonStrikerName: 'S. Gill',
    nonStrikerRuns: 6,
    nonStrikerBalls: 4,
    bowlerName: 'M. Starc',
    bowlerStyle: 'fast' as const,
    fieldPreset: 'aggressive' as const,
    isPowerplay: true,
    inningsNum: 1 as const,
  };

  // Ball 1 Online (LLM succeeds)
  mgr.processDeliveryOutcome(makeOutcome({ runs: 4, isFour: true }), makeDelivery(), baseCtx, 1);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(llmCalls, 1);
  assert.equal(mgr.getMode(), 'live');
  assert.equal(mgr.getLastPlannedBroadcast()?.source, 'gemini_llm_tts');

  // Internet disconnects mid-match!
  serverReachable = false;
  mockConnectivity.setDeviceOnline(false, 5_000);
  assert.equal(mgr.getMode(), 'offline');

  // Ball 2 continues smoothly in Offline deterministic conversational engine (zero LLM calls, zero freeze)
  mgr.processDeliveryOutcome(
    makeOutcome({ runs: 6, isSix: true }),
    makeDelivery(),
    { ...baseCtx, runs: 24, legalBalls: 11, strikerRuns: 18, strikerBalls: 7 },
    2
  );
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(llmCalls, 1);
  assert.ok((mgr.getLastPlannedBroadcast()?.turns.length ?? 0) >= 1);

  // Internet returns -> requires dwell (>=20s) + 2 probe successes before safe cutover to live
  serverReachable = true;
  mockConnectivity.setDeviceOnline(true, 30_000);
  await mockConnectivity.probeHealth(true, 30_000); // open -> half_open (probe 1)
  assert.equal(mgr.getMode(), 'offline');
  await mockConnectivity.probeHealth(true, 34_000); // half_open -> closed + promotionPending (probe 2)
  mockConnectivity.commitPendingPromotion();
  assert.equal(mgr.getMode(), 'live');

  // Live ball action immediately cancels pending scheduler gaps
  mgr.setLifecyclePhase('ready');
  mgr.scheduler.scheduleBetweenBallCheck(1_500);
  mgr.setLifecyclePhase('flight');
  assert.equal(mgr.scheduler.isLiveBallLocked(), true);

  mgr.destroy();
});

test('Pre-match cutscenes (EN & HI) emit continuous Nitin/Jocelyn dialogue, deduplicate repeats, and flow into Innings 1', async () => {
  const audioStub = new CommentaryAudioEngine(
    {
      onSpeakerChange: () => undefined,
      onTtsSuccess: () => undefined,
      onTtsFailure: () => undefined,
      onPlaybackComplete: () => undefined,
    },
    { fetchImpl: null }
  );
  const playedRequests: Array<{
    eventKey: string;
    source: string;
    fallbackTextCount: number;
  }> = [];
  audioStub.play = async (req, _fallbackFiles, fallbackTextTurns) => {
    playedRequests.push({
      eventKey: req.eventKey,
      source: req.source,
      fallbackTextCount: fallbackTextTurns?.length ?? 0,
    });
    await new Promise((r) => setTimeout(r, 8));
    return true;
  };

  const mgr = new CommentaryEventManager(
    { language: 'en', enabled: true, volume: 0.9 },
    { offlineOnly: true, audio: audioStub }
  );

  mgr.emitPreMatchCue({
    cueId: 'stadium_opening',
    stadiumName: 'Wankhede Stadium',
    city: 'Mumbai',
    pitchLabel: 'Batting Paradise',
    conditions: 'Clear evening',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    overs: 20,
  });
  // Duplicate stadium_opening in same match must be suppressed
  mgr.emitPreMatchCue({
    cueId: 'stadium_opening',
    stadiumName: 'Wankhede Stadium',
    city: 'Mumbai',
    pitchLabel: 'Batting Paradise',
    conditions: 'Clear evening',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    overs: 20,
  });
  mgr.emitPreMatchCue({
    cueId: 'pitch_report',
    stadiumName: 'Wankhede Stadium',
    city: 'Mumbai',
    pitchLabel: 'Batting Paradise',
    conditions: 'Clear evening',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    overs: 20,
  });
  mgr.emitToss('India', 'bat');
  mgr.emitPreMatchCue({
    cueId: 'team_walkout',
    stadiumName: 'Wankhede Stadium',
    city: 'Mumbai',
    pitchLabel: 'Batting Paradise',
    conditions: 'Clear evening',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    overs: 20,
  });
  mgr.emitPreMatchCue({
    cueId: 'batsman_walkout',
    stadiumName: 'Wankhede Stadium',
    city: 'Mumbai',
    pitchLabel: 'Batting Paradise',
    conditions: 'Clear evening',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    overs: 20,
    strikerName: 'R. Sharma',
    nonStrikerName: 'S. Gill',
    bowlerName: 'M. Starc',
  });
  mgr.emitInningsStart(1, 'India', 20, null, 6);

  await new Promise((r) => setTimeout(r, 120));

  const history = mgr.getPlannedHistory();
  // Note: CommentaryQueue holds max 4 queued items beyond the active one (1 + 4 = 5)
  assert.ok(playedRequests.length >= 4, `Expected queued cutscenes to drain sequentially, got ${playedRequests.length}`);
  assert.equal(
    history.filter((h) => h.eventKey === 'en:pre_match:stadium_opening').length,
    1
  );
  // Every unbundled offline event must still supply fallbackTextTurns so audio never goes silent
  for (const call of playedRequests) {
    assert.ok(call.fallbackTextCount >= 1, `Expected fallback text turns for ${call.eventKey}`);
  }

  // Hindi reset + cutscene script check
  mgr.resetMatch();
  mgr.configure({ language: 'hi', enabled: true, volume: 0.9 });
  mgr.emitPreMatchCue({
    cueId: 'stadium_opening',
    stadiumName: 'Wankhede Stadium',
    city: 'Mumbai',
    pitchLabel: 'Batting Paradise',
    conditions: 'Clear evening',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    overs: 20,
  });
  await new Promise((r) => setTimeout(r, 30));
  const lastHi = mgr.getLastPlannedBroadcast();
  assert.ok(lastHi);
  assert.equal(HAS_DEVANAGARI.test(lastHi.turns[0].text), true);

  mgr.destroy();
});

test('CommentaryQueue drains concurrent over_complete + powerplay_end + situation events without dropping priority > 2', async () => {
  const audioStub = new CommentaryAudioEngine(
    {
      onSpeakerChange: () => undefined,
      onTtsSuccess: () => undefined,
      onTtsFailure: () => undefined,
      onPlaybackComplete: () => undefined,
    },
    { fetchImpl: null }
  );
  const spokenKeys: string[] = [];
  audioStub.play = async (req) => {
    spokenKeys.push(req.eventKey);
    await new Promise((r) => setTimeout(r, 10));
    return true;
  };

  const mgr = new CommentaryEventManager(
    { language: 'en', enabled: true, volume: 0.9 },
    { offlineOnly: true, audio: audioStub }
  );

  // Put powerplay ON in contextStore so over 6 triggers over_complete + powerplay_end + situation back-to-back
  mgr.contextStore.setLastPowerplayState(true);
  mgr.emitOverComplete(
    6,
    14,
    0,
    'M. Starc',
    'A. Zampa',
    {
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      runs: 62,
      wickets: 1,
      legalBalls: 36,
      maxOvers: 20,
      targetRuns: null,
      strikerName: 'R. Sharma',
      strikerRuns: 38,
      strikerBalls: 20,
      nonStrikerName: 'V. Kohli',
      bowlerName: 'M. Starc',
      bowlerStyle: 'fast',
      isPowerplay: false,
      inningsNum: 1,
    },
    6
  );

  await new Promise((r) => setTimeout(r, 80));

  assert.ok(spokenKeys.some((k) => k.includes('over:1:6')), 'Expected over_complete to speak');
  assert.ok(spokenKeys.some((k) => k.includes('pp_end:1')), 'Expected powerplay_end to drain sequentially');
  assert.ok(spokenKeys.some((k) => k.includes('sit:1:')), 'Expected situation update to drain sequentially');

  mgr.destroy();
});

test('CommentaryAudioEngine.cancel() settles active playLocalFile and waitMs Promises immediately without deadlocking', async () => {
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
  };
  const prevWindow = g.window;

  class FakeAudioBufferSourceNode {
    public buffer: { duration: number } | null = null;
    public onended: (() => void) | null = null;
    public started = false;
    public stopped = false;
    public connect() {}
    public disconnect() {}
    public start() {
      this.started = true;
    }
    public stop() {
      this.stopped = true;
    }
  }

  const createdSources: FakeAudioBufferSourceNode[] = [];
  class FakeAudioContext {
    public state: 'running' | 'suspended' = 'running';
    public currentTime = 1;
    public destination = {};
    public createGain() {
      return {
        gain: {
          value: 1,
          cancelScheduledValues: () => {},
          setValueAtTime: () => {},
          linearRampToValueAtTime: () => {},
          setTargetAtTime: () => {},
        },
        connect: () => {},
        disconnect: () => {},
      };
    }
    public createBufferSource() {
      const s = new FakeAudioBufferSourceNode();
      createdSources.push(s);
      return s;
    }
    public async decodeAudioData() {
      return { duration: 4.5 };
    }
    public async resume() {
      this.state = 'running';
    }
    public async close() {}
  }

  g.window = {
    AudioContext: FakeAudioContext,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    const engine = new CommentaryAudioEngine(
      {
        onSpeakerChange: () => {},
        onTtsSuccess: () => {},
        onTtsFailure: () => {},
        onPlaybackComplete: () => {},
      },
      {
        fetchImpl: async () =>
          new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }),
      }
    );

    // 1. Cancel mid-playLocalFile (source.onended never fires on cancel) -> Promise must settle immediately!
    const play1 = engine.play({
      eventKey: 'en:test:cancel1',
      eventType: 'between_ball',
      language: 'en',
      priority: 4,
      tone: 'calm',
      ballSeq: 1,
      createdAtMs: Date.now(),
      maxAgeMs: 10_000,
      source: 'local_clip',
      turns: [
        { speaker: 'lead', file: 'en/mock_1.mp3', delayMs: 0 },
        { speaker: 'analyst', file: 'en/mock_2.mp3', delayMs: 500 },
      ],
    });

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(createdSources.length, 1);
    engine.cancel();

    const result1 = await Promise.race([
      play1,
      new Promise<'HUNG'>((r) => setTimeout(() => r('HUNG'), 150)),
    ]);
    assert.notEqual(result1, 'HUNG', 'playLocalFile Promise must settle immediately when cancel() is called');

    // 2. Cancel mid-waitMs (between clip 1 finishing and clip 2 starting) -> Promise must settle immediately!
    const play2 = engine.play({
      eventKey: 'en:test:cancel2',
      eventType: 'between_ball',
      language: 'en',
      priority: 4,
      tone: 'calm',
      ballSeq: 2,
      createdAtMs: Date.now(),
      maxAgeMs: 10_000,
      source: 'local_clip',
      turns: [
        { speaker: 'lead', file: 'en/mock_3.mp3', delayMs: 0 },
        { speaker: 'analyst', file: 'en/mock_4.mp3', delayMs: 2_000 },
      ],
    });

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(createdSources.length, 2);
    // Complete clip 1 normally so engine enters 2_000ms waitMs gap
    createdSources[1].onended?.();
    await new Promise((r) => setTimeout(r, 10));
    engine.cancel();

    const result2 = await Promise.race([
      play2,
      new Promise<'HUNG'>((r) => setTimeout(() => r('HUNG'), 150)),
    ]);
    assert.notEqual(result2, 'HUNG', 'waitMs Promise must settle immediately when cancel() is called');

    engine.destroy();
  } finally {
    if (prevWindow === undefined) {
      delete g.window;
    } else {
      g.window = prevWindow;
    }
  }
});

test('CommentaryEventManager awaits async manifest load for stadium_opening and replays autoplay-blocked intro on unlock', async () => {
  const realManifest = loadManifest();
  const delayedSelector = new CommentaryClipSelector(undefined, () => 0.1);
  delayedSelector.loadFromUrl = async () => {
    await new Promise((r) => setTimeout(r, 25));
    delayedSelector.setManifest(realManifest);
    return true;
  };

  let unlocked = false;
  let capturedUnlockCb: (() => void) | undefined;
  const played: Array<{ eventKey: string; files: string[] }> = [];

  const audioStub = new CommentaryAudioEngine(
    {
      onSpeakerChange: () => {},
      onTtsSuccess: () => {},
      onTtsFailure: () => {},
      onPlaybackComplete: () => {},
    },
    { fetchImpl: null }
  );
  audioStub.isAudioUnlocked = () => unlocked;
  audioStub.play = async (req, fallbackFiles) => {
    if (!unlocked) {
      return false;
    }
    const files = req.turns.map((t) => t.file).filter((f): f is string => Boolean(f));
    const resolved = files.length > 0 ? files : (fallbackFiles ?? []).map((f) => f.file);
    played.push({ eventKey: req.eventKey, files: resolved });
    return true;
  };

  const mgr = new CommentaryEventManager(
    { language: 'en', enabled: true, volume: 0.9 },
    {
      offlineOnly: true,
      clipSelector: delayedSelector,
      audio: audioStub,
    }
  );
  // Wire unlock callback manually since custom audioStub was injected
  const mgrPrivate = mgr as unknown as { replayBlockedOpening: () => void };
  capturedUnlockCb = () => mgrPrivate.replayBlockedOpening();

  // Emit stadium_opening BEFORE manifest finishes loading and while audio is still autoplay-blocked
  mgr.emitPreMatchCue({
    cueId: 'stadium_opening',
    stadiumName: 'Wankhede Stadium',
    city: 'Mumbai',
    pitchLabel: 'Batting Paradise',
    conditions: 'Clear evening',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    overs: 20,
  });

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(delayedSelector.isLoaded(), true, 'Manifest should have loaded asynchronously');
  assert.equal(played.length, 0, 'Nothing should play while AudioContext is suspended');

  // Simulate user gesture unlocking AudioContext
  unlocked = true;
  capturedUnlockCb();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(played.length, 1, 'Autoplay-blocked stadium_opening must replay immediately upon unlock');
  assert.ok(played[0].eventKey.includes('pre_match:stadium_opening'));
  assert.ok(played[0].files.length >= 1, 'Delayed stadium_opening must resolve studio MP3 files after awaiting manifest');
  assert.ok(played[0].files.every((f) => f.startsWith('en/')));

  // Subsequent routine runs, boundaries, and wickets continue draining cleanly
  const ctx = makeContext({ runs: 14, wickets: 1, legalBalls: 6 });
  mgr.processDeliveryOutcome(makeOutcome({ runs: 1 }), makeDelivery(), ctx, 1);
  await new Promise((r) => setTimeout(r, 15));
  mgr.processDeliveryOutcome(makeOutcome({ runs: 4, isFour: true }), makeDelivery(), { ...ctx, runs: 18 }, 2);
  await new Promise((r) => setTimeout(r, 15));
  mgr.processDeliveryOutcome(makeOutcome({ runs: 0, dismissal: 'BOWLED' }), makeDelivery(), { ...ctx, wickets: 2 }, 3);
  await new Promise((r) => setTimeout(r, 30));

  assert.ok(played.some((p) => p.eventKey.includes('ball:2')), 'Boundary delivery must play cleanly');
  assert.ok(played.some((p) => p.eventKey.includes('ball:3')), 'Wicket delivery must play cleanly');

  mgr.destroy();
});

test('CommentaryQueue allows routine live ball deliveries (priority 5) to preempt active between_ball podcasts', () => {
  const q = new CommentaryQueue(6);
  const now = 5_000;
  q.enqueue(
    {
      id: 'btb_1',
      eventKey: 'en:between_ball:1',
      eventType: 'between_ball',
      badge: '',
      text: '',
      language: 'en',
      priority: 4,
      tone: 'calm',
      overLabel: '',
      createdAtMs: now,
      maxAgeMs: 16_000,
    },
    now
  );
  const active = q.dequeueNext(now);
  assert.equal(active?.id, 'btb_1');

  const dotRes = q.enqueue(
    {
      id: 'dot_1',
      eventKey: 'en:ball:1',
      eventType: 'dot',
      badge: '',
      text: '',
      language: 'en',
      priority: 5,
      tone: 'calm',
      overLabel: '',
      createdAtMs: now + 500,
      maxAgeMs: 12_000,
    },
    now + 500
  );
  assert.equal(dotRes.accepted, true);
  assert.equal(dotRes.shouldPreemptActive, true, 'Routine ball must preempt long between_ball clip');
});

test('CommentaryAudioEngine logs structured errors for suspended context, HTTP 404, decode failures, and play exceptions', async () => {
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
  };
  const prevWindow = g.window;

  let mode: 'suspended' | 'http404' | 'bad_decode' | 'throw_start' = 'suspended';
  const loggedCodes: string[] = [];

  class FakeAudioContext {
    public get state(): 'running' | 'suspended' {
      return mode === 'suspended' ? 'suspended' : 'running';
    }
    public currentTime = 1;
    public destination = {};
    public createGain() {
      return {
        gain: {
          value: 1,
          cancelScheduledValues: () => {},
          setValueAtTime: () => {},
          linearRampToValueAtTime: () => {},
          setTargetAtTime: () => {},
        },
        connect: () => {},
        disconnect: () => {},
      };
    }
    public createBufferSource() {
      return {
        buffer: null,
        onended: null,
        connect() {},
        disconnect() {},
        start() {
          if (mode === 'throw_start') {
            throw new Error('simulated start crash');
          }
        },
        stop() {},
      };
    }
    public async decodeAudioData() {
      if (mode === 'bad_decode') {
        throw new Error('EncodingError: corrupt MP3');
      }
      return { duration: 1.5 };
    }
    public async resume() {}
    public async close() {}
  }

  const soundSingleton = soundEngine as unknown as { ctx: AudioContext | null };
  const prevSoundCtx = soundSingleton.ctx;
  soundSingleton.ctx = null;

  g.window = {
    AudioContext: FakeAudioContext,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    const engine = new CommentaryAudioEngine(
      {
        onSpeakerChange: () => {},
        onTtsSuccess: () => {},
        onTtsFailure: () => {},
        onPlaybackComplete: () => {},
        onError: (entry) => loggedCodes.push(entry.code),
      },
      {
        fetchImpl: async () =>
          mode === 'http404'
            ? new Response('missing', { status: 404 })
            : new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }),
      }
    );

    const makeReq = (file: string, key: string) => ({
      eventKey: key,
      eventType: 'runs',
      language: 'en' as const,
      priority: 5 as const,
      tone: 'calm' as const,
      ballSeq: 1,
      createdAtMs: Date.now(),
      maxAgeMs: 10_000,
      source: 'local_clip' as const,
      turns: [{ speaker: 'lead' as const, file, delayMs: 0 }],
    });

    const origError = console.error;
    const origWarn = console.warn;
    console.error = () => {};
    console.warn = () => {};
    try {
      assert.equal(await engine.play(makeReq('en/a.mp3', 'k_susp')), false);
      assert.ok(loggedCodes.includes('context_suspended'));

      mode = 'http404';
      assert.equal(await engine.play(makeReq('en/missing.mp3', 'k_404')), false);
      assert.ok(loggedCodes.includes('fetch_http_error'));
      assert.ok(loggedCodes.includes('sequence_failed'));

      mode = 'bad_decode';
      assert.equal(await engine.play(makeReq('en/corrupt.mp3', 'k_decode')), false);
      assert.ok(loggedCodes.includes('decode_failed'));

      mode = 'throw_start';
      assert.equal(await engine.play(makeReq('en/startfail.mp3', 'k_start')), false);
      assert.ok(loggedCodes.includes('play_exception'));
    } finally {
      console.error = origError;
      console.warn = origWarn;
    }

    assert.ok(engine.getErrorLog().length >= 5);
    engine.clearErrorLog();
    assert.equal(engine.getErrorLog().length, 0);
    engine.destroy();
  } finally {
    soundSingleton.ctx = prevSoundCtx;
    if (prevWindow === undefined) {
      delete g.window;
    } else {
      g.window = prevWindow;
    }
  }
});

test('Hindi pacing speaks much less on routine dots/singles than English while keeping big moments at 100% and English unchanged', () => {
  const mkRng = (seed = 42) => {
    let s = seed;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
  };

  const makeCtx = (overrides: Partial<CommentaryMatchContext> = {}): CommentaryMatchContext => ({
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 42,
    wickets: 1,
    legalBalls: 36,
    maxOvers: 20,
    targetRuns: null,
    strikerName: 'रोहित',
    strikerRuns: 24,
    strikerBalls: 18,
    nonStrikerName: 'कोहली',
    bowlerName: 'स्टार्क',
    bowlerStyle: 'fast',
    partnershipRuns: 26,
    partnershipBalls: 20,
    previousBallRuns: 1,
    previousBallWasWicket: false,
    previousBallWasBoundary: false,
    consecutiveDots: 0,
    recentWicketsIn12Balls: 0,
    isPowerplay: false,
    inningsNum: 1,
    ...overrides,
  });

  const enPacing = new CommentaryPacing(mkRng(12345));
  const hiPacing = new CommentaryPacing(mkRng(12345));

  // Routine dot ball & single speaking rates across 200 samples
  let enDotSpoken = 0;
  let hiDotSpoken = 0;
  let enSingleSpoken = 0;
  let hiSingleSpoken = 0;
  let enMandatorySpoken = 0;
  let hiMandatorySpoken = 0;

  for (let i = 0; i < 200; i += 1) {
    const ctx = makeCtx({ consecutiveDots: i % 3 === 0 ? 1 : 0 });
    if (enPacing.evaluate({ eventType: 'dot', ctx, consecutiveSilentBalls: 1, timeSinceLastSpokenMs: 3_000, lang: 'en', runs: 0 }).shouldSpeak) {
      enDotSpoken += 1;
    }
    if (hiPacing.evaluate({ eventType: 'dot', ctx, consecutiveSilentBalls: 1, timeSinceLastSpokenMs: 3_000, lang: 'hi', runs: 0 }).shouldSpeak) {
      hiDotSpoken += 1;
    }
    if (enPacing.evaluate({ eventType: 'runs', ctx, consecutiveSilentBalls: 1, timeSinceLastSpokenMs: 3_000, lang: 'en', runs: 1 }).shouldSpeak) {
      enSingleSpoken += 1;
    }
    if (hiPacing.evaluate({ eventType: 'runs', ctx, consecutiveSilentBalls: 1, timeSinceLastSpokenMs: 3_000, lang: 'hi', runs: 1 }).shouldSpeak) {
      hiSingleSpoken += 1;
    }
  }

  for (const ev of ['wicket', 'four', 'six', 'over_complete', 'fifty', 'century', 'innings_break', 'match_win']) {
    const ctx = makeCtx();
    if (enPacing.evaluate({ eventType: ev, ctx, consecutiveSilentBalls: 0, timeSinceLastSpokenMs: 500, lang: 'en' }).shouldSpeak) {
      enMandatorySpoken += 1;
    }
    if (hiPacing.evaluate({ eventType: ev, ctx, consecutiveSilentBalls: 0, timeSinceLastSpokenMs: 500, lang: 'hi' }).shouldSpeak) {
      hiMandatorySpoken += 1;
    }
  }

  // English routine baseline stays intact (high), Hindi stays calm & selective
  assert.ok(enDotSpoken >= 100, `Expected EN dot frequency unchanged (~120+), got ${enDotSpoken}/200`);
  assert.ok(hiDotSpoken <= 40, `Expected HI dots mostly silent, got ${hiDotSpoken}/200`);
  assert.ok(hiSingleSpoken <= 55, `Expected HI singles occasional, got ${hiSingleSpoken}/200`);
  assert.ok(hiDotSpoken < enDotSpoken * 0.4, `HI dots (${hiDotSpoken}) must be far quieter than EN (${enDotSpoken})`);
  assert.equal(enMandatorySpoken, 8);
  assert.equal(hiMandatorySpoken, 8);

  // Confirm omitted lang matches 'en' exactly
  const pDefault = new CommentaryPacing(() => 0.75);
  const pEn = new CommentaryPacing(() => 0.75);
  const probeCtx = makeCtx({ consecutiveDots: 0 });
  assert.deepEqual(
    pDefault.evaluate({ eventType: 'dot', ctx: probeCtx, consecutiveSilentBalls: 2, timeSinceLastSpokenMs: 2_500 }),
    pEn.evaluate({ eventType: 'dot', ctx: probeCtx, consecutiveSilentBalls: 2, timeSinceLastSpokenMs: 2_500, lang: 'en' })
  );
});

test('Hindi phrase library is diverse, pure Devanagari, avoids immediate repeats, trims redundant scores, and covers all topics', () => {
  const lm = new CommentaryLanguageManager();
  let s = 99;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  const gen = new CommentaryGenerator(lm, rng);

  const ctx: CommentaryMatchContext = {
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 78,
    wickets: 2,
    legalBalls: 48,
    maxOvers: 20,
    targetRuns: 150,
    runsNeeded: 72,
    ballsRemaining: 72,
    requiredRunRate: 6.0,
    currentRunRate: 9.75,
    strikerName: 'रोहित',
    strikerRuns: 41,
    strikerBalls: 24,
    strikerStrikeRate: 171,
    nonStrikerName: 'विराट',
    nonStrikerRuns: 22,
    nonStrikerBalls: 16,
    bowlerName: 'स्टार्क',
    bowlerStyle: 'fast',
    bowlerRunsConceded: 19,
    bowlerWickets: 1,
    partnershipRuns: 45,
    partnershipBalls: 26,
    previousBallRuns: 1,
    previousBallWasWicket: false,
    previousBallWasBoundary: false,
    consecutiveDots: 0,
    recentWicketsIn12Balls: 0,
    isPowerplay: false,
    inningsNum: 2,
  };

  const buckets: Array<{ name: string; outcome: ShotOutcome; minUnique: number; count: number }> = [
    { name: 'dot', outcome: makeOutcome({ runs: 0 }), minUnique: 6, count: 12 },
    { name: 'defense', outcome: makeOutcome({ runs: 0, shotLabel: 'Defense' }), minUnique: 5, count: 10 },
    { name: 'beaten', outcome: makeOutcome({ runs: 0, contactResult: 'MISS', timing: 'MISSED' }), minUnique: 6, count: 12 },
    { name: 'one', outcome: makeOutcome({ runs: 1 }), minUnique: 6, count: 12 },
    { name: 'two', outcome: makeOutcome({ runs: 2 }), minUnique: 5, count: 10 },
    { name: 'four', outcome: makeOutcome({ runs: 4, isFour: true, shotLabel: 'Cover Drive' }), minUnique: 7, count: 14 },
    { name: 'six', outcome: makeOutcome({ runs: 6, isSix: true, distanceM: 84, shotLabel: 'Pull Shot' }), minUnique: 7, count: 14 },
    { name: 'wicket_bowled', outcome: makeOutcome({ runs: 0, dismissal: 'BOWLED' }), minUnique: 6, count: 10 },
    { name: 'wicket_caught', outcome: makeOutcome({ runs: 0, dismissal: 'CAUGHT', caughtBy: 'कोहली' }), minUnique: 6, count: 10 },
    { name: 'wicket_lbw', outcome: makeOutcome({ runs: 0, dismissal: 'LBW' }), minUnique: 5, count: 8 },
    { name: 'wide', outcome: makeOutcome({ runs: 1, isWide: true }), minUnique: 5, count: 8 },
    { name: 'noball', outcome: makeOutcome({ runs: 1, isNoBall: true }), minUnique: 4, count: 6 },
  ];

  const latinRe = /[A-Za-z]/;
  for (const b of buckets) {
    const lines: string[] = [];
    for (let i = 0; i < b.count; i += 1) {
      const line = gen.generateBallCommentary(b.outcome, makeDelivery(), ctx, 'hi').text;
      assert.ok(!latinRe.test(line), `Unexpected Latin character in HI ${b.name}: ${line}`);
      if (i > 0) {
        assert.notEqual(line, lines[i - 1], `Immediate duplicate HI ${b.name} line: ${line}`);
      }
      lines.push(line);
    }
    const uniqueCount = new Set(lines).size;
    assert.ok(uniqueCount >= b.minUnique, `HI ${b.name} expected >=${b.minUnique} unique lines, got ${uniqueCount}`);
  }

  // Verify Hindi trimRedundantScore removes redundant score tails when includeScore=false
  const decision: CommentaryDecision = {
    shouldSpeak: true,
    category: 'live_ball',
    topic: 'ball_action',
    priority: 1,
    tone: 'climactic',
    conversationStyle: 'short_exchange',
    startingSpeaker: 'lead',
    targetTurns: 2,
    shouldContinueThread: false,
    yieldToLiveBall: false,
    factVerified: true,
    reason: 'test',
  };
  let foundTrimmed = false;
  for (let i = 0; i < 12; i += 1) {
    const turns = gen.generateConversationalBallDialogue({
      outcome: makeOutcome({ runs: 0, dismissal: 'BOWLED' }),
      delivery: makeDelivery(),
      ctx,
      lang: 'hi',
      decision,
      speakerSequence: ['lead', 'analyst'],
      includeScore: false,
      useStrikerName: true,
      useBowlerName: true,
    });
    if (!turns[0].text.includes('78 पर 2')) {
      foundTrimmed = true;
    }
    assert.ok(!/स्कोर\s+78\s+पर\s+2/.test(turns[0].text), `Redundant HI score was not trimmed: ${turns[0].text}`);
  }
  assert.ok(foundTrimmed);

  // Verify all HI topic exchanges return pure Devanagari, topic-specific lines
  const topics = [
    'bowler_spell',
    'batter_form',
    'partnership',
    'chase_equation',
    'final_overs',
    'powerplay_tactics',
    'field_restrictions',
    'over_review',
    'new_batter',
    'momentum_shift',
    'drinks_break',
    'innings_break',
    'collapse',
    'match_conclusion',
    'milestone',
  ] as const;
  const firstLines = new Set<string>();
  for (const topic of topics) {
    const turns = gen.generateConversationalTopicDialogue({
      topic,
      ctx,
      lang: 'hi',
      decision: { ...decision, topic, conversationStyle: 'short_exchange' },
      speakerSequence: ['lead', 'analyst'],
      includeScore: true,
      extra: { overNumber: 8, overRuns: 9, overWickets: 1, batterName: 'रोहित', bowlerName: 'स्टार्क', nextBowlerName: 'ज़म्पा', winnerTeam: 'भारत' },
    });
    assert.ok(turns.length >= 2);
    for (const t of turns) {
      assert.ok(!latinRe.test(t.text), `Unexpected Latin character in HI topic ${topic}: ${t.text}`);
    }
    firstLines.add(turns[0].text);
  }
  assert.ok(firstLines.size >= 14, `Expected topic-specific HI openings, got only ${firstLines.size} unique out of ${topics.length}`);
});

test('Hindi CommentaryClipSelector avoids immediate back-to-back repeats even on 1-clip subTypes while EN stays unchanged', () => {
  const entries = [
    {
      id: 'hi_dot_def_1',
      lang: 'hi' as const,
      eventType: 'dot',
      subType: 'defended',
      phase: ['any' as const],
      pressure: ['any' as const],
      tone: 'calm' as const,
      format: 'solo' as const,
      cooldownGroup: 'dot_a',
      available: true,
      clips: [{ speaker: 'lead' as const, file: 'hi/dot_def_1.mp3', estimatedMs: 2500 }],
    },
    {
      id: 'hi_dot_press_1',
      lang: 'hi' as const,
      eventType: 'dot',
      subType: 'dot_pressure',
      phase: ['any' as const],
      pressure: ['any' as const],
      tone: 'calm' as const,
      format: 'solo' as const,
      cooldownGroup: 'dot_b',
      available: true,
      clips: [{ speaker: 'lead' as const, file: 'hi/dot_press_1.mp3', estimatedMs: 2500 }],
    },
    {
      id: 'hi_dot_press_2',
      lang: 'hi' as const,
      eventType: 'dot',
      subType: 'dot_pressure',
      phase: ['any' as const],
      pressure: ['any' as const],
      tone: 'calm' as const,
      format: 'solo' as const,
      cooldownGroup: 'dot_c',
      available: true,
      clips: [{ speaker: 'lead' as const, file: 'hi/dot_press_2.mp3', estimatedMs: 2500 }],
    },
    {
      id: 'hi_dot_press_3',
      lang: 'hi' as const,
      eventType: 'dot',
      subType: 'dot_pressure',
      phase: ['any' as const],
      pressure: ['any' as const],
      tone: 'calm' as const,
      format: 'solo' as const,
      cooldownGroup: 'dot_d',
      available: true,
      clips: [{ speaker: 'lead' as const, file: 'hi/dot_press_3.mp3', estimatedMs: 2500 }],
    },
  ];

  const selector = new CommentaryClipSelector(entries, () => 0.5);
  const picked: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const chosen = selector.select({
      lang: 'hi',
      eventType: 'dot',
      subType: 'defended',
      phase: 'middle',
      pressure: 'medium',
      preferPair: false,
    });
    assert.ok(chosen);
    if (i > 0) {
      assert.notEqual(chosen.id, picked[i - 1], `HI clip selector repeated ${chosen.id} back-to-back`);
    }
    picked.push(chosen.id);
  }
  assert.equal(new Set(picked).size, 4, `Expected HI selector to rotate all 4 available dot clips, got ${picked.join(', ')}`);
});

test('Hindi between-ball gap uses longer quiet breathing room and topic cooldown than English', () => {
  const pacing = new CommentaryPacing(() => 0.5);
  const engine = new CommentaryDecisionEngine(pacing, () => 0.5);
  const mem = new CommentaryMemoryManager();
  const ctx: CommentaryMatchContext = {
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 30,
    wickets: 1,
    legalBalls: 24,
    maxOvers: 20,
    targetRuns: null,
    strikerName: 'Rohit',
    strikerRuns: 18,
    strikerBalls: 14,
    nonStrikerName: 'Kohli',
    bowlerName: 'Starc',
    bowlerStyle: 'fast',
    partnershipRuns: 20,
    partnershipBalls: 16,
    previousBallRuns: 1,
    previousBallWasWicket: false,
    previousBallWasBoundary: false,
    consecutiveDots: 0,
    recentWicketsIn12Balls: 0,
    isPowerplay: true,
    inningsNum: 1,
  };

  // At 1500ms quiet time: English talks cleanly, Hindi waits for breathing room
  const enDec = engine.evaluateBetweenBallGap({
    ctx,
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 24,
    timeSinceLastSpokenMs: 1_500,
    lang: 'en',
  });
  const hiDecEarly = engine.evaluateBetweenBallGap({
    ctx,
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 24,
    timeSinceLastSpokenMs: 1_500,
    lang: 'hi',
  });
  const hiDecReady = engine.evaluateBetweenBallGap({
    ctx,
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 24,
    timeSinceLastSpokenMs: 4_000,
    lang: 'hi',
    consecutiveSilentBalls: 2,
  });

  assert.equal(enDec.shouldSpeak, true);
  assert.equal(hiDecEarly.shouldSpeak, false);
  assert.equal(hiDecEarly.reason, 'too_soon_after_last_speech');
  assert.equal(hiDecReady.shouldSpeak, true);
  assert.ok(hiDecReady.targetTurns >= 2, 'Expected two-commentator Hindi conversation');
});

test('Hindi quiet-period conversations respect dots, over breaks, singles spacing, post-boundary/wicket suppression, and topic rotation', () => {
  const pacing = new CommentaryPacing(() => 0.4);
  const engine = new CommentaryDecisionEngine(pacing, () => 0.4);
  const mem = new CommentaryMemoryManager();

  const baseCtx: CommentaryMatchContext = {
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 64,
    wickets: 2,
    legalBalls: 42,
    maxOvers: 20,
    targetRuns: 155,
    runsNeeded: 91,
    ballsRemaining: 78,
    requiredRunRate: 7.0,
    currentRunRate: 9.1,
    strikerName: 'रोहित',
    strikerRuns: 32,
    strikerBalls: 22,
    strikerStrikeRate: 145,
    nonStrikerName: 'कोहली',
    nonStrikerRuns: 19,
    nonStrikerBalls: 14,
    bowlerName: 'स्टार्क',
    bowlerStyle: 'fast',
    bowlerRunsConceded: 21,
    bowlerWickets: 1,
    partnershipRuns: 36,
    partnershipBalls: 24,
    previousBallRuns: 0,
    previousBallWasWicket: false,
    previousBallWasBoundary: false,
    consecutiveDots: 0,
    recentWicketsIn12Balls: 0,
    isPowerplay: false,
    inningsNum: 2,
    momentum: 'balanced',
  };

  // 1. After a boundary or wicket, DO NOT launch a conversation during normal play
  const afterBoundary = engine.evaluateBetweenBallGap({
    ctx: { ...baseCtx, previousBallWasBoundary: true, previousBallRuns: 4 },
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 42,
    timeSinceLastSpokenMs: 5_000,
    lang: 'hi',
    consecutiveSilentBalls: 2,
  });
  assert.equal(afterBoundary.shouldSpeak, false);
  assert.equal(afterBoundary.reason, 'hi_post_big_moment_cooldown');

  const afterWicket = engine.evaluateBetweenBallGap({
    ctx: { ...baseCtx, previousBallWasWicket: true },
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 42,
    timeSinceLastSpokenMs: 6_000,
    lang: 'hi',
    consecutiveSilentBalls: 3,
  });
  assert.equal(afterWicket.shouldSpeak, false);
  assert.equal(afterWicket.reason, 'hi_post_big_moment_cooldown');

  // 2. Single silent ball during routine singles/doubles waits for a real quiet period
  const singleWait = engine.evaluateBetweenBallGap({
    ctx: { ...baseCtx, previousBallRuns: 1, consecutiveDots: 0 },
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 43,
    timeSinceLastSpokenMs: 4_000,
    lang: 'hi',
    consecutiveSilentBalls: 1,
  });
  assert.equal(singleWait.shouldSpeak, false);
  assert.equal(singleWait.reason, 'hi_wait_for_longer_quiet');

  // 3. Long dot-ball sequence triggers analytical bowling conversation
  const dotStreak = engine.evaluateBetweenBallGap({
    ctx: { ...baseCtx, consecutiveDots: 3, momentum: 'bowling_squeeze' },
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 45,
    timeSinceLastSpokenMs: 4_500,
    lang: 'hi',
    consecutiveSilentBalls: 3,
  });
  assert.equal(dotStreak.shouldSpeak, true);
  assert.equal(dotStreak.topic, 'bowler_spell');
  assert.ok(dotStreak.targetTurns >= 2);

  // 4. Cooldown prevents back-to-back conversations after only 1 ball
  const tooClose = engine.evaluateBetweenBallGap({
    ctx: { ...baseCtx, consecutiveDots: 3 },
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 46,
    timeSinceLastSpokenMs: 5_000,
    lang: 'hi',
    consecutiveSilentBalls: 3,
    lastBetweenBallBallSeq: 45,
    lastConversationTopic: 'bowler_spell',
  });
  assert.equal(tooClose.shouldSpeak, false);
  assert.equal(tooClose.reason, 'hi_conversation_cooldown');

  // 5. After 3+ balls, rotates to a DIFFERENT topic
  const rotated = engine.evaluateBetweenBallGap({
    ctx: { ...baseCtx, consecutiveDots: 2, momentum: 'bowling_squeeze' },
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'ready',
    ballSeq: 49,
    timeSinceLastSpokenMs: 5_000,
    lang: 'hi',
    consecutiveSilentBalls: 2,
    lastBetweenBallBallSeq: 45,
    lastConversationTopic: 'bowler_spell',
  });
  assert.equal(rotated.shouldSpeak, true);
  assert.notEqual(rotated.topic, 'bowler_spell');

  // 6. Over break naturally allows conversation after 1.8s+
  const overBreak = engine.evaluateBetweenBallGap({
    ctx: { ...baseCtx, previousBallWasBoundary: true },
    memory: mem,
    activeThread: null,
    lifecyclePhase: 'over_break',
    ballSeq: 48,
    timeSinceLastSpokenMs: 2_100,
    lang: 'hi',
    lastBetweenBallBallSeq: 45,
    lastConversationTopic: 'field_restrictions',
  });
  assert.equal(overBreak.shouldSpeak, true);
  assert.equal(overBreak.topic, 'over_review');
  assert.ok(overBreak.targetTurns >= 2);

  // 7. Varied Hindi conversation scripts are pure Devanagari and not stuck on one exchange
  const gen = new CommentaryGenerator(new CommentaryLanguageManager(), () => 0.25);
  const bowlerOpenings = new Set<string>();
  const batterOpenings = new Set<string>();
  const latinRe = /[A-Za-z]/;
  for (let i = 0; i < 4; i += 1) {
    const bTurns = gen.generateConversationalTopicDialogue({
      topic: 'bowler_spell',
      ctx: baseCtx,
      lang: 'hi',
      decision: dotStreak,
      speakerSequence: ['lead', 'analyst'],
      includeScore: false,
    });
    const btTurns = gen.generateConversationalTopicDialogue({
      topic: 'batter_form',
      ctx: baseCtx,
      lang: 'hi',
      decision: { ...dotStreak, topic: 'batter_form' },
      speakerSequence: ['analyst', 'lead'],
      includeScore: false,
    });
    for (const t of [...bTurns, ...btTurns]) {
      assert.ok(!latinRe.test(t.text), `Unexpected Latin letter in HI conversation: ${t.text}`);
    }
    assert.equal(bTurns[1].delayMs, 480);
    bowlerOpenings.add(bTurns[0].text);
    batterOpenings.add(btTurns[0].text);
  }
  assert.ok(bowlerOpenings.size >= 3, `Expected varied bowler_spell HI openings, got ${bowlerOpenings.size}`);
  assert.ok(batterOpenings.size >= 3, `Expected varied batter_form HI openings, got ${batterOpenings.size}`);
});

test('Active Hindi between_ball conversation stops cleanly when bowler runup or delivery starts (no overlap)', async () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'public/audio/commentary/commentaryClips.json'), 'utf8')
  ) as CommentaryClipManifest;
  const hiPods = manifest.entries.filter((e) => e.lang === 'hi' && e.eventType === 'between_ball' && e.available);
  assert.ok(hiPods.length >= 20, `Expected 20 available HI two-speaker podcasts, found ${hiPods.length}`);
  for (const pod of hiPods) {
    const speakers = new Set(pod.clips.map((c) => c.speaker));
    assert.ok(speakers.has('lead') && speakers.has('analyst'), `HI podcast ${pod.id} must have 2 distinct speakers`);
  }

  let cancelled = false;
  let speaking = true;
  const audioStub = new CommentaryAudioEngine(
    {
      onSpeakerChange: () => {},
      onTtsSuccess: () => {},
      onTtsFailure: () => {},
      onPlaybackComplete: () => {},
    },
    { fetchImpl: null }
  );
  audioStub.isSpeaking = () => speaking;
  audioStub.cancel = () => {
    cancelled = true;
    speaking = false;
  };

  const mgr = new CommentaryEventManager(
    { language: 'hi', enabled: true, volume: 0.9 },
    { offlineOnly: true, audio: audioStub, clipSelector: new CommentaryClipSelector(manifest) }
  );

  // Enqueue and activate a Hindi between_ball item simulating a playing conversation
  mgr.queue.enqueue({
    id: 'hi_btb_active',
    eventKey: 'hi:between_ball:10:1:bowler_spell',
    eventType: 'between_ball',
    badge: '',
    text: '',
    language: 'hi',
    priority: 4,
    tone: 'calm',
    overLabel: '',
    createdAtMs: Date.now(),
    maxAgeMs: 16_000,
  });
  mgr.queue.dequeueNext();

  // Starting the bowler's runup must cleanly stop the active Hindi quiet-period conversation
  mgr.setLifecyclePhase('runup');
  assert.equal(cancelled, true, 'Expected active Hindi between_ball conversation to cancel on runup');
  assert.equal(mgr.queue.getActive(), null);
  mgr.destroy();
});

test('Innings break commentary has priority 2, handles cancellation on resetInnings without error logs, and replays on unlock if blocked', async () => {
  const manifest = loadManifest();

  const decEngine = new CommentaryDecisionEngine(new CommentaryPacing());
  const breakDec = decEngine.evaluateSpecialEvent({
    eventType: 'innings_break',
    ctx: null,
    memory: new CommentaryMemoryManager(),
    ballSeq: 12,
    preferPair: true,
  });
  assert.equal(breakDec.priority, 2, 'innings_break must have high priority 2');

  const errorLogs: any[] = [];
  const originalError = console.error;
  console.error = (...args: any[]) => {
    errorLogs.push(args);
    originalError(...args);
  };

  let playbackResolved = false;
  let audioUnlockedState = false;

  const audioStub = new CommentaryAudioEngine(
    {
      onSpeakerChange: () => {},
      onTtsSuccess: () => {},
      onTtsFailure: () => {},
      onPlaybackComplete: () => {},
    },
    { fetchImpl: null }
  );
  audioStub.isAudioUnlocked = () => audioUnlockedState;
  audioStub.play = async () => {
    if (!audioUnlockedState) return false;
    playbackResolved = true;
    return true;
  };

  const mgr = new CommentaryEventManager(
    { language: 'hi', enabled: true, volume: 0.9 },
    {
      offlineOnly: true,
      audio: audioStub,
      clipSelector: new CommentaryClipSelector(manifest),
    }
  );

  // 1. When audio is not yet unlocked during innings break, it buffers to blockedOpeningPayload
  mgr.emitInningsBreak(17, 2);
  await new Promise((r) => setTimeout(r, 40));

  // Audio did not play because locked, but it must NOT produce an unhandled error log because it was saved for unlock replay
  const didNotPlayLogs = errorLogs.filter(
    (args) => typeof args[0] === 'string' && args[0].includes('Audio playback did not play')
  );
  assert.equal(didNotPlayLogs.length, 0, 'Blocked innings break must not log audio failure error');

  // 2. Unlocking audio replays the blocked innings break
  audioUnlockedState = true;
  const mgrPrivate = mgr as unknown as { replayBlockedOpening: () => void };
  mgrPrivate.replayBlockedOpening();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(playbackResolved, true, 'Innings break should play once unlocked');

  // 3. User immediately tapping 2nd innings resets innings cleanly without spurious errors
  mgr.resetInnings();
  assert.equal(
    errorLogs.filter(
      (args) => typeof args[0] === 'string' && args[0].includes('Audio playback did not play')
    ).length,
    0,
    'resetInnings() must never cause an active commentary line to log as unhandled playback failure'
  );

  console.error = originalError;
  mgr.destroy();
});

test('Production default commentary is 100% offline with zero Gemini/network calls across EN, HI, Off, major events, and repeated matches', async () => {
  const manifest = loadManifest();
  let networkCalls = 0;
  const spyFetch: typeof fetch = async () => {
    networkCalls += 1;
    throw new Error('Unexpected runtime network call in offline-only mode');
  };
  const played: Array<{ key: string; lang: string; source: string; files: string[] }> = [];
  const audioStub = {
    configure() {},
    setEnabled() {},
    setVolume() {},
    setPaused() {},
    cancel() {},
    destroy() {},
    isUnlocked() {
      return true;
    },
    isSpeaking() {
      return false;
    },
    getActiveSpeaker() {
      return null;
    },
    getErrorLog() {
      return [];
    },
    clearErrorLog() {},
    getPlaybackEpoch() {
      return 0;
    },
    preloadFiles() {},
    async play(req: { eventKey: string; language: string; source: string; turns: Array<{ file?: string }> }) {
      played.push({
        key: req.eventKey,
        lang: req.language,
        source: req.source,
        files: req.turns.map((t) => t.file || '').filter(Boolean),
      });
      return true;
    },
  } as unknown as import('./commentaryAudioEngine').CommentaryAudioEngine;

  const llmSpy = new CommentaryLlmClient({ baseUrl: 'https://example.test', fetchImpl: spyFetch });
  const mgr = new CommentaryEventManager(
    { language: 'en', enabled: true, volume: 0.9 },
    {
      clipSelector: new CommentaryClipSelector(manifest, () => 0.2),
      llmClient: llmSpy,
      audio: audioStub,
    }
  );

  // Default mode MUST be strictly offline
  assert.equal(mgr.getMode(), 'offline');
  assert.equal(mgr.connectivity.getEffectiveMode(), 'offline');

  const ctxBase = {
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 0,
    wickets: 0,
    legalBalls: 1,
    maxOvers: 2,
    targetRuns: null,
    strikerName: 'R. Sharma',
    strikerRuns: 0,
    strikerBalls: 1,
    nonStrikerName: 'V. Kohli',
    nonStrikerRuns: 0,
    nonStrikerBalls: 0,
    bowlerName: 'M. Starc',
    bowlerStyle: 'fast' as const,
    bowlerOvers: '0.1',
    bowlerRunsConceded: 0,
    bowlerWickets: 0,
    fieldPreset: 'balanced' as const,
    isPowerplay: true,
    inningsNum: 1 as const,
  };

  // Match 1 — English major events (Nitin lead + Jocelyn analyst offline studio clips)
  mgr.processDeliveryOutcome(makeOutcome({ runs: 4, isFour: true }), makeDelivery(), { ...ctxBase, runs: 4, legalBalls: 1 }, 1);
  mgr.processDeliveryOutcome(makeOutcome({ runs: 6, isSix: true }), makeDelivery(), { ...ctxBase, runs: 10, legalBalls: 2 }, 2);
  mgr.processDeliveryOutcome(makeOutcome({ runs: 0, dismissal: 'BOWLED' }), makeDelivery(), { ...ctxBase, runs: 10, wickets: 1, legalBalls: 3 }, 3);
  mgr.emitInningsBreak(18, 2);
  mgr.emitMatchEnd('India', false, 'by 8 wickets', 10);
  await new Promise((r) => setTimeout(r, 60));

  const enCount = played.filter((p) => p.lang === 'en').length;
  assert.ok(enCount >= 3, `Expected English studio clips to play, got ${enCount}`);
  assert.ok(played.every((p) => p.source === 'local_clip' && p.files.length > 0));

  // Repeated match reset + Hindi major events
  mgr.resetMatch();
  mgr.configure({ language: 'hi', enabled: true, volume: 0.9 });
  const beforeHi = played.length;
  mgr.processDeliveryOutcome(makeOutcome({ runs: 4, isFour: true }), makeDelivery(), { ...ctxBase, runs: 4, legalBalls: 1 }, 1);
  mgr.processDeliveryOutcome(makeOutcome({ runs: 6, isSix: true }), makeDelivery(), { ...ctxBase, runs: 10, legalBalls: 2 }, 2);
  mgr.processDeliveryOutcome(makeOutcome({ runs: 0, dismissal: 'CAUGHT' }), makeDelivery(), { ...ctxBase, runs: 10, wickets: 1, legalBalls: 3 }, 3);
  mgr.emitMatchEnd('India', false, '8 विकेट से', 10);
  await new Promise((r) => setTimeout(r, 60));

  const hiPlayed = played.slice(beforeHi);
  assert.ok(hiPlayed.length >= 2, `Expected Hindi studio clips to play, got ${hiPlayed.length}`);
  assert.ok(hiPlayed.every((p) => p.lang === 'hi' && p.source === 'local_clip' && p.files.length > 0));

  // Commentary Off — completely silent, zero calls
  mgr.configure({ language: 'off', enabled: false, volume: 0.9 });
  const beforeOff = played.length;
  mgr.processDeliveryOutcome(makeOutcome({ runs: 6, isSix: true }), makeDelivery(), { ...ctxBase, runs: 28, legalBalls: 5 }, 5);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(played.length, beforeOff, 'Commentary Off must not play any clip');
  assert.equal(mgr.getMode(), 'off');

  // Verify default CommentaryAudioEngine also blocks cloud TTS even if passed a cloud source
  const engine = new CommentaryAudioEngine(
    {
      onSpeakerChange() {},
      onTtsSuccess() {},
      onTtsFailure() {},
      onPlaybackComplete() {},
    },
    { baseUrl: 'https://example.test', fetchImpl: spyFetch }
  );
  const cloudOk = await engine.play({
    eventKey: 'test:cloud_blocked',
    eventType: 'four',
    language: 'en',
    priority: 3,
    tone: 'excited',
    ballSeq: 1,
    createdAtMs: Date.now(),
    maxAgeMs: 5_000,
    source: 'gemini_llm_tts',
    turns: [{ speaker: 'lead', text: 'Should never call cloud TTS.' }],
  });
  assert.equal(cloudOk, false, 'Default CommentaryAudioEngine must block cloud TTS requests');
  engine.destroy();

  // Zero network requests across the entire test
  assert.equal(networkCalls, 0, 'Expected zero runtime Gemini/network calls');
  mgr.destroy();
});







