import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pause,
  Volume2,
  VolumeX,
  Play,
  RotateCcw,
  Home,
  Flame,
  Crosshair,
  Flag,
  Camera,
  CameraOff,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { soundEngine } from '../game/audio';
import { loadBowlerSprites } from '../game/bowlerSprites';
import {
  getPitchGeom,
  projectPitch,
  renderFrame,
  screenToPitch,
  type Particle,
  type RenderState,
  type StumpDebris,
} from '../game/canvasRenderer';
import {
  FIELD_PRESETS,
  SHOTS,
  formatOvers,
  getShotDef,
  getStadium,
  getTeam,
} from '../game/data';
import {
  buildPlayerDelivery,
  evaluateShot,
  generateDelivery,
  simulateBotShot,
} from '../game/physics';
import {
  BowlingMotionDetector,
  SwingMotionDetector,
  drawPoseSkeleton,
  evaluateLivePresence,
  initPoseLandmarker,
  type CalibrationBaseline,
} from '../game/poseTracker';
import type {
  BallRecord,
  BowlingSide,
  BowlingStyle,
  DeliveryKind,
  DeliverySpec,
  FieldPresetId,
  InningsRole,
  MatchConfig,
  MatchResultSummary,
  SettingsState,
  ShotOutcome,
  ShotZone,
} from '../game/types';
import { CalibrationOverlay } from './CalibrationOverlay';
import { WagonWheel } from './WagonWheel';

interface MatchViewProps {
  config: MatchConfig;
  settings: SettingsState;
  cameraEnabled: boolean;
  onUpdateSettings: (patch: Partial<SettingsState>) => void;
  onComplete: (result: MatchResultSummary) => void;
  onExit: () => void;
  onRestart: () => void;
}

const BOWL_DELIVERIES: { kind: DeliveryKind; label: string; style: BowlingStyle }[] = [
  { kind: 'fast', label: 'Seam Up', style: 'fast' },
  { kind: 'inswing', label: 'Inswing', style: 'fast' },
  { kind: 'outswing', label: 'Outswing', style: 'fast' },
  { kind: 'yorker', label: 'Yorker', style: 'fast' },
  { kind: 'bouncer', label: 'Bouncer', style: 'fast' },
  { kind: 'off_spin', label: 'Off-Break', style: 'spin' },
  { kind: 'leg_spin', label: 'Leg-Break', style: 'spin' },
  { kind: 'googly', label: 'Googly', style: 'spin' },
];

function triggerHaptic(pattern: number | number[]) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore on unsupported browsers
  }
}

/**
 * Translates real bowling speed (kph) into thrilling yet playable POV flight duration.
 * 145+ kph fast deliveries feel genuinely urgent (~0.50s-0.68s) vs looping spin (~0.78s-1.00s).
 */
function computeFlightDuration(d: DeliverySpec | null, difficulty: SettingsState['difficulty']): number {
  if (!d) return 0.62;
  const diffScale = difficulty === 'legend' ? 0.86 : difficulty === 'pro' ? 1.0 : 1.16;
  if (d.style === 'spin') {
    const spinBase = 0.96 - ((d.speedKph - 80) / 24) * 0.14;
    return Math.max(0.68, spinBase * diffScale);
  }
  const fastBase = 0.68 - ((d.speedKph - 125) / 30) * 0.16;
  return Math.max(0.46, Math.min(0.76, fastBase * diffScale));
}

function getShotDirectionLabel(radarAngle: number, handedness: SettingsState['handedness']): string {
  const abs = Math.abs(radarAngle);
  if (abs <= 16) return 'DOWN THE GROUND';
  const offSide = handedness === 'RHB' ? radarAngle > 0 : radarAngle < 0;
  if (offSide) {
    if (abs <= 58) return 'EXTRA COVER';
    if (abs <= 105) return 'DEEP POINT';
    return 'THIRD MAN';
  }
  if (abs <= 58) return 'MID-WICKET';
  if (abs <= 105) return 'SQUARE LEG';
  return 'FINE LEG';
}

export function MatchView({
  config,
  settings,
  cameraEnabled,
  onUpdateSettings,
  onComplete,
  onExit,
  onRestart,
}: MatchViewProps) {
  const stadium = getStadium(config.stadiumId);
  const playerTeam = getTeam(config.playerTeamId);
  const opponentTeam = getTeam(config.opponentTeamId);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number>(0);

  // Camera & Pose Tracking refs
  const camStreamRef = useRef<MediaStream | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baselineRef = useRef<CalibrationBaseline | null>(null);
  const detectorRef = useRef<SwingMotionDetector>(new SwingMotionDetector());
  const bowlDetectorRef = useRef<BowlingMotionDetector>(new BowlingMotionDetector());
  const cameraReleaseQualityRef = useRef<number | null>(null);
  const lastPaceUiTsRef = useRef<number>(0);
  const poseRafRef = useRef<number | null>(null);
  const stopPoseLoopRef = useRef<(() => void) | null>(null);
  const hitstopRef = useRef<number>(0);
  const outOfFrameMsRef = useRef<number>(0);
  const recoverInFrameMsRef = useRef<number>(0);
  const outPausedUiRef = useRef<boolean>(false);

  const [showCalibration, setShowCalibration] = useState(cameraEnabled);
  const [cameraActive, setCameraActive] = useState(false);
  const [showPip, setShowPip] = useState(true);
  const [showFallbackPad, setShowFallbackPad] = useState(!cameraEnabled);
  const [lastCamSwing, setLastCamSwing] = useState<string | null>(null);
  const [lastCamBowl, setLastCamBowl] = useState<string | null>(null);
  const [camBowlPace, setCamBowlPace] = useState(0);
  const [camBowlKph, setCamBowlKph] = useState(112);
  const [outOfPositionBanner, setOutOfPositionBanner] = useState<{
    active: boolean;
    command: string;
  }>({ active: false, command: '' });

  // React UI state
  const [role, setRole] = useState<InningsRole>(config.role);
  const [inningsNum, setInningsNum] = useState<1 | 2>(1);
  const [inningsBreak, setInningsBreak] = useState<{
    title: string;
    firstScore: string;
    target: number;
    nextRole: InningsRole;
  } | null>(null);
  const [paused, setPaused] = useState(false);

  const [playerRuns, setPlayerRuns] = useState(0);
  const [playerWickets, setPlayerWickets] = useState(0);
  const [playerBalls, setPlayerBalls] = useState(0);

  const [opponentRuns, setOpponentRuns] = useState(0);
  const [opponentWickets, setOpponentWickets] = useState(0);
  const [opponentBalls, setOpponentBalls] = useState(0);

  const [targetRuns, setTargetRuns] = useState<number | null>(config.targetRuns ?? null);
  const [ballLog, setBallLog] = useState<BallRecord[]>([]);
  const [fieldPreset, setFieldPreset] = useState<FieldPresetId>(config.fieldPreset);
  const [lofted, setLofted] = useState(false);
  const [netsFilter, setNetsFilter] = useState<'mixed' | 'fast' | 'spin'>(config.netsFilter ?? 'mixed');

  const [currentDelivery, setCurrentDelivery] = useState<DeliverySpec | null>(null);
  const [lastOutcome, setLastOutcome] = useState<ShotOutcome | null>(null);
  const [commentary, setCommentary] = useState<string>(
    config.mode === 'nets'
      ? 'Nets session ready. Swing your arms or press Q/W/E & A/S/D!'
      : `${stadium.name} · ${stadium.pitchLabel}. Match underway!`
  );
  const timingMarkerRef = useRef<HTMLDivElement | null>(null);
  const releaseNeedleRef = useRef<HTMLDivElement | null>(null);
  const [phaseUi, setPhaseUi] = useState<RenderState['phase']>(
    config.role === 'batting' ? 'ready' : 'bowling_target'
  );

  // Bowling UI state
  const [bowlingSide, setBowlingSide] = useState<BowlingSide>('over');
  const [selectedBowlKind, setSelectedBowlKind] = useState<DeliveryKind>('yorker');
  const releaseDirRef = useRef<1 | -1>(1);
  const releaseValRef = useRef<number>(0.15);

  const simRef = useRef<{
    phase: RenderState['phase'];
    phaseTimer: number;
    phaseDuration: number;
    delivery: DeliverySpec | null;
    outcome: ShotOutcome | null;
    shotTriggered: boolean;
    activeShotZone: ShotZone | null;
    activeLofted: boolean;
    swingAnim: number;
    bouncePlayed: boolean;
    footstepIdx: number;
    umpireSignal: RenderState['umpireSignal'];
    umpireAnim: number;
    shake: number;
    flashAlpha: number;
    particles: Particle[];
    stumpDebris: StumpDebris[];
    stumpsBroken: boolean;
    targetX: number;
    targetZ: number;
    hoverX: number | null;
    hoverZ: number | null;
    pendingFinish: boolean;
    playerRuns: number;
    playerWickets: number;
    playerBalls: number;
    opponentRuns: number;
    opponentWickets: number;
    opponentBalls: number;
    targetRuns: number | null;
    role: InningsRole;
    inningsNum: 1 | 2;
    ballLog: BallRecord[];
    bowlingSide: BowlingSide;
    selectedBowlKind: DeliveryKind;
    netsFilter: 'mixed' | 'fast' | 'spin';
    fieldPreset: FieldPresetId;
    lofted: boolean;
    paused: boolean;
    calibrating: boolean;
    inningsBreak: boolean;
    outOfPosition: boolean;
    handedness: SettingsState['handedness'];
    difficulty: SettingsState['difficulty'];
    showBounceRing: boolean;
  }>({
    phase: config.role === 'batting' ? 'ready' : 'bowling_target',
    phaseTimer: 0,
    phaseDuration: 0.9,
    delivery: null,
    outcome: null,
    shotTriggered: false,
    activeShotZone: null,
    activeLofted: false,
    swingAnim: 0,
    bouncePlayed: false,
    footstepIdx: 0,
    umpireSignal: 'idle',
    umpireAnim: 0,
    shake: 0,
    flashAlpha: 0,
    particles: [],
    stumpDebris: [],
    stumpsBroken: false,
    targetX: 0.14,
    targetZ: 0.88,
    hoverX: null,
    hoverZ: null,
    pendingFinish: false,
    playerRuns: 0,
    playerWickets: 0,
    playerBalls: 0,
    opponentRuns: 0,
    opponentWickets: 0,
    opponentBalls: 0,
    targetRuns: config.targetRuns ?? null,
    role: config.role,
    inningsNum: 1,
    ballLog: [],
    bowlingSide: 'over',
    selectedBowlKind: 'yorker',
    netsFilter: config.netsFilter ?? 'mixed',
    fieldPreset: config.fieldPreset,
    lofted: false,
    paused: false,
    calibrating: cameraEnabled,
    inningsBreak: false,
    outOfPosition: false,
    handedness: settings.handedness,
    difficulty: settings.difficulty,
    showBounceRing: settings.showBounceRing,
  });

  // Preload realistic 2D bowler sprite sequence + stadium background immediately
  useEffect(() => {
    loadBowlerSprites();
    const img = new Image();
    img.src = stadium.image;
    bgImgRef.current = img;
  }, [stadium.image]);

  useEffect(() => {
    simRef.current.handedness = settings.handedness;
    simRef.current.difficulty = settings.difficulty;
    simRef.current.showBounceRing = settings.showBounceRing;
    soundEngine.configure(settings.soundEnabled, settings.crowdEnabled);
  }, [settings]);

  useEffect(() => {
    simRef.current.fieldPreset = fieldPreset;
  }, [fieldPreset]);

  useEffect(() => {
    simRef.current.lofted = lofted;
  }, [lofted]);

  useEffect(() => {
    simRef.current.bowlingSide = bowlingSide;
  }, [bowlingSide]);

  useEffect(() => {
    simRef.current.selectedBowlKind = selectedBowlKind;
  }, [selectedBowlKind]);

  useEffect(() => {
    simRef.current.netsFilter = netsFilter;
  }, [netsFilter]);

  useEffect(() => {
    simRef.current.paused = paused;
  }, [paused]);

  useEffect(() => {
    simRef.current.calibrating = showCalibration;
  }, [showCalibration]);

  useEffect(() => {
    simRef.current.inningsBreak = Boolean(inningsBreak);
  }, [inningsBreak]);

  // Ambient stadium crowd audio + cleanup camera tracks on unmount
  useEffect(() => {
    soundEngine.configure(settings.soundEnabled, settings.crowdEnabled);
    soundEngine.startAmbientCrowd();
    return () => {
      soundEngine.stopAmbientCrowd();
      if (stopPoseLoopRef.current) {
        stopPoseLoopRef.current();
        stopPoseLoopRef.current = null;
      }
      if (poseRafRef.current !== null) cancelAnimationFrame(poseRafRef.current);
      if (camStreamRef.current) {
        camStreamRef.current.getTracks().forEach((t) => t.stop());
        camStreamRef.current = null;
      }
    };
  }, []);

  const spawnBurst = useCallback((x: number, y: number, color: string, count: number, speed = 170) => {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (0.35 + Math.random() * 0.85) * speed;
      simRef.current.particles.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 40,
        life: 0.42 + Math.random() * 0.4,
        maxLife: 0.82,
        size: 2.2 + Math.random() * 3.2,
        color,
      });
    }
  }, []);

  const shatterStumps = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const g = getPitchGeom(canvas.clientWidth, canvas.clientHeight);
    const p = projectPitch(g, 0, 0.99);
    simRef.current.stumpsBroken = true;
    simRef.current.stumpDebris = [
      { x: p.px - 10, y: p.py - 56, vx: -135, vy: -210, rot: 0, vrot: -10, w: 18, h: 4.5, color: '#FF5722' },
      { x: p.px + 10, y: p.py - 56, vx: 165, vy: -185, rot: 0.4, vrot: 12, w: 18, h: 4.5, color: '#FF5722' },
      { x: p.px + 2, y: p.py - 40, vx: 95, vy: -155, rot: 0.2, vrot: 8, w: 6, h: 38, color: '#F3D299' },
    ];
    spawnBurst(p.px, p.py - 40, '#FDE68A', 16, 180);
  }, [spawnBurst]);

  const finishMatch = useCallback(
    (
      finalPlayerRuns: number,
      finalPlayerWkts: number,
      finalPlayerBalls: number,
      finalOppRuns: number,
      finalOppWkts: number,
      finalOppBalls: number,
      log: BallRecord[]
    ) => {
      if (simRef.current.pendingFinish) return;
      simRef.current.pendingFinish = true;

      let didWin: boolean | null = null;
      let isTie = false;
      let title = 'Session Complete';
      let subtitle = 'Great practice work in the nets.';

      if (config.mode !== 'nets') {
        if (config.mode === 'scenario') {
          const target = config.targetRuns ?? 18;
          if (config.role === 'batting') {
            didWin = finalPlayerRuns >= target;
            title = didWin ? 'Scenario Cleared' : 'Scenario Failed';
            subtitle = didWin
              ? `Chased ${target} in ${formatOvers(finalPlayerBalls)} overs!`
              : `Finished ${target - finalPlayerRuns} runs short.`;
          } else {
            didWin = finalOppRuns < target;
            title = didWin ? 'Victory Defended' : 'Target Reached';
            subtitle = didWin
              ? `Held ${opponentTeam.name} to ${finalOppRuns}/${finalOppWkts}!`
              : `${opponentTeam.name} chased it down.`;
          }
        } else {
          if (finalPlayerRuns > finalOppRuns) {
            didWin = true;
            const wicketsLeft = config.wicketsLimit - finalPlayerWkts;
            title = `${playerTeam.name} Win`;
            subtitle =
              simRef.current.role === 'batting' && simRef.current.inningsNum === 2
                ? `Won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}.`
                : `Won by ${finalPlayerRuns - finalOppRuns} run${finalPlayerRuns - finalOppRuns === 1 ? '' : 's'}.`;
          } else if (finalPlayerRuns < finalOppRuns) {
            didWin = false;
            title = `${opponentTeam.name} Win`;
            subtitle =
              simRef.current.role === 'bowling' && simRef.current.inningsNum === 2
                ? `Chased down with ${config.wicketsLimit - finalOppWkts} wickets in hand.`
                : `Fell short by ${finalOppRuns - finalPlayerRuns} run${finalOppRuns - finalPlayerRuns === 1 ? '' : 's'}.`;
          } else {
            didWin = false;
            isTie = true;
            title = 'Match Tied';
            subtitle = 'An extraordinary dead-heat finish.';
          }
        }
      }

      if (didWin) {
        soundEngine.playCrowdCheer('win');
      }

      const battingLogs = log.filter((b) => b.role === 'batting');
      const bowlingLogs = log.filter((b) => b.role === 'bowling');
      const summary: MatchResultSummary = {
        config,
        playerRuns: finalPlayerRuns,
        playerWickets: finalPlayerWkts,
        playerBalls: finalPlayerBalls,
        opponentRuns: finalOppRuns,
        opponentWickets: finalOppWkts,
        opponentBalls: finalOppBalls,
        didWin,
        isTie,
        title,
        subtitle,
        ballLog: log,
        bestTimingCount: battingLogs.filter((b) => b.timing === 'PERFECT').length,
        longestSixM: Math.max(0, ...battingLogs.filter((b) => b.isSix).map((b) => b.distanceM)),
        fours: battingLogs.filter((b) => b.isFour).length,
        sixes: battingLogs.filter((b) => b.isSix).length,
        wicketsTaken: bowlingLogs.filter((b) => Boolean(b.dismissal)).length,
      };
      onComplete(summary);
    },
    [config, onComplete, opponentTeam.name, playerTeam.name]
  );

  const commitOutcome = useCallback(
    (outcome: ShotOutcome, delivery: DeliverySpec) => {
      const s = simRef.current;
      s.outcome = outcome;
      s.phase = 'result';
      s.phaseTimer = 0;
      s.phaseDuration = outcome.isSix ? 2.4 : outcome.dismissal ? 2.25 : 2.15;
      s.umpireAnim = 0;

      const canvas = canvasRef.current;
      const g = canvas ? getPitchGeom(canvas.clientWidth, canvas.clientHeight) : null;
      if (outcome.dismissal === 'BOWLED') {
        s.umpireSignal = 'out';
        s.shake = 13;
        hitstopRef.current = 0.055;
        triggerHaptic([80, 40, 120]);
        shatterStumps();
        soundEngine.playBowled();
        soundEngine.playCrowdCheer('wicket');
      } else if (outcome.dismissal) {
        s.umpireSignal = 'out';
        s.shake = 7;
        triggerHaptic([50, 30, 70]);
        soundEngine.playBatCrack('edge');
        soundEngine.playCrowdCheer('wicket');
      } else if (outcome.isWide) {
        s.umpireSignal = 'wide';
      } else if (outcome.isSix) {
        s.umpireSignal = 'six';
        s.shake = 11;
        s.flashAlpha = 1;
        hitstopRef.current = 0.048;
        triggerHaptic([45, 25, 65, 25, 85]);
        soundEngine.playBatCrack('lofted');
        soundEngine.playCrowdCheer('six');
        if (g) spawnBurst(g.cx, g.botY - 120, '#FFC20F', 28, 260);
      } else if (outcome.isFour) {
        s.umpireSignal = 'four';
        s.shake = 7;
        s.flashAlpha = 0.78;
        hitstopRef.current = 0.036;
        triggerHaptic([32, 20, 48]);
        soundEngine.playBatCrack('perfect');
        soundEngine.playCrowdCheer('four');
        if (g) spawnBurst(g.cx, g.botY - 120, '#78FF06', 22, 220);
      } else if (outcome.distanceM > 0) {
        s.umpireSignal = 'idle';
        triggerHaptic(22);
        soundEngine.playBatCrack(outcome.timing === 'PERFECT' ? 'perfect' : 'good');
      } else {
        s.umpireSignal = 'idle';
      }

      const isLegal = !outcome.isWide;
      let pRuns = s.playerRuns;
      let pWkts = s.playerWickets;
      let pBalls = s.playerBalls;
      let oRuns = s.opponentRuns;
      let oWkts = s.opponentWickets;
      let oBalls = s.opponentBalls;

      const overIdx = Math.floor((s.role === 'batting' ? pBalls : oBalls) / 6);
      const ballInOver = ((s.role === 'batting' ? pBalls : oBalls) % 6) + (isLegal ? 1 : 0);

      if (s.role === 'batting') {
        pRuns += outcome.runs;
        if (outcome.dismissal) pWkts += 1;
        if (isLegal) pBalls += 1;
      } else {
        oRuns += outcome.runs;
        if (outcome.dismissal) oWkts += 1;
        if (isLegal) oBalls += 1;
      }

      s.playerRuns = pRuns;
      s.playerWickets = pWkts;
      s.playerBalls = pBalls;
      s.opponentRuns = oRuns;
      s.opponentWickets = oWkts;
      s.opponentBalls = oBalls;

      const record: BallRecord = {
        over: overIdx,
        ballInOver,
        runs: outcome.runs,
        isWide: outcome.isWide,
        isFour: outcome.isFour,
        isSix: outcome.isSix,
        dismissal: outcome.dismissal,
        shotLabel: outcome.shotLabel,
        timing: outcome.timing,
        deliveryLabel: delivery.label,
        speedKph: delivery.speedKph,
        distanceM: outcome.distanceM,
        radarAngle: outcome.radarAngle,
        radarDistFrac: outcome.radarDistFrac,
        commentary: outcome.commentary,
        role: s.role,
      };
      s.ballLog = [...s.ballLog, record];

      setPlayerRuns(pRuns);
      setPlayerWickets(pWkts);
      setPlayerBalls(pBalls);
      setOpponentRuns(oRuns);
      setOpponentWickets(oWkts);
      setOpponentBalls(oBalls);
      setBallLog(s.ballLog);
      setLastOutcome(outcome);
      setCommentary(outcome.commentary);
      setPhaseUi('result');
    },
    [shatterStumps, spawnBurst]
  );

  const triggerShot = useCallback(
    (zone: ShotZone, overrideLofted?: boolean) => {
      const s = simRef.current;
      if (s.role !== 'batting' || s.paused || s.calibrating || s.inningsBreak) return;
      if (s.shotTriggered) return;
      if (s.phase !== 'flight' && s.phase !== 'runup') return;
      if (!s.delivery) return;

      const isLoft = overrideLofted ?? s.lofted;
      s.shotTriggered = true;
      s.activeShotZone = zone;
      s.activeLofted = isLoft;
      s.swingAnim = 0.01;
      soundEngine.playWhoosh();

      const progress = s.phase === 'flight' ? s.phaseTimer / s.phaseDuration : -0.35;
      const timingDelta = Math.max(-1, Math.min(1, (progress - 0.85) / 0.38));

      const outcome = evaluateShot(
        s.delivery,
        zone,
        timingDelta,
        isLoft,
        config.stadiumId,
        s.handedness,
        s.difficulty,
        s.fieldPreset
      );
      commitOutcome(outcome, s.delivery);
    },
    [commitOutcome, config.stadiumId]
  );

  const startNextBallOrTransition = useCallback(() => {
    const s = simRef.current;
    const maxBalls = config.overs * 6;
    const maxWkts = config.wicketsLimit;

    if (config.mode === 'nets') {
      s.stumpsBroken = false;
      s.stumpDebris = [];
      s.umpireSignal = 'idle';
      s.shotTriggered = false;
      s.activeShotZone = null;
      s.bouncePlayed = false;
      s.footstepIdx = 0;
      s.delivery = generateDelivery(config.stadiumId, s.difficulty, s.netsFilter, false);
      s.outcome = null;
      s.phase = 'ready';
      s.phaseTimer = 0;
      s.phaseDuration = 0.65;
      setCurrentDelivery(s.delivery);
      setPhaseUi('ready');
      return;
    }

    const battingDone = s.role === 'batting' && (s.playerBalls >= maxBalls || s.playerWickets >= maxWkts);
    const bowlingDone = s.role === 'bowling' && (s.opponentBalls >= maxBalls || s.opponentWickets >= maxWkts);
    const targetChased =
      s.targetRuns !== null &&
      ((s.role === 'batting' && s.playerRuns >= s.targetRuns) ||
        (s.role === 'bowling' && s.opponentRuns >= s.targetRuns));

    if (targetChased) {
      finishMatch(s.playerRuns, s.playerWickets, s.playerBalls, s.opponentRuns, s.opponentWickets, s.opponentBalls, s.ballLog);
      return;
    }

    if (battingDone || bowlingDone) {
      if (config.twoInnings && s.inningsNum === 1) {
        const nextRole: InningsRole = s.role === 'batting' ? 'bowling' : 'batting';
        const firstRuns = s.role === 'batting' ? s.playerRuns : s.opponentRuns;
        const firstWkts = s.role === 'batting' ? s.playerWickets : s.opponentWickets;
        const target = firstRuns + 1;
        s.targetRuns = target;
        s.inningsNum = 2;
        s.role = nextRole;
        s.stumpsBroken = false;
        s.stumpDebris = [];
        s.umpireSignal = 'idle';
        setTargetRuns(target);
        setInningsNum(2);
        setRole(nextRole);
        setInningsBreak({
          title: 'Innings Complete',
          firstScore: `${s.role === 'bowling' ? playerTeam.name : opponentTeam.name} ${firstRuns}/${firstWkts}`,
          target,
          nextRole,
        });
        return;
      }

      finishMatch(s.playerRuns, s.playerWickets, s.playerBalls, s.opponentRuns, s.opponentWickets, s.opponentBalls, s.ballLog);
      return;
    }

    s.stumpsBroken = false;
    s.stumpDebris = [];
    s.umpireSignal = 'idle';
    s.shotTriggered = false;
    s.activeShotZone = null;
    s.bouncePlayed = false;
    s.footstepIdx = 0;
    s.outcome = null;

    if (s.role === 'batting') {
      const filter =
        config.mode === 'scenario' && config.scenarioId === 'yorker_test'
          ? 'yorker'
          : config.mode === 'scenario' && config.scenarioId === 'spin_web'
            ? 'spin'
            : config.mode === 'scenario' && config.scenarioId === 'last_over_18'
              ? 'fast'
              : 'mixed';
      s.delivery = generateDelivery(config.stadiumId, s.difficulty, filter, true);
      s.phase = 'ready';
      s.phaseTimer = 0;
      s.phaseDuration = 0.72;
      setCurrentDelivery(s.delivery);
      setPhaseUi('ready');
    } else {
      s.delivery = null;
      s.phase = 'bowling_target';
      s.phaseTimer = 0;
      setCurrentDelivery(null);
      setPhaseUi('bowling_target');
      setCommentary('Aim your delivery on the pitch grid, then lock in the release.');
    }
  }, [config, finishMatch, opponentTeam.name, playerTeam.name]);

  // First delivery setup on mount
  useEffect(() => {
    if (config.role === 'batting') {
      const filter =
        config.mode === 'nets'
          ? config.netsFilter ?? 'mixed'
          : config.scenarioId === 'yorker_test'
            ? 'yorker'
            : config.scenarioId === 'spin_web'
              ? 'spin'
              : config.scenarioId === 'last_over_18'
                ? 'fast'
                : 'mixed';
      const first = generateDelivery(config.stadiumId, settings.difficulty, filter, config.mode !== 'nets');
      simRef.current.delivery = first;
      simRef.current.phase = 'ready';
      simRef.current.phaseTimer = 0;
      simRef.current.phaseDuration = 0.85;
      setCurrentDelivery(first);
      setPhaseUi('ready');
    }
  }, [config]);

  // Start live in-match Pose Tracking loop once calibration locks
  const startLivePoseLoop = useCallback(
    async (stream: MediaStream, baseline: CalibrationBaseline) => {
      camStreamRef.current = stream;
      baselineRef.current = baseline;
      setCameraActive(true);
      setShowCalibration(false);
      simRef.current.calibrating = false;
      setShowFallbackPad(false);
      detectorRef.current.reset();
      bowlDetectorRef.current.reset();
      cameraReleaseQualityRef.current = null;

      if (pipVideoRef.current) {
        pipVideoRef.current.srcObject = stream;
        pipVideoRef.current.play().catch(() => {});
      }

      const landmarker = await initPoseLandmarker();

      if (stopPoseLoopRef.current) {
        stopPoseLoopRef.current();
        stopPoseLoopRef.current = null;
      }

      let active = true;
      let lastVideoTime = -1;
      let prevFrameTs = 0;
      let vfcId: number | null = null;
      outOfFrameMsRef.current = 0;
      recoverInFrameMsRef.current = 0;
      outPausedUiRef.current = false;
      simRef.current.outOfPosition = false;
      setOutOfPositionBanner({ active: false, command: '' });

      type VfcVideo = HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
        cancelVideoFrameCallback?: (id: number) => void;
      };

      const processVideoFrame = (ts: number) => {
        const video = pipVideoRef.current;
        const canvas = pipCanvasRef.current;
        if (!video || video.readyState < 2) return;
        if (video.currentTime === lastVideoTime) return;
        if (prevFrameTs > 0 && ts - prevFrameTs < 34) return;
        lastVideoTime = video.currentTime;

        const dtFrame = prevFrameTs > 0 ? Math.min(120, Math.max(10, ts - prevFrameTs)) : 34;
        prevFrameTs = ts;

        const results = landmarker.detectForVideo(video, ts);
        const lm = results.landmarks?.[0] ?? null;

        const s = simRef.current;
        const presence = evaluateLivePresence(lm);
        const shouldMonitorPos =
          !s.paused &&
          !s.calibrating &&
          !s.inningsBreak &&
          !s.pendingFinish &&
          (s.phase !== 'result' || outPausedUiRef.current);

        if (shouldMonitorPos) {
          if (!presence.inPosition) {
            recoverInFrameMsRef.current = 0;
            outOfFrameMsRef.current += dtFrame;

            if (!outPausedUiRef.current && outOfFrameMsRef.current >= 550) {
              outPausedUiRef.current = true;
              s.outOfPosition = true;
              // If paused mid-ball flight, rewind cleanly to ready so player isn't unfairly dismissed on return
              if (s.role === 'batting' && s.phase === 'flight' && !s.shotTriggered) {
                s.phase = 'ready';
                s.phaseTimer = 0;
                s.phaseDuration = 0.65;
                s.bouncePlayed = false;
                setPhaseUi('ready');
              }
              setOutOfPositionBanner({ active: true, command: presence.command });
              triggerHaptic(35);
            } else if (outPausedUiRef.current) {
              setOutOfPositionBanner((prev) =>
                prev.command === presence.command ? prev : { active: true, command: presence.command }
              );
            }
          } else {
            outOfFrameMsRef.current = 0;
            if (outPausedUiRef.current) {
              recoverInFrameMsRef.current += dtFrame;
              setOutOfPositionBanner((prev) =>
                prev.command === 'Back in position — Hold steady to resume…'
                  ? prev
                  : { active: true, command: 'Back in position — Hold steady to resume…' }
              );
              if (recoverInFrameMsRef.current >= 480) {
                outPausedUiRef.current = false;
                s.outOfPosition = false;
                recoverInFrameMsRef.current = 0;
                setOutOfPositionBanner({ active: false, command: '' });
                soundEngine.playCalibLock();
              }
            }
          }
        }

        let trail = detectorRef.current.getTrail();
        let accent = outPausedUiRef.current ? '#F59E0B' : '#38BDF8';

        if (s.role === 'batting') {
          const armed =
            !s.paused &&
            !s.calibrating &&
            !s.inningsBreak &&
            !s.outOfPosition &&
            (s.phase === 'flight' || (s.phase === 'runup' && s.phaseTimer / s.phaseDuration > 0.68));

          const swing = detectorRef.current.update(lm, baselineRef.current, s.handedness, ts, armed);
          if (swing) {
            const shotLabel = getShotDef(swing.zone).label;
            setLastCamSwing(`${shotLabel}${swing.lofted ? ' · LOFT' : ''}`);
            triggerShot(swing.zone, swing.lofted);
          }
          trail = detectorRef.current.getTrail();
          accent = armed ? '#78FF06' : '#38BDF8';
        } else {
          const bowlArmed =
            !s.paused &&
            !s.calibrating &&
            !s.inningsBreak &&
            !s.outOfPosition &&
            (s.phase === 'bowling_target' || s.phase === 'bowling_release');

          const res = bowlDetectorRef.current.update(
            lm,
            baselineRef.current,
            s.bowlingSide,
            ts,
            bowlArmed
          );

          if (ts - lastPaceUiTsRef.current >= 95) {
            lastPaceUiTsRef.current = ts;
            setCamBowlPace(res.paceEnergy);
            setCamBowlKph(res.projectedKph);
          }

          if (res.suggestedSide && res.suggestedSide !== s.bowlingSide) {
            s.bowlingSide = res.suggestedSide;
            setBowlingSide(res.suggestedSide);
            setLastCamBowl(res.suggestedSide === 'over' ? 'Over the wicket' : 'Around the wicket');
            soundEngine.playClick();
          }

          if (res.release) {
            const rel = res.release;
            const kindMeta =
              BOWL_DELIVERIES.find((d) => d.kind === s.selectedBowlKind) ?? BOWL_DELIVERIES[0];
            const delivery = buildPlayerDelivery(
              config.stadiumId,
              rel.side,
              kindMeta.style,
              kindMeta.kind,
              rel.targetX,
              rel.targetZ,
              rel.releaseQuality
            );
            delivery.speedKph =
              delivery.style === 'spin'
                ? Math.round(Math.max(80, Math.min(104, rel.speedKph * 0.68)))
                : Math.round(Math.max(122, Math.min(156, rel.speedKph)));

            cameraReleaseQualityRef.current = rel.releaseQuality;
            s.targetX = rel.targetX;
            s.targetZ = rel.targetZ;
            s.delivery = delivery;
            s.phase = 'flight';
            s.phaseTimer = 0;
            s.phaseDuration = computeFlightDuration(delivery, s.difficulty);
            s.bouncePlayed = false;
            s.shotTriggered = false;

            setCurrentDelivery(delivery);
            setPhaseUi('flight');
            setLastCamBowl(`${delivery.speedKph} kph · ${delivery.lengthBand}`);
            setCommentary(
              `${delivery.label} bowled at ${delivery.speedKph} kph (${delivery.lineBand.replace('_', ' ')}).`
            );
            triggerHaptic(22);
            soundEngine.playFootstep(1.1);
            soundEngine.playReleaseChime();
          }

          trail = bowlDetectorRef.current.getTrail();
          accent = bowlArmed ? (res.paceEnergy > 0.35 ? '#FFC20F' : '#78FF06') : '#38BDF8';
        }

        if (canvas) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth || 320;
            canvas.height = video.videoHeight || 240;
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            drawPoseSkeleton(ctx, canvas.width, canvas.height, lm, trail, accent, true);
          }
        }
      };

      const vfcVideo = pipVideoRef.current as VfcVideo | null;
      const supportsVfc = Boolean(vfcVideo && typeof vfcVideo.requestVideoFrameCallback === 'function');

      if (supportsVfc && vfcVideo?.requestVideoFrameCallback) {
        const onFrame = (now: number, meta: { mediaTime: number }) => {
          if (!active) return;
          processVideoFrame(meta.mediaTime ? meta.mediaTime * 1000 : now);
          const v = pipVideoRef.current as VfcVideo | null;
          if (active && v?.requestVideoFrameCallback) {
            vfcId = v.requestVideoFrameCallback(onFrame);
          }
        };
        vfcId = vfcVideo.requestVideoFrameCallback(onFrame);
      } else {
        const detectLoop = (ts: number) => {
          if (!active) return;
          processVideoFrame(ts);
          poseRafRef.current = requestAnimationFrame(detectLoop);
        };
        poseRafRef.current = requestAnimationFrame(detectLoop);
      }

      stopPoseLoopRef.current = () => {
        active = false;
        const v = pipVideoRef.current as VfcVideo | null;
        if (vfcId !== null && v?.cancelVideoFrameCallback) {
          v.cancelVideoFrameCallback(vfcId);
          vfcId = null;
        }
        if (poseRafRef.current !== null) {
          cancelAnimationFrame(poseRafRef.current);
          poseRafRef.current = null;
        }
      };
    },
    [config.stadiumId, triggerShot]
  );

  // Ensure PiP video attaches stream if toggled back visible
  useEffect(() => {
    if (showPip && cameraActive && pipVideoRef.current && camStreamRef.current) {
      if (pipVideoRef.current.srcObject !== camStreamRef.current) {
        pipVideoRef.current.srcObject = camStreamRef.current;
        pipVideoRef.current.play().catch(() => {});
      }
    }
  }, [showPip, cameraActive]);

  const handleCameraFallback = useCallback(() => {
    if (stopPoseLoopRef.current) {
      stopPoseLoopRef.current();
      stopPoseLoopRef.current = null;
    }
    if (poseRafRef.current !== null) {
      cancelAnimationFrame(poseRafRef.current);
      poseRafRef.current = null;
    }
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    outPausedUiRef.current = false;
    simRef.current.outOfPosition = false;
    setOutOfPositionBanner({ active: false, command: '' });
    setCameraActive(false);
    setShowCalibration(false);
    simRef.current.calibrating = false;
    setShowFallbackPad(true);
  }, []);

  const handleRecalibrate = useCallback(() => {
    if (stopPoseLoopRef.current) {
      stopPoseLoopRef.current();
      stopPoseLoopRef.current = null;
    }
    if (poseRafRef.current !== null) {
      cancelAnimationFrame(poseRafRef.current);
      poseRafRef.current = null;
    }
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    outPausedUiRef.current = false;
    simRef.current.outOfPosition = false;
    setOutOfPositionBanner({ active: false, command: '' });
    setCameraActive(false);
    setShowCalibration(true);
    simRef.current.calibrating = true;
  }, []);

  // Bowling actions
  const startReleaseMeter = useCallback(() => {
    const s = simRef.current;
    if (s.role !== 'bowling' || s.phase !== 'bowling_target') return;
    releaseValRef.current = 0.1;
    releaseDirRef.current = 1;
    s.phase = 'bowling_release';
    setPhaseUi('bowling_release');
    soundEngine.playClick();
  }, []);

  const releaseBowl = useCallback(() => {
    const s = simRef.current;
    if (s.role !== 'bowling' || s.phase !== 'bowling_release') return;
    cameraReleaseQualityRef.current = null;
    const val = releaseValRef.current;
    const quality = Math.max(0.15, 1 - Math.abs(val - 0.5) * 2.1);
    const kindMeta = BOWL_DELIVERIES.find((d) => d.kind === s.selectedBowlKind) ?? BOWL_DELIVERIES[0];
    const delivery = buildPlayerDelivery(
      config.stadiumId,
      s.bowlingSide,
      kindMeta.style,
      kindMeta.kind,
      s.targetX,
      s.targetZ,
      quality
    );
    s.delivery = delivery;
    s.phase = 'flight';
    s.phaseTimer = 0;
    s.phaseDuration = computeFlightDuration(delivery, s.difficulty);
    s.bouncePlayed = false;
    s.shotTriggered = false;
    setCurrentDelivery(delivery);
    setPhaseUi('flight');
    triggerHaptic(22);
    soundEngine.playReleaseChime();
    setCommentary(`${delivery.label} delivered at ${delivery.speedKph} kph!`);
  }, [config.stadiumId]);

  // Keyboard fallback shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();

      if (k === 'escape' || k === 'p') {
        if (!showCalibration) setPaused((prev) => !prev);
        return;
      }

      if (simRef.current.paused || simRef.current.calibrating || simRef.current.inningsBreak) return;

      if (simRef.current.role === 'batting') {
        if (k === ' ' || k === 'shift') {
          e.preventDefault();
          setLofted((prev) => !prev);
          soundEngine.playClick();
          return;
        }
        const map: Record<string, ShotZone> = {
          q: 'back_leg',
          w: 'back_middle',
          e: 'back_off',
          a: 'front_leg',
          s: 'front_middle',
          d: 'front_off',
          arrowleft: simRef.current.handedness === 'RHB' ? 'front_leg' : 'front_off',
          arrowright: simRef.current.handedness === 'RHB' ? 'front_off' : 'front_leg',
          arrowup: 'back_middle',
          arrowdown: 'front_middle',
        };
        if (map[k]) {
          e.preventDefault();
          triggerShot(map[k]);
        }
      } else {
        if (k === ' ' || k === 'enter') {
          e.preventDefault();
          if (simRef.current.phase === 'bowling_target') startReleaseMeter();
          else if (simRef.current.phase === 'bowling_release') releaseBowl();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [releaseBowl, showCalibration, startReleaseMeter, triggerShot]);

  // Main 60fps requestAnimationFrame loop
  useEffect(() => {
    const tick = (ts: number) => {
      if (!lastTsRef.current) lastTsRef.current = ts;
      const dt = Math.min(0.05, (ts - lastTsRef.current) / 1000);
      lastTsRef.current = ts;

      const s = simRef.current;

      if (!s.paused && !s.calibrating && !s.inningsBreak && !s.outOfPosition) {
        if (hitstopRef.current > 0) {
          hitstopRef.current = Math.max(0, hitstopRef.current - dt);
        } else {
        s.shake = Math.max(0, s.shake - dt * 26);
        s.flashAlpha = Math.max(0, s.flashAlpha - dt * 2.8);
        if (s.swingAnim > 0 && s.swingAnim < 1) {
          s.swingAnim = Math.min(1, s.swingAnim + dt * 3.8);
        }
        if (s.umpireSignal !== 'idle') {
          s.umpireAnim = Math.min(1, s.umpireAnim + dt * 1.4);
        }

        s.particles = s.particles.filter((p) => {
          p.life -= dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vy += 320 * dt;
          return p.life > 0;
        });

        if (s.stumpsBroken) {
          for (const d of s.stumpDebris) {
            d.x += d.vx * dt;
            d.y += d.vy * dt;
            d.vy += 580 * dt;
            d.rot += d.vrot * dt;
          }
        }

        if (s.phase === 'bowling_release') {
          releaseValRef.current += releaseDirRef.current * 1.65 * dt;
          if (releaseValRef.current >= 1) {
            releaseValRef.current = 1;
            releaseDirRef.current = -1;
          } else if (releaseValRef.current <= 0) {
            releaseValRef.current = 0;
            releaseDirRef.current = 1;
          }
          if (releaseNeedleRef.current) {
            releaseNeedleRef.current.style.left = `${releaseValRef.current * 100}%`;
          }
        }

        if (s.phase === 'ready') {
          s.phaseTimer += dt;
          if (s.phaseTimer >= s.phaseDuration) {
            s.phase = 'runup';
            s.phaseTimer = 0;
            s.phaseDuration = 0.96; // Snappy, intense 2D bowler charge
            s.footstepIdx = 0;
            setPhaseUi('runup');
          }
        } else if (s.phase === 'runup') {
          s.phaseTimer += dt;
          const rp = s.phaseTimer / s.phaseDuration;
          // Rhythmic stride footsteps synchronized with bowler sprite frames!
          const stepMarks = [0.18, 0.38, 0.56, 0.72, 0.88];
          if (s.footstepIdx < stepMarks.length && rp >= stepMarks[s.footstepIdx]) {
            soundEngine.playFootstep(0.65 + rp * 0.65);
            s.footstepIdx += 1;
          }
          if (s.phaseTimer >= s.phaseDuration) {
            s.phase = 'flight';
            s.phaseTimer = 0;
            s.phaseDuration = computeFlightDuration(s.delivery, s.difficulty);
            triggerHaptic(18);
            soundEngine.playReleaseChime();
            setPhaseUi('flight');
            if (timingMarkerRef.current) {
              timingMarkerRef.current.style.left = '0%';
            }
          }
        } else if (s.phase === 'flight') {
          s.phaseTimer += dt;
          const prog = s.phaseTimer / s.phaseDuration;
          if (timingMarkerRef.current) {
            timingMarkerRef.current.style.left = `${Math.min(100, prog * 100)}%`;
          }

          if (s.delivery && !s.bouncePlayed && prog >= s.delivery.bounceZ - 0.08 && s.delivery.bounceZ < 0.96) {
            s.bouncePlayed = true;
            soundEngine.playBounce();
            const canvas = canvasRef.current;
            if (canvas) {
              const g = getPitchGeom(canvas.clientWidth, canvas.clientHeight);
              const bp = projectPitch(g, s.delivery.bounceX, s.delivery.bounceZ);
              spawnBurst(bp.px, bp.py, '#E5D3B3', 10, 105);
            }
          }

          if (prog >= 1.06 && s.delivery) {
            if (s.role === 'batting' && !s.shotTriggered) {
              const outcome = evaluateShot(
                s.delivery,
                null,
                1,
                false,
                config.stadiumId,
                s.handedness,
                s.difficulty,
                s.fieldPreset
              );
              commitOutcome(outcome, s.delivery);
            } else if (s.role === 'bowling' && !s.shotTriggered) {
              s.shotTriggered = true;
              const releaseQuality =
                cameraReleaseQualityRef.current ??
                Math.max(0.15, 1 - Math.abs(releaseValRef.current - 0.5) * 2.1);
              cameraReleaseQualityRef.current = null;
              const outcome = simulateBotShot(
                s.delivery,
                releaseQuality,
                config.stadiumId,
                s.difficulty,
                s.fieldPreset
              );
              s.swingAnim = 0.01;
              commitOutcome(outcome, s.delivery);
            }
          }
        } else if (s.phase === 'result') {
          s.phaseTimer += dt;
          if (s.phaseTimer >= s.phaseDuration) {
            startNextBallOrTransition();
          }
        }
        }
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const isMob =
          /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
        const dpr = Math.min(window.devicePixelRatio || 1, isMob ? 1.75 : 2);
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderFrame(ctx, w, h, bgImgRef.current, {
            stadiumId: config.stadiumId,
            playerTeam,
            opponentTeam,
            role: s.role,
            handedness: s.handedness,
            fieldPreset: s.fieldPreset,
            showBounceRing: s.showBounceRing,
            phase: s.phase,
            phaseProgress: s.phaseDuration > 0 ? Math.min(1, s.phaseTimer / s.phaseDuration) : 0,
            delivery: s.delivery,
            outcome: s.outcome,
            activeShotZone: s.activeShotZone,
            activeLofted: s.activeLofted,
            swingAnimProgress: s.swingAnim,
            umpireSignal: s.umpireSignal,
            umpireAnim: s.umpireAnim,
            shake: s.shake,
            flashAlpha: s.flashAlpha,
            particles: s.particles,
            stumpDebris: s.stumpDebris,
            stumpsBroken: s.stumpsBroken,
            bowlingSide: s.bowlingSide,
            targetX: s.targetX,
            targetZ: s.targetZ,
            hoverX: s.hoverX,
            hoverZ: s.hoverZ,
            nowMs: ts,
          });
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [commitOutcome, config.stadiumId, opponentTeam, playerTeam, spawnBurst, startNextBallOrTransition]);

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (role !== 'bowling' || phaseUi !== 'bowling_target') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const hit = screenToPitch(getPitchGeom(rect.width, rect.height), e.clientX - rect.left, e.clientY - rect.top);
    simRef.current.hoverX = hit ? hit.x : null;
    simRef.current.hoverZ = hit ? hit.z : null;
  };

  const handleCanvasClick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (role !== 'bowling' || phaseUi !== 'bowling_target') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const hit = screenToPitch(getPitchGeom(rect.width, rect.height), e.clientX - rect.left, e.clientY - rect.top);
    if (hit) {
      simRef.current.targetX = hit.x;
      simRef.current.targetZ = hit.z;
      soundEngine.playClick();
    }
  };

  const activeRoleBalls = ballLog.filter((b) => b.role === role);
  const currentOverNum = Math.floor((role === 'batting' ? playerBalls : opponentBalls) / 6);
  const overBalls = activeRoleBalls.filter((b) => b.over === currentOverNum).slice(-7);

  const runsNeeded =
    targetRuns !== null
      ? Math.max(0, targetRuns - (role === 'batting' ? playerRuns : opponentRuns))
      : null;
  const ballsRemaining =
    config.mode === 'nets'
      ? null
      : Math.max(0, config.overs * 6 - (role === 'batting' ? playerBalls : opponentBalls));

  const battingBalls = ballLog.filter((b) => b.role === 'batting');

  const topRowShots =
    settings.handedness === 'RHB' ? [SHOTS[0], SHOTS[1], SHOTS[2]] : [SHOTS[2], SHOTS[1], SHOTS[0]];
  const botRowShots =
    settings.handedness === 'RHB' ? [SHOTS[3], SHOTS[4], SHOTS[5]] : [SHOTS[5], SHOTS[4], SHOTS[3]];

  const activeTeamScore = role === 'batting' ? playerRuns : opponentRuns;
  const activeTeamWkts = role === 'batting' ? playerWickets : opponentWickets;
  const activeTeamBalls = role === 'batting' ? playerBalls : opponentBalls;
  const activeTeamObj = role === 'batting' ? playerTeam : opponentTeam;

  return (
    <div className="relative w-full h-screen overflow-hidden bg-[#090F1B] select-none">
      {/* Live 60fps First-Person VR Cricket Canvas */}
      <canvas
        ref={canvasRef}
        onPointerMove={handleCanvasPointerMove}
        onPointerDown={handleCanvasClick}
        className={`w-full h-full block ${
          role === 'bowling' && phaseUi === 'bowling_target' ? 'cursor-crosshair' : 'cursor-default'
        }`}
      />

      {/* TOP BROADCAST SCOREBOARD BAR */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 p-3 sm:p-4 flex items-start justify-between gap-3">
        <div className="pointer-events-auto flex items-center gap-3 sm:gap-5 rounded-xl bg-[#090F1B]/86 backdrop-blur-md border border-white/12 px-3.5 sm:px-5 py-2.5">
          <div className="flex items-center gap-2.5">
            <span
              className="w-2.5 h-8 rounded-sm shrink-0"
              style={{ backgroundColor: activeTeamObj.primary }}
            />
            <div>
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-semibold text-slate-300">{activeTeamObj.short}</span>
                <span className="font-display text-3xl leading-none text-white tabular-nums">
                  {activeTeamScore}/{activeTeamWkts}
                </span>
                <span className="font-mono-num text-xs text-slate-400">
                  {formatOvers(activeTeamBalls)}
                  {config.mode !== 'nets' ? `/${config.overs}` : ''}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                {runsNeeded !== null && ballsRemaining !== null
                  ? `Need ${runsNeeded} off ${ballsRemaining} · ${role === 'batting' ? 'Chasing' : 'Defending'}`
                  : config.mode === 'nets'
                    ? `Nets Practice · ${stadium.city}`
                    : `${stadium.city} · ${inningsNum === 1 ? '1st' : '2nd'} Innings`}
              </div>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 pl-4 border-l border-white/12">
            {overBalls.length === 0 ? (
              <span className="text-xs text-slate-500 font-mono-num">Over {currentOverNum + 1}</span>
            ) : (
              overBalls.map((b, i) => (
                <span
                  key={i}
                  className={`w-6 h-6 rounded-full text-[11px] font-bold font-mono-num flex items-center justify-center ${
                    b.dismissal
                      ? 'bg-red-500/90 text-white'
                      : b.isSix
                        ? 'bg-[#FFC20F] text-[#090F1B]'
                        : b.isFour
                          ? 'bg-[#78FF06] text-[#090F1B]'
                          : b.isWide
                            ? 'bg-sky-500/80 text-white'
                            : 'bg-white/12 text-slate-200'
                  }`}
                >
                  {b.dismissal ? 'W' : b.isWide ? 'Wd' : b.runs}
                </span>
              ))
            )}
          </div>
        </div>

        {/* Right Controls */}
        <div className="pointer-events-auto flex items-center gap-2">
          {config.mode === 'nets' && (
            <div className="hidden md:flex items-center rounded-lg bg-[#090F1B]/86 backdrop-blur-md border border-white/12 p-1 text-xs">
              {(['mixed', 'fast', 'spin'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setNetsFilter(f)}
                  className={`px-2.5 py-1 rounded capitalize transition-colors cursor-pointer ${
                    netsFilter === f
                      ? 'bg-[#78FF06] text-[#090F1B] font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          )}

          <button
            onClick={cameraActive ? handleRecalibrate : () => setShowCalibration(true)}
            title={cameraActive ? 'Recalibrate camera stance' : 'Enable camera tracking'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg backdrop-blur-md border text-xs font-semibold transition-colors cursor-pointer ${
              cameraActive
                ? 'bg-[#0F261A]/88 border-[#78FF06]/60 text-[#78FF06]'
                : 'bg-[#090F1B]/86 border-white/12 text-slate-200 hover:text-white'
            }`}
          >
            {cameraActive ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
            <span className="hidden sm:inline">{cameraActive ? 'Cam On' : 'Enable Cam'}</span>
          </button>

          {role === 'batting' && (
            <button
              onClick={() =>
                onUpdateSettings({ handedness: settings.handedness === 'RHB' ? 'LHB' : 'RHB' })
              }
              title="Switch batting handedness"
              className="px-3 py-2 rounded-lg bg-[#090F1B]/86 backdrop-blur-md border border-white/12 text-xs font-mono-num font-bold text-slate-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              {settings.handedness}
            </button>
          )}

          <button
            onClick={() => onUpdateSettings({ soundEnabled: !settings.soundEnabled })}
            aria-label="Toggle sound"
            className="p-2 rounded-lg bg-[#090F1B]/86 backdrop-blur-md border border-white/12 text-slate-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            onClick={() => setPaused((p) => !p)}
            aria-label="Pause match"
            className="p-2 rounded-lg bg-[#090F1B]/86 backdrop-blur-md border border-white/12 text-slate-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Pause className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* LIVE OUT-OF-POSITION AUTO-PAUSE COMMAND BANNER */}
      {outOfPositionBanner.active && !showCalibration && !paused && !inningsBreak && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-30 w-[92%] max-w-xl pointer-events-auto">
          <div className="rounded-xl border border-amber-400/70 bg-[#090F1B]/94 backdrop-blur-md px-4 py-3 shadow-2xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-amber-300 uppercase tracking-wide">
                  Match Auto-Paused · Out of Position
                </div>
                <div className="text-sm font-medium text-white leading-snug">
                  {outOfPositionBanner.command}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCameraFallback}
              className="self-start sm:self-center px-3 py-1.5 rounded-lg border border-white/15 bg-white/8 text-xs font-semibold text-slate-200 hover:bg-white/15 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Switch to Keys
            </button>
          </div>
        </div>
      )}

      {/* LIVE DELIVERY SPEED GUN */}
      {!outOfPositionBanner.active && currentDelivery && (phaseUi === 'runup' || phaseUi === 'flight' || phaseUi === 'result') && (
        <div className="pointer-events-none absolute top-20 sm:top-5 left-1/2 -translate-x-1/2 z-20 hidden sm:flex items-center gap-2 rounded-lg bg-[#090F1B]/82 backdrop-blur-md border border-white/12 px-3.5 py-1.5 text-xs">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: currentDelivery.color }} />
          <span className="font-semibold text-white">{currentDelivery.label}</span>
          <span className="text-slate-500">·</span>
          <span className="font-mono-num text-[#78FF06] font-bold">{currentDelivery.speedKph} kph</span>
          {phaseUi === 'result' && lastOutcome && lastOutcome.exitSpeedKph > 0 && (
            <>
              <span className="text-slate-500">→</span>
              <span className="font-mono-num text-[#FFC20F] font-bold">
                {lastOutcome.exitSpeedKph} kph off bat
              </span>
            </>
          )}
        </div>
      )}

      {/* POST-SHOT CORNER WAGON WHEEL RADAR */}
      <div className="pointer-events-none hidden lg:flex flex-col items-center absolute right-4 top-20 z-20 rounded-xl bg-[#090F1B]/78 backdrop-blur-md border border-white/10 p-2.5">
        <WagonWheel
          balls={battingBalls}
          fieldPreset={fieldPreset}
          handedness={settings.handedness}
          size={136}
          highlightLast={phaseUi === 'result'}
        />
        <div className="mt-1.5 text-[10px] font-mono-num text-slate-400">
          {lastOutcome && lastOutcome.distanceM > 0
            ? `${lastOutcome.distanceM}m · ${lastOutcome.exitSpeedKph} kph`
            : `${FIELD_PRESETS[fieldPreset].label} Field`}
        </div>
      </div>

      {/* COMPACT LIVE WEBCAM PiP WITH SKELETON & MOTION TRAIL */}
      {cameraActive && (
        <div className="absolute left-3 sm:left-4 bottom-20 sm:bottom-4 z-20 flex flex-col gap-1.5">
          {showPip && (
            <div
              className={`relative w-36 sm:w-48 aspect-[4/3] rounded-xl overflow-hidden border bg-black shadow-xl ${
                role === 'bowling' && camBowlPace > 0.35
                  ? 'border-[#FFC20F]/75'
                  : 'border-[#78FF06]/55'
              }`}
            >
              <video
                ref={pipVideoRef}
                playsInline
                muted
                className="w-full h-full object-cover -scale-x-100 opacity-82"
              />
              <canvas
                ref={pipCanvasRef}
                className="absolute inset-0 w-full h-full object-cover pointer-events-none"
              />
              {role === 'bowling' && (
                <div className="absolute inset-x-0 top-0 p-1.5 bg-gradient-to-b from-black/80 to-transparent">
                  <div className="flex items-center justify-between text-[9px] font-mono-num text-slate-200 mb-0.5">
                    <span>PACE</span>
                    <span className="text-[#FFC20F] font-bold">{camBowlKph} KPH</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#78FF06] to-[#FFC20F] transition-all duration-75"
                      style={{ width: `${Math.round(Math.min(1, camBowlPace) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 px-2 py-1 bg-gradient-to-t from-black/88 to-transparent flex items-center justify-between text-[10px] font-mono-num text-slate-200">
                <span className="truncate">
                  {role === 'batting'
                    ? lastCamSwing ?? 'Swing to hit'
                    : lastCamBowl ?? 'Jog: pace · Whip: bowl'}
                </span>
              </div>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setShowPip((v) => !v)}
              className="px-2 py-1 rounded bg-[#090F1B]/85 border border-white/15 text-[10px] font-medium text-slate-200 hover:text-white cursor-pointer"
            >
              {showPip ? 'Hide Cam' : 'Show Cam'}
            </button>
            <button
              onClick={handleRecalibrate}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#090F1B]/85 border border-white/15 text-[10px] font-medium text-slate-200 hover:text-white cursor-pointer"
            >
              <RefreshCw className="w-2.5 h-2.5" />
              Recalibrate
            </button>
            {role === 'batting' && (
              <button
                onClick={() => setShowFallbackPad((v) => !v)}
                className="px-2 py-1 rounded bg-[#090F1B]/85 border border-white/15 text-[10px] font-medium text-slate-200 hover:text-white cursor-pointer"
              >
                {showFallbackPad ? 'Hide Keys' : 'Show Keys'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* DRAMATIC RESULT CALLOUT BANNER */}
      {phaseUi === 'result' && lastOutcome && (
        <div className="pointer-events-none absolute inset-x-0 top-[18%] z-20 flex flex-col items-center text-center px-4">
          <div
            className={`font-display text-6xl sm:text-8xl leading-none drop-shadow-[0_6px_24px_rgba(0,0,0,0.85)] ${
              lastOutcome.dismissal
                ? 'text-red-500'
                : lastOutcome.isSix
                  ? 'text-[#FFC20F]'
                  : lastOutcome.isFour
                    ? 'text-[#78FF06]'
                    : lastOutcome.isWide
                      ? 'text-sky-300'
                      : 'text-white'
            }`}
          >
            {lastOutcome.dismissal
              ? `${lastOutcome.dismissal}!`
              : lastOutcome.isSix
                ? 'SIX!'
                : lastOutcome.isFour
                  ? 'FOUR!'
                  : lastOutcome.isWide
                    ? 'WIDE'
                    : lastOutcome.runs === 0
                      ? 'DOT BALL'
                      : `${lastOutcome.runs} RUN${lastOutcome.runs > 1 ? 'S' : ''}`}
          </div>
          <div className="mt-1 px-3 py-1 rounded bg-[#090F1B]/80 text-xs font-mono-num text-slate-100">
            {lastOutcome.timing}
            {lastOutcome.shotLabel ? ` · ${lastOutcome.shotLabel}` : ''}
            {lastOutcome.distanceM > 4
              ? ` · ${getShotDirectionLabel(lastOutcome.radarAngle, settings.handedness)}`
              : ''}
            {lastOutcome.distanceM > 0 ? ` · ${lastOutcome.distanceM}m` : ''}
          </div>
        </div>
      )}

      {/* BOTTOM CONTROLS AREA */}
      <div className="absolute inset-x-0 bottom-0 z-10 p-3 sm:p-4 flex flex-col items-center gap-2 pointer-events-none">
        {/* Live Commentary Line */}
        <div className="max-w-xl text-center px-3 py-1 rounded bg-[#090F1B]/72 backdrop-blur-sm text-xs text-slate-200 truncate">
          {commentary}
        </div>

        {/* BATTING HUD: Timing Bar + Optional/Fallback 6-Zone Shot Pad */}
        {role === 'batting' && (
          <div className="pointer-events-auto w-full max-w-2xl flex flex-col gap-2">
            {/* Sweet-Spot Timing Meter */}
            <div className="relative h-3 rounded-full bg-[#090F1B]/85 border border-white/15 overflow-hidden">
              <div
                className="absolute inset-y-0 bg-[#78FF06]/28 border-x border-[#78FF06]/70"
                style={{ left: '72%', width: '24%' }}
              />
              <div className="absolute inset-y-0 w-0.5 bg-[#78FF06]" style={{ left: '84%' }} />
              {phaseUi === 'flight' && (
                <div
                  ref={timingMarkerRef}
                  className="absolute top-0 bottom-0 w-3 -ml-1.5 rounded-full bg-white shadow-[0_0_12px_#78FF06] will-change-[left]"
                  style={{ left: '0%' }}
                />
              )}
            </div>

            {showFallbackPad && (
              <div className="flex items-stretch gap-2">
                <div className="grid grid-cols-3 gap-1.5 flex-1">
                  {[...topRowShots, ...botRowShots].map((shot) => {
                    const isIdeal =
                      settings.difficulty === 'club' &&
                      currentDelivery &&
                      (phaseUi === 'flight' || phaseUi === 'runup') &&
                      shot.idealLengths.includes(currentDelivery.lengthBand);
                    const active = simRef.current.activeShotZone === shot.id && phaseUi === 'result';

                    return (
                      <button
                        key={shot.id}
                        onPointerDown={() => triggerShot(shot.id)}
                        className={`min-h-[48px] sm:min-h-[52px] px-2 sm:px-3 py-1.5 rounded-lg border text-left transition-all cursor-pointer flex flex-col justify-center ${
                          active
                            ? 'bg-[#78FF06] border-[#78FF06] text-[#090F1B]'
                            : isIdeal
                              ? 'bg-[#10221A]/92 border-[#78FF06]/65 text-white hover:bg-[#163125]'
                              : 'bg-[#090F1B]/86 border-white/15 text-white hover:bg-[#152238]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs sm:text-sm font-semibold leading-tight truncate">
                            {shot.label}
                          </span>
                          <span
                            className={`hidden sm:inline font-mono-num text-[10px] px-1 rounded ${
                              active ? 'bg-[#090F1B]/20 text-[#090F1B]' : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            {shot.keyHint}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-mono-num ${
                            active ? 'text-[#090F1B]/75' : 'text-slate-400'
                          }`}
                        >
                          {shot.foot} · {shot.side}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  onClick={() => {
                    setLofted((v) => !v);
                    soundEngine.playClick();
                  }}
                  className={`w-20 sm:w-24 rounded-lg border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                    lofted
                      ? 'bg-[#FFC20F] border-[#FFC20F] text-[#090F1B]'
                      : 'bg-[#090F1B]/86 border-white/15 text-slate-200 hover:bg-[#152238]'
                  }`}
                >
                  <Flame className="w-5 h-5" />
                  <span className="text-xs font-bold leading-none">LOFT</span>
                  <span
                    className={`text-[10px] font-mono-num ${
                      lofted ? 'text-[#090F1B]/75' : 'text-slate-400'
                    }`}
                  >
                    {lofted ? 'ON' : 'SPACE'}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* BOWLING HUD */}
        {role === 'bowling' && (
          <div className="pointer-events-auto w-full max-w-3xl rounded-xl bg-[#090F1B]/88 backdrop-blur-md border border-white/14 p-3 flex flex-col gap-2.5">
            {phaseUi === 'bowling_release' ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#78FF06] font-semibold">Release Point Meter</span>
                  <span className="font-mono-num text-slate-400">Tap BOWL or Space at center</span>
                </div>
                <div className="relative h-5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="absolute inset-y-0 bg-[#78FF06]/35 border-x border-[#78FF06]"
                    style={{ left: '40%', width: '20%' }}
                  />
                  <div className="absolute inset-y-0 w-1 bg-[#78FF06]" style={{ left: '49.5%' }} />
                  <div
                    ref={releaseNeedleRef}
                    className="absolute top-0 bottom-0 w-3 -ml-1.5 rounded bg-white shadow-[0_0_12px_#78FF06] will-change-[left]"
                    style={{ left: '15%' }}
                  />
                </div>
                <button
                  onClick={releaseBowl}
                  className="w-full py-2.5 rounded-lg bg-[#78FF06] text-[#090F1B] font-bold text-sm hover:brightness-105 transition-all cursor-pointer"
                >
                  Release Ball
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {(['over', 'around'] as const).map((s) => (
                      <button
                        key={s}
                        onClick={() => setBowlingSide(s)}
                        className={`px-2.5 py-1 rounded text-xs font-medium capitalize cursor-pointer ${
                          bowlingSide === s
                            ? 'bg-white text-[#090F1B]'
                            : 'bg-white/10 text-slate-300 hover:text-white'
                        }`}
                      >
                        {s} wicket
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <Crosshair className="w-3.5 h-3.5 text-[#78FF06]" />
                    {cameraActive
                      ? `Raise hand: side · Whip arm: bowl (${camBowlKph} kph)`
                      : 'Tap pitch to aim'}
                  </div>
                  <button
                    onClick={startReleaseMeter}
                    disabled={phaseUi !== 'bowling_target'}
                    className="px-4 py-1.5 rounded-lg bg-[#78FF06] text-[#090F1B] font-bold text-xs disabled:opacity-40 cursor-pointer"
                  >
                    Start Run-Up
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {BOWL_DELIVERIES.map((d) => (
                    <button
                      key={d.kind}
                      onClick={() => setSelectedBowlKind(d.kind)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                        selectedBowlKind === d.kind
                          ? d.style === 'spin'
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-[#78FF06]/15 border-[#78FF06] text-[#78FF06]'
                          : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* STANCE CALIBRATION OVERLAY */}
      {showCalibration && (
        <CalibrationOverlay
          onCalibrated={startLivePoseLoop}
          onFallback={handleCameraFallback}
        />
      )}

      {/* INNINGS BREAK OVERLAY */}
      {inningsBreak && (
        <div className="absolute inset-0 z-40 bg-[#090F1B]/82 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0F192E] p-6 text-center">
            <Flag className="w-9 h-9 text-[#FFC20F] mx-auto mb-2" />
            <h2 className="font-display text-4xl text-white">{inningsBreak.title}</h2>
            <p className="text-sm text-slate-300 mt-1">{inningsBreak.firstScore}</p>
            <div className="my-5 py-4 rounded-xl bg-white/5 border border-white/10">
              <div className="text-xs text-slate-400">2nd Innings Target</div>
              <div className="font-display text-5xl text-[#78FF06] tabular-nums">
                {inningsBreak.target}
              </div>
              <div className="text-xs text-slate-300 mt-1">
                {inningsBreak.nextRole === 'batting'
                  ? `You bat now — chase ${inningsBreak.target} in ${config.overs} overs`
                  : `You bowl now — defend ${inningsBreak.target - 1} in ${config.overs} overs`}
              </div>
            </div>
            <button
              onClick={() => {
                setInningsBreak(null);
                if (inningsBreak.nextRole === 'batting') {
                  const first = generateDelivery(config.stadiumId, settings.difficulty, 'mixed', true);
                  simRef.current.delivery = first;
                  simRef.current.phase = 'ready';
                  simRef.current.phaseTimer = 0;
                  simRef.current.phaseDuration = 0.85;
                  simRef.current.shotTriggered = false;
                  setCurrentDelivery(first);
                  setPhaseUi('ready');
                  if (cameraEnabled && !cameraActive) {
                    setShowCalibration(true);
                    simRef.current.calibrating = true;
                  }
                } else {
                  bowlDetectorRef.current.reset();
                  cameraReleaseQualityRef.current = null;
                  simRef.current.phase = 'bowling_target';
                  setPhaseUi('bowling_target');
                  if (cameraEnabled && !cameraActive) {
                    setShowCalibration(true);
                    simRef.current.calibrating = true;
                  }
                }
              }}
              className="w-full py-3 rounded-lg bg-[#78FF06] text-[#090F1B] font-bold text-sm hover:brightness-105 transition-all cursor-pointer"
            >
              Start 2nd Innings
            </button>
          </div>
        </div>
      )}

      {/* PAUSE MODAL */}
      {paused && (
        <div className="absolute inset-0 z-40 bg-[#090F1B]/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#0F192E] p-6">
            <h2 className="font-display text-3xl text-white mb-4">Match Paused</h2>

            <div className="space-y-4 mb-6">
              <div>
                <div className="text-xs text-slate-400 mb-2">Field Preset</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(Object.keys(FIELD_PRESETS) as FieldPresetId[]).map((fp) => (
                    <button
                      key={fp}
                      onClick={() => setFieldPreset(fp)}
                      className={`py-2 rounded-lg text-xs font-medium border cursor-pointer ${
                        fieldPreset === fp
                          ? 'bg-[#78FF06]/15 border-[#78FF06] text-[#78FF06]'
                          : 'bg-white/5 border-white/10 text-slate-300'
                      }`}
                    >
                      {FIELD_PRESETS[fp].label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-300">Pitch Bounce Ring</span>
                <button
                  onClick={() => onUpdateSettings({ showBounceRing: !settings.showBounceRing })}
                  className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    settings.showBounceRing ? 'bg-[#78FF06] text-[#090F1B]' : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {settings.showBounceRing ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <button
                onClick={() => setPaused(false)}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#78FF06] text-[#090F1B] font-semibold text-sm cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                Resume Match
              </button>
              <button
                onClick={onRestart}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-white/10 text-white font-medium text-sm hover:bg-white/15 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Restart
              </button>
              <button
                onClick={() => {
                  if (config.mode === 'nets') {
                    finishMatch(
                      simRef.current.playerRuns,
                      simRef.current.playerWickets,
                      simRef.current.playerBalls,
                      0,
                      0,
                      0,
                      simRef.current.ballLog
                    );
                  } else {
                    onExit();
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg border border-white/12 text-slate-300 hover:text-white font-medium text-sm cursor-pointer"
              >
                <Home className="w-4 h-4" />
                {config.mode === 'nets' ? 'Finish Nets & View Radar' : 'Exit to Menu'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
