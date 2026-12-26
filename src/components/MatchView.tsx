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
  RefreshCw,
  AlertTriangle,
  Radar,
} from 'lucide-react';
import { soundEngine } from '../game/audio';
import {
  createEmptyShotDebugInfo,
  predictBallContactTimeMs,
  type ShotExecutionDebugInfo,
} from '../game/battingPipeline';
import { loadBowlerSprites } from '../game/bowlerSprites';
import {
  bowlingScreenZ,
  getPitchGeom,
  projectPitch,
  renderFrame,
  screenToPitch,
  type Particle,
  type RenderState,
  type StumpDebris,
} from '../game/canvasRenderer';
import { createCricket3DScene, type Cricket3DController } from '../game/cricket3DScene';
import { projectAllFieldersForView } from '../game/field/fieldProjection';
import { FIELD_DIMENSIONS, buildSharedFieldState } from '../game/field/fieldState';
import type { SceneDebugSnapshot } from '../game/field/fieldValidation';
import {
  FIELD_PRESETS,
  formatOvers,
  getShotDef,
  getStadium,
  getTeam,
} from '../game/data';
import {
  applyBallOutcome,
  createInningsState,
  getBowlerForOver,
  getEffectiveMaxWickets,
  getPowerplayOvers,
  isPowerplayOver,
  mapSwipeToShot,
  resolveMatchOutcome,
  resolveUmpireSignal,
  type BatterStats,
  type InningsState,
} from '../game/matchEngine';
import { getSquadBatter, getSquadBowlerRotation, type SquadPlayer } from '../game/squads';
import { getLastBatExtension } from '../game/tracking/poseRuntime';
import {
  buildPlayerDelivery,
  classifyLength,
  classifyLine,
  evaluateShot,
  generateDelivery,
  simulateBotShot,
} from '../game/physics';
import {
  BowlingMotionDetector,
  DebouncedQualityMonitor,
  SwingMotionDetector,
  TrackingDiagnosticsTracker,
  drawPoseSkeleton,
  getActivePoseRuntimeLabel,
  getPoseRuntimeStatus,
  initPoseLandmarker,
  isPoseWorkerActive,
  reinitPoseLandmarkerCpu,
  shouldTriggerRecalibration,
  startPoseVideoLoop,
  type BattingCommand,
  type CalibrationBaseline,
  type TrackingDiagnosticsSnapshot,
} from '../game/poseTracker';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  hasMatchMeaningfulProgress,
  saveInProgressMatch,
} from '../game/matchPersistence';
import type {
  BallRecord,
  BowlerProfile,
  BowlingSide,
  BowlingStyle,
  ControlMode,
  DeliveryKind,
  DeliverySpec,
  FieldPresetId,
  Handedness,
  InningsBreakSnapshot,
  InningsRole,
  MatchConfig,
  MatchResultSummary,
  OverSummarySnapshot,
  SavedInProgressMatch,
  SettingsState,
  ShotOutcome,
  ShotZone,
  UmpireSignal,
} from '../game/types';
import { CalibrationOverlay } from './CalibrationOverlay';
import { WagonWheel } from './WagonWheel';
import { TeamCrest } from './tournament/TournamentShared';
import { fastTap } from '../utils/touchUtils';

interface MatchViewProps {
  config: MatchConfig;
  settings: SettingsState;
  cameraEnabled: boolean;
  tournamentId?: string;
  fixtureId?: string;
  initialSavedMatch?: SavedInProgressMatch | null;
  onPersistSnapshot?: (snapshot: SavedInProgressMatch) => void;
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
const FAST_DELIVERIES = BOWL_DELIVERIES.filter((d) => d.style === 'fast');
const SPIN_DELIVERIES = BOWL_DELIVERIES.filter((d) => d.style === 'spin');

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
 */
function computeFlightDuration(d: DeliverySpec | null, difficulty: SettingsState['difficulty']): number {
  if (!d) return 0.78;
  const diffScale = difficulty === 'legend' ? 0.90 : difficulty === 'pro' ? 1.0 : 1.14;
  if (d.style === 'spin') {
    const spinBase = 1.14 - ((d.speedKph - 75) / 28) * 0.14;
    return Math.max(0.84, Math.min(1.24, spinBase * diffScale));
  }
  const fastBase = 0.88 - ((d.speedKph - 105) / 48) * 0.16;
  return Math.max(0.64, Math.min(0.96, fastBase * diffScale));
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
  tournamentId,
  fixtureId,
  initialSavedMatch,
  onPersistSnapshot,
  onUpdateSettings,
  onComplete,
  onExit,
  onRestart,
}: MatchViewProps) {
  const resumeSnap =
    initialSavedMatch &&
    config.mode !== 'nets' &&
    (!tournamentId || initialSavedMatch.tournamentId === tournamentId) &&
    (!fixtureId || initialSavedMatch.fixtureId === fixtureId) &&
    hasMatchMeaningfulProgress(initialSavedMatch)
      ? initialSavedMatch
      : null;

  const stadium = getStadium(config.stadiumId);
  const playerTeam = getTeam(config.playerTeamId);
  const opponentTeam = getTeam(config.opponentTeamId);
  const effectiveMaxWkts = getEffectiveMaxWickets(config.wicketsLimit);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const threeMountRef = useRef<HTMLDivElement | null>(null);
  const threeCtrlRef = useRef<Cricket3DController | null>(null);
  const renderStateRef = useRef<RenderState | null>(null);
  const [threeAvailable, setThreeAvailable] = useState(true);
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
  const qualityMonitorRef = useRef<DebouncedQualityMonitor>(new DebouncedQualityMonitor());
  const diagTrackerRef = useRef<TrackingDiagnosticsTracker>(new TrackingDiagnosticsTracker());
  const cameraReleaseQualityRef = useRef<number | null>(null);
  const lastPaceUiTsRef = useRef<number>(0);
  const lastConfUiTsRef = useRef<number>(0);
  const lastDiagUiTsRef = useRef<number>(0);
  const cameraPermRef = useRef<string>('unknown');
  const cameraLastErrRef = useRef<string | null>(null);
  const poseRafRef = useRef<number | null>(null);
  const stopPoseLoopRef = useRef<(() => void) | null>(null);
  const poseSessionRef = useRef<number>(0);
  const hitstopRef = useRef<number>(0);
  const outOfFrameMsRef = useRef<number>(0);
  const lostTrackingMsRef = useRef<number>(0);
  const recoverInFrameMsRef = useRef<number>(0);
  const outPausedUiRef = useRef<boolean>(false);
  const ballSeqRef = useRef<number>(resumeSnap ? Math.max(1, resumeSnap.ballSeq) : 1);
  const resolvedBallSeqRef = useRef<number>(resumeSnap ? resumeSnap.resolvedBallSeq : 0);
  const showDebugOverlayRef = useRef<boolean>(false);
  const cameraInvertXRef = useRef<boolean>(Boolean(settings.cameraInvertX));
  const lastSwingDxRef = useRef<number | null>(null);
  const flightStartMsRef = useRef<number>(0);
  const predictedContactTimeMsRef = useRef<number>(0);
  const shotDebugRef = useRef<ShotExecutionDebugInfo>(createEmptyShotDebugInfo(ballSeqRef.current));

  // Touch Swipe Batting & Pitch Drag-to-Aim refs
  const swipeRef = useRef<{ pointerId: number; x: number; y: number; fired: boolean } | null>(null);
  const aimDragPointerRef = useRef<number | null>(null);
  const bowlingRunupRef = useRef<number>(0);
  const pendingBowlReleaseRef = useRef<{
    delivery: DeliverySpec;
    releaseQuality: number;
    source: 'camera' | 'manual';
    speedSec: number;
  } | null>(null);

  const initialControlMode: ControlMode = cameraEnabled ? 'camera' : 'swipe';

  const [controlMode, setControlMode] = useState<ControlMode>(initialControlMode);
  const [showCalibration, setShowCalibration] = useState(initialControlMode === 'camera');
  const [cameraActive, setCameraActive] = useState(false);
  const [showPip, setShowPip] = useState(true);
  const showPipRef = useRef<boolean>(showPip);
  useEffect(() => {
    showPipRef.current = showPip;
  }, [showPip]);
  const [showFieldRadar, setShowFieldRadar] = useState(false);
  const [showDebugOverlay, setShowDebugOverlay] = useState(false);
  const [sceneDebugSnap, setSceneDebugSnap] = useState<SceneDebugSnapshot | null>(null);
  const [diagSnapshot, setDiagSnapshot] = useState<TrackingDiagnosticsSnapshot | null>(null);
  const [shotDebugSnap, setShotDebugSnap] = useState<ShotExecutionDebugInfo>(() =>
    createEmptyShotDebugInfo(1)
  );
  const [recalSuggestedMsg, setRecalSuggestedMsg] = useState<string | null>(null);
  const [lastCamSwing, setLastCamSwing] = useState<string | null>(null);
  const [lastCamBowl, setLastCamBowl] = useState<string | null>(null);
  const [camBowlPace, setCamBowlPace] = useState(0);
  const [camBowlKph, setCamBowlKph] = useState(112);
  const [camHealth, setCamHealth] = useState<'GOOD' | 'LOW' | 'LOST'>('LOST');
  const [camHint, setCamHint] = useState<string>('Ready — keep your stance');
  const [batObjectDetected, setBatObjectDetected] = useState<boolean>(false);
  const batDetectedRef = useRef<boolean>(false);
  const [outOfPositionBanner, setOutOfPositionBanner] = useState<{
    active: boolean;
    command: string;
  }>({ active: false, command: '' });

  // Unified cricket innings engine state (single source of truth)
  const initialRole: InningsRole = resumeSnap ? resumeSnap.role : config.role;
  const inningsStateRef = useRef<InningsState>(
    resumeSnap
      ? {
          ...resumeSnap.inningsState,
          striker: { ...resumeSnap.inningsState.striker },
          nonStriker: { ...resumeSnap.inningsState.nonStriker },
        }
      : createInningsState(initialRole === 'batting' ? playerTeam.short : opponentTeam.short)
  );
  const [strikerUi, setStrikerUi] = useState<BatterStats>(() => inningsStateRef.current.striker);
  const [nonStrikerUi, setNonStrikerUi] = useState<BatterStats>(() => inningsStateRef.current.nonStriker);
  const [extrasUi, setExtrasUi] = useState(() => inningsStateRef.current.extras);
  const [freeHitUi, setFreeHitUi] = useState(() => inningsStateRef.current.freeHitNext);
  const [readyCountdownUi, setReadyCountdownUi] = useState<number>(0);
  const lastReadySecRef = useRef<number>(-1);
  const [inningsEndReason, setInningsEndReason] = useState<InningsState['endReason']>(
    () => inningsStateRef.current.endReason
  );

  const initialBowler: BowlerProfile = resumeSnap
    ? { ...resumeSnap.currentBowler }
    : getBowlerForOver(
        initialRole === 'batting' ? opponentTeam.short : playerTeam.short,
        Math.floor(inningsStateRef.current.legalBalls / 6),
        config.mode === 'nets'
          ? config.netsFilter ?? 'mixed'
          : config.scenarioId === 'yorker_test'
            ? 'yorker'
            : config.scenarioId === 'spin_web'
              ? 'spin'
              : config.scenarioId === 'last_over_18'
                ? 'fast'
                : 'mixed'
      );
  const [currentBowlerUi, setCurrentBowlerUi] = useState<BowlerProfile>(initialBowler);
  const currentBowlerRef = useRef<BowlerProfile>(initialBowler);
  const [overSummary, setOverSummary] = useState<OverSummarySnapshot | null>(
    () => resumeSnap?.overSummary ?? null
  );
  const overSummaryRef = useRef<OverSummarySnapshot | null>(resumeSnap?.overSummary ?? null);
  overSummaryRef.current = overSummary;
  const pendingOverSummaryRef = useRef<boolean>(Boolean(resumeSnap?.pendingOverSummary));

  const resumedIncomingTeamShort =
    initialRole === 'batting' ? playerTeam.short : opponentTeam.short;
  const [incomingBatterCard, setIncomingBatterCard] = useState<SquadPlayer | null>(() =>
    resumeSnap?.incomingBatterOrder !== null && resumeSnap?.incomingBatterOrder !== undefined
      ? getSquadBatter(resumedIncomingTeamShort, resumeSnap.incomingBatterOrder)
      : null
  );
  const incomingBatterCardRef = useRef<SquadPlayer | null>(incomingBatterCard);
  incomingBatterCardRef.current = incomingBatterCard;
  const pendingIncomingBatterRef = useRef<SquadPlayer | null>(null);
  const [cardBarDraining, setCardBarDraining] = useState(false);

  // React UI state
  const [role, setRole] = useState<InningsRole>(initialRole);
  const [inningsNum, setInningsNum] = useState<1 | 2>(resumeSnap ? resumeSnap.inningsNum : 1);
  const [inningsBreak, setInningsBreak] = useState<InningsBreakSnapshot | null>(
    () => resumeSnap?.inningsBreak ?? null
  );
  const inningsBreakRef = useRef<InningsBreakSnapshot | null>(resumeSnap?.inningsBreak ?? null);
  inningsBreakRef.current = inningsBreak;
  const [paused, setPaused] = useState(false);

  const [playerRuns, setPlayerRuns] = useState(() => (resumeSnap ? resumeSnap.playerRuns : 0));
  const [playerWickets, setPlayerWickets] = useState(() => (resumeSnap ? resumeSnap.playerWickets : 0));
  const [playerBalls, setPlayerBalls] = useState(() => (resumeSnap ? resumeSnap.playerBalls : 0));

  const [opponentRuns, setOpponentRuns] = useState(() => (resumeSnap ? resumeSnap.opponentRuns : 0));
  const [opponentWickets, setOpponentWickets] = useState(() => (resumeSnap ? resumeSnap.opponentWickets : 0));
  const [opponentBalls, setOpponentBalls] = useState(() => (resumeSnap ? resumeSnap.opponentBalls : 0));

  const [targetRuns, setTargetRuns] = useState<number | null>(
    () => (resumeSnap ? resumeSnap.targetRuns : config.targetRuns ?? null)
  );
  const [ballLog, setBallLog] = useState<BallRecord[]>(() => (resumeSnap ? [...resumeSnap.ballLog] : []));
  const [fieldPreset, setFieldPreset] = useState<FieldPresetId>(
    () => (resumeSnap ? resumeSnap.fieldPreset : config.fieldPreset)
  );
  const [lofted, setLofted] = useState(false);
  const [netsFilter, setNetsFilter] = useState<'mixed' | 'fast' | 'spin'>(
    () => (resumeSnap ? resumeSnap.netsFilter : config.netsFilter ?? 'mixed')
  );

  const [currentDelivery, setCurrentDelivery] = useState<DeliverySpec | null>(null);
  const [lastOutcome, setLastOutcome] = useState<ShotOutcome | null>(null);
  const [commentary, setCommentary] = useState<string>(() =>
    resumeSnap
      ? resumeSnap.commentary || `Resumed at ${Math.floor(inningsStateRef.current.legalBalls / 6)}.${inningsStateRef.current.legalBalls % 6} overs.`
      : config.mode === 'nets'
        ? 'Nets session ready. Swing with camera or swipe on screen!'
        : `${stadium.name} · ${stadium.pitchLabel}. Match underway!`
  );
  const commentaryRef = useRef<string>(commentary);
  commentaryRef.current = commentary;
  const timingMarkerRef = useRef<HTMLDivElement | null>(null);
  const releaseNeedleRef = useRef<HTMLDivElement | null>(null);
  const [phaseUi, setPhaseUi] = useState<RenderState['phase']>(
    initialRole === 'batting' ? 'ready' : 'bowling_target'
  );
  const [resultBannerVisible, setResultBannerVisible] = useState(false);

  // Single-slot auto-dismissing notification for delivery outcome
  useEffect(() => {
    if (phaseUi === 'result' && lastOutcome) {
      setResultBannerVisible(true);
      const t = window.setTimeout(() => {
        setResultBannerVisible(false);
      }, 1750);
      return () => window.clearTimeout(t);
    }
    setResultBannerVisible(false);
  }, [phaseUi, lastOutcome]);

  // Bowling UI state
  const [bowlingSide, setBowlingSide] = useState<BowlingSide>(
    () => (resumeSnap ? resumeSnap.bowlingSide : 'over')
  );
  const [selectedBowlKind, setSelectedBowlKind] = useState<DeliveryKind>(() =>
    resumeSnap
      ? resumeSnap.selectedBowlKind
      : initialBowler.style === 'spin'
        ? 'off_spin'
        : 'yorker'
  );
  const [bowlReleaseSweetSpot, setBowlReleaseSweetSpot] = useState(false);
  const [bowlCueText, setBowlCueText] = useState<'RUN UP!' | 'BOWL!' | null>(null);
  const [showBowlTelemetry, setShowBowlTelemetry] = useState(false);
  const [bowlAimTag, setBowlAimTag] = useState(() =>
    initialBowler.style === 'spin' ? 'GOOD · OFF STUMP' : 'YORKER · OFF STUMP'
  );
  const releaseDirRef = useRef<1 | -1>(1);
  const releaseValRef = useRef<number>(0.15);

  const simRef = useRef<{
    phase: RenderState['phase'];
    phaseTimer: number;
    phaseDuration: number;
    ballFinishSec: number;
    delivery: DeliverySpec | null;
    outcome: ShotOutcome | null;
    shotTriggered: boolean;
    ballResolved: boolean;
    inningsLocked: boolean;
    inningsTransitioned: boolean;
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
    overBreak: boolean;
    outOfPosition: boolean;
    handedness: SettingsState['handedness'];
    opponentHandedness: Handedness;
    difficulty: SettingsState['difficulty'];
    showBounceRing: boolean;
  }>({
    phase: initialRole === 'batting' ? 'ready' : 'bowling_target',
    phaseTimer: 0,
    phaseDuration: 0.9,
    ballFinishSec: 0.9,
    delivery: null,
    outcome: null,
    shotTriggered: false,
    ballResolved: false,
    inningsLocked: Boolean(resumeSnap?.inningsBreak || resumeSnap?.inningsState.inningsEnded),
    inningsTransitioned: false,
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
    playerRuns: resumeSnap ? resumeSnap.playerRuns : 0,
    playerWickets: resumeSnap ? resumeSnap.playerWickets : 0,
    playerBalls: resumeSnap ? resumeSnap.playerBalls : 0,
    opponentRuns: resumeSnap ? resumeSnap.opponentRuns : 0,
    opponentWickets: resumeSnap ? resumeSnap.opponentWickets : 0,
    opponentBalls: resumeSnap ? resumeSnap.opponentBalls : 0,
    targetRuns: resumeSnap ? resumeSnap.targetRuns : config.targetRuns ?? null,
    role: initialRole,
    inningsNum: resumeSnap ? resumeSnap.inningsNum : 1,
    ballLog: resumeSnap ? [...resumeSnap.ballLog] : [],
    bowlingSide: resumeSnap ? resumeSnap.bowlingSide : 'over',
    selectedBowlKind: resumeSnap
      ? resumeSnap.selectedBowlKind
      : initialBowler.style === 'spin'
        ? 'off_spin'
        : 'yorker',
    netsFilter: resumeSnap ? resumeSnap.netsFilter : config.netsFilter ?? 'mixed',
    fieldPreset: resumeSnap ? resumeSnap.fieldPreset : config.fieldPreset,
    lofted: false,
    paused: false,
    calibrating: initialControlMode === 'camera',
    inningsBreak: Boolean(resumeSnap?.inningsBreak),
    overBreak: Boolean(resumeSnap?.overSummary || resumeSnap?.incomingBatterOrder !== null),
    outOfPosition: false,
    handedness: settings.handedness,
    opponentHandedness: inningsStateRef.current.striker.handedness,
    difficulty: settings.difficulty,
    showBounceRing: settings.showBounceRing,
  });

  const stopCameraResources = useCallback(() => {
    poseSessionRef.current += 1;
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
    if (pipVideoRef.current) {
      pipVideoRef.current.srcObject = null;
    }
    outPausedUiRef.current = false;
    simRef.current.outOfPosition = false;
    setOutOfPositionBanner({ active: false, command: '' });
    setCameraActive(false);
  }, []);

  // Load 2D fallback assets only when WebGL 3D is unavailable
  useEffect(() => {
    if (threeAvailable) return;
    loadBowlerSprites();
    const img = new Image();
    img.src = stadium.image;
    bgImgRef.current = img;
  }, [stadium.image, threeAvailable]);

  useEffect(() => {
    simRef.current.handedness = settings.handedness;
    simRef.current.difficulty = settings.difficulty;
    simRef.current.showBounceRing = settings.showBounceRing;
    cameraInvertXRef.current = Boolean(settings.cameraInvertX);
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

  useEffect(() => {
    simRef.current.overBreak = Boolean(overSummary || incomingBatterCard);
  }, [incomingBatterCard, overSummary]);

  useEffect(() => {
    showDebugOverlayRef.current = showDebugOverlay;
    if (!showDebugOverlay) {
      setSceneDebugSnap(null);
      return;
    }
    const refreshDebug = () => {
      const snap = threeCtrlRef.current?.getDebugSnapshot() ?? null;
      setSceneDebugSnap(snap);
      setShotDebugSnap(shotDebugRef.current);
    };
    refreshDebug();
    const timer = window.setInterval(refreshDebug, 200);
    return () => window.clearInterval(timer);
  }, [showDebugOverlay]);

  const buildMatchSnapshot = useCallback((): SavedInProgressMatch | null => {
    const s = simRef.current;
    if (config.mode === 'nets' || s.pendingFinish) return null;
    const ist = inningsStateRef.current;
    const incomingOrder =
      incomingBatterCardRef.current?.battingOrder ??
      pendingIncomingBatterRef.current?.battingOrder ??
      null;

    const snap: SavedInProgressMatch = {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      savedAt: Date.now(),
      tournamentId,
      fixtureId,
      config,
      inningsNum: s.inningsNum,
      role: s.role,
      targetRuns: s.targetRuns,
      playerRuns: s.playerRuns,
      playerWickets: s.playerWickets,
      playerBalls: s.playerBalls,
      opponentRuns: s.opponentRuns,
      opponentWickets: s.opponentWickets,
      opponentBalls: s.opponentBalls,
      inningsState: {
        ...ist,
        striker: { ...ist.striker },
        nonStriker: { ...ist.nonStriker },
      },
      ballLog: [...s.ballLog],
      fieldPreset: s.fieldPreset,
      bowlingSide: s.bowlingSide,
      selectedBowlKind: s.selectedBowlKind,
      netsFilter: s.netsFilter,
      currentBowler: { ...currentBowlerRef.current },
      ballSeq: ballSeqRef.current,
      resolvedBallSeq: resolvedBallSeqRef.current,
      pendingOverSummary: pendingOverSummaryRef.current,
      overSummary: overSummaryRef.current,
      incomingBatterOrder: incomingOrder,
      inningsBreak: inningsBreakRef.current,
      commentary: commentaryRef.current,
    };

    if (!hasMatchMeaningfulProgress(snap)) return null;
    return snap;
  }, [config, fixtureId, tournamentId]);

  const persistCurrentMatch = useCallback(() => {
    const snap = buildMatchSnapshot();
    if (!snap) return;
    saveInProgressMatch(snap);
    onPersistSnapshot?.(snap);
  }, [buildMatchSnapshot, onPersistSnapshot]);

  const persistRef = useRef(persistCurrentMatch);
  persistRef.current = persistCurrentMatch;

  // Autosave whenever player pauses the match
  useEffect(() => {
    if (paused) {
      persistRef.current();
    }
  }, [paused]);

  // Ambient stadium crowd audio + lifecycle autosave + cleanup camera tracks & animations
  useEffect(() => {
    soundEngine.configure(settings.soundEnabled, settings.crowdEnabled);
    soundEngine.startAmbientCrowd();
    const handlePageHide = () => {
      persistRef.current();
      stopCameraResources();
    };
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        persistRef.current();
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibility);
      persistRef.current();
      simRef.current.inningsLocked = true;
      simRef.current.umpireSignal = 'idle';
      simRef.current.umpireAnim = 0;
      soundEngine.stopAmbientCrowd();
      stopCameraResources();
    };
  }, [stopCameraResources]);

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
      simRef.current.inningsLocked = true;
      swipeRef.current = null;

      const summary = resolveMatchOutcome(
        config,
        playerTeam.name,
        opponentTeam.name,
        finalPlayerRuns,
        finalPlayerWkts,
        finalPlayerBalls,
        finalOppRuns,
        finalOppWkts,
        finalOppBalls,
        simRef.current.role,
        simRef.current.inningsNum,
        log
      );

      if (summary.didWin) {
        soundEngine.playCrowdCheer('win');
      }

      onComplete(summary);
    },
    [config, onComplete, opponentTeam.name, playerTeam.name]
  );

  const commitOutcome = useCallback(
    (outcome: ShotOutcome, delivery: DeliverySpec) => {
      const s = simRef.current;
      // Atomic single-resolution, sequence-deduped & innings-completion guard:
      // prevents duplicate dismissals, repeated umpire signals, or extra runs after all-out / target chased.
      if (
        s.ballResolved ||
        s.inningsLocked ||
        s.pendingFinish ||
        resolvedBallSeqRef.current === ballSeqRef.current
      ) {
        return;
      }
      resolvedBallSeqRef.current = ballSeqRef.current;
      s.ballResolved = true;
      s.shotTriggered = true;
      swipeRef.current = null;

      const activeMaxOvers = config.mode === 'nets' ? 99 : config.overs;
      const activeTeamShort = s.role === 'batting' ? playerTeam.short : opponentTeam.short;
      const wasPowerplay = isPowerplayOver(inningsStateRef.current.legalBalls, activeMaxOvers, config.mode);
      const prevLegalBalls = inningsStateRef.current.legalBalls;

      // In practice nets, turn OFF run scoring completely:
      // Defending or playing shots in the net cage does NOT award match runs or accumulate runs.
      const resolvedOutcome =
        config.mode === 'nets'
          ? {
              ...outcome,
              runs: 0,
              isFour: false,
              isSix: false,
              isWide: false,
            }
          : outcome;

      const res = applyBallOutcome(
        inningsStateRef.current,
        resolvedOutcome,
        delivery,
        s.role,
        activeTeamShort,
        activeMaxOvers,
        config.wicketsLimit,
        s.targetRuns,
        currentBowlerRef.current.name
      );
      if (!res.recorded || !res.record) return;
      inningsStateRef.current = res.next;

      const isOverComplete =
        !res.next.inningsEnded &&
        config.mode !== 'nets' &&
        res.next.legalBalls > prevLegalBalls &&
        res.next.legalBalls > 0 &&
        res.next.legalBalls % 6 === 0;
      pendingOverSummaryRef.current = isOverComplete;

      // Capture incoming batter career profile when a wicket falls mid-innings
      if (!res.next.inningsEnded && res.record.dismissal !== null) {
        const incomingOrder = Math.min(11, Math.max(1, res.next.nextBatterIdx - 1));
        pendingIncomingBatterRef.current = getSquadBatter(activeTeamShort, incomingOrder);
      } else {
        pendingIncomingBatterRef.current = null;
      }

      const normalizedOutcome: ShotOutcome =
        res.record.dismissal === null && resolvedOutcome.dismissal !== null
          ? { ...resolvedOutcome, dismissal: null }
          : resolvedOutcome;

      // Single source of truth for umpire presentation derived strictly from resolved outcome (no umpire in Practice Nets)
      const nextUmpireSignal: UmpireSignal =
        config.mode === 'nets' ? 'idle' : resolveUmpireSignal(normalizedOutcome);

      s.outcome = normalizedOutcome;
      s.phase = 'result';
      s.phaseTimer = 0;
      s.umpireSignal = nextUmpireSignal;
      s.umpireAnim = 0;

      // Complete the ENTIRE ball flight/bounce/stumps/boundary action FIRST,
      // THEN cut to the TV broadcast Umpire signal cutscene.
      if (config.mode === 'nets') {
        s.ballFinishSec = 1.35;
        s.phaseDuration = 1.65;
      } else if (res.next.inningsEnded) {
        s.inningsLocked = true;
        if (nextUmpireSignal !== 'idle') {
          s.ballFinishSec =
            nextUmpireSignal === 'six' ? 1.85 : nextUmpireSignal === 'four' ? 1.65 : nextUmpireSignal === 'out' ? 1.35 : 1.15;
          s.phaseDuration = s.ballFinishSec + 1.5;
        } else {
          s.ballFinishSec = normalizedOutcome.isSix ? 1.85 : 1.4;
          s.phaseDuration = normalizedOutcome.isSix ? 2.4 : 2.1;
        }
      } else if (nextUmpireSignal === 'six') {
        s.ballFinishSec = 1.85;
        s.phaseDuration = 3.45;
      } else if (nextUmpireSignal === 'four') {
        s.ballFinishSec = 1.65;
        s.phaseDuration = 3.15;
      } else if (nextUmpireSignal === 'out') {
        s.ballFinishSec = normalizedOutcome.dismissal === 'BOWLED' ? 1.25 : 1.55;
        s.phaseDuration = s.ballFinishSec + 1.55;
      } else if (nextUmpireSignal === 'noball') {
        s.ballFinishSec = normalizedOutcome.distanceM > 4 ? 1.55 : 1.05;
        s.phaseDuration = s.ballFinishSec + 1.4;
      } else if (nextUmpireSignal === 'wide') {
        s.ballFinishSec = 1.05;
        s.phaseDuration = s.ballFinishSec + 1.35;
      } else if (s.role === 'bowling') {
        const isFielded = normalizedOutcome.distanceM > 4 && !normalizedOutcome.isFour && !normalizedOutcome.isSix;
        s.ballFinishSec = isFielded ? 1.9 : 1.55;
        s.phaseDuration = isFielded ? 2.3 : 2.05;
      } else {
        const isFielded = normalizedOutcome.distanceM > 4 && !normalizedOutcome.isFour && !normalizedOutcome.isSix;
        s.ballFinishSec = isFielded ? 1.75 : normalizedOutcome.distanceM > 15 ? 1.45 : 1.05;
        s.phaseDuration = isFielded ? 2.15 : normalizedOutcome.distanceM > 15 ? 1.85 : 1.45;
      }

      const canvas = canvasRef.current;
      const g = canvas ? getPitchGeom(canvas.clientWidth, canvas.clientHeight) : null;

      if (nextUmpireSignal === 'out') {
        s.shake = normalizedOutcome.dismissal === 'BOWLED' ? 13 : 7;
        if (normalizedOutcome.dismissal === 'BOWLED') {
          hitstopRef.current = 0.055;
          triggerHaptic([80, 40, 120]);
          shatterStumps();
          soundEngine.playBowled();
        } else {
          triggerHaptic([50, 30, 70]);
          soundEngine.playBatCrack('edge');
        }
        soundEngine.playCrowdCheer('wicket');
      } else if (nextUmpireSignal === 'noball') {
        if (normalizedOutcome.distanceM > 0) {
          soundEngine.playBatCrack(normalizedOutcome.isSix ? 'lofted' : 'good');
        }
        triggerHaptic([30, 20, 30]);
      } else if (nextUmpireSignal === 'wide') {
        triggerHaptic(20);
      } else if (nextUmpireSignal === 'six') {
        s.shake = 11;
        s.flashAlpha = 1;
        hitstopRef.current = 0.048;
        triggerHaptic([45, 25, 65, 25, 85]);
        soundEngine.playBatCrack('lofted');
        soundEngine.playCrowdCheer('six');
        if (g) spawnBurst(g.cx, g.botY - 120, '#FFC20F', 28, 260);
      } else if (nextUmpireSignal === 'four') {
        s.shake = 7;
        s.flashAlpha = 0.78;
        hitstopRef.current = 0.036;
        triggerHaptic([32, 20, 48]);
        soundEngine.playBatCrack('perfect');
        soundEngine.playCrowdCheer('four');
        if (g) spawnBurst(g.cx, g.botY - 120, '#78FF06', 22, 220);
      } else if (normalizedOutcome.distanceM > 0) {
        triggerHaptic(22);
        soundEngine.playBatCrack(normalizedOutcome.timing === 'PERFECT' ? 'perfect' : 'good');
      }

      if (s.role === 'batting') {
        s.playerRuns = res.next.runs;
        s.playerWickets = res.next.wickets;
        s.playerBalls = res.next.legalBalls;
        setPlayerRuns(res.next.runs);
        setPlayerWickets(res.next.wickets);
        setPlayerBalls(res.next.legalBalls);
      } else {
        s.opponentRuns = res.next.runs;
        s.opponentWickets = res.next.wickets;
        s.opponentBalls = res.next.legalBalls;
        setOpponentRuns(res.next.runs);
        setOpponentWickets(res.next.wickets);
        setOpponentBalls(res.next.legalBalls);
      }

      s.ballLog = [...s.ballLog, res.record];
      setBallLog(s.ballLog);
      setStrikerUi(res.next.striker);
      setNonStrikerUi(res.next.nonStriker);
      setExtrasUi(res.next.extras);
      setFreeHitUi(res.next.freeHitNext);
      setInningsEndReason(res.next.endReason);
      setLastOutcome(normalizedOutcome);
      const nextIsPp = isPowerplayOver(res.next.legalBalls, activeMaxOvers, config.mode);
      const ppEndedNote = wasPowerplay && !nextIsPp && isOverComplete ? ' Powerplay ends next over!' : '';
      const nextComment =
        res.next.endReason === 'all_out'
          ? `ALL OUT for ${res.next.runs}! ${normalizedOutcome.commentary}`
          : res.next.endReason === 'target_chased'
            ? `TARGET CHASED! ${normalizedOutcome.commentary}`
            : `${normalizedOutcome.commentary}${ppEndedNote}`;
      commentaryRef.current = nextComment;
      setCommentary(nextComment);
      setPhaseUi('result');

      // Critical Task 2 requirement: Autosave synchronously after every committed delivery
      persistRef.current();
    },
    [config.mode, config.overs, config.wicketsLimit, opponentTeam.short, playerTeam.short, shatterStumps, spawnBurst]
  );

  const triggerShot = useCallback(
    (
      zone: ShotZone,
      overrideLofted?: boolean,
      powerScale = 1.0,
      timingDeltaOverride?: number,
      source: 'camera' | 'swipe' | 'button' | 'keyboard' = 'button',
      swingTimestampMs?: number,
      estimatedContactAtMs?: number
    ): boolean => {
      const s = simRef.current;
      if (
        s.role !== 'batting' ||
        s.paused ||
        s.calibrating ||
        s.inningsBreak ||
        s.overBreak ||
        s.inningsLocked ||
        s.ballResolved ||
        s.shotTriggered ||
        !s.delivery
      ) {
        return false;
      }

      // Camera keeps 0.24 flight gate to avoid stance jitter; human swipe/keyboard fires any time in flight.
      const curFlightProg = s.phaseDuration > 0 ? s.phaseTimer / s.phaseDuration : 0;
      const minFlightProg = source === 'camera' ? 0.24 : 0.0;
      if (s.phase !== 'flight' || curFlightProg < minFlightProg) return false;

      const isLoft = overrideLofted ?? s.lofted;
      s.shotTriggered = true;
      s.activeShotZone = zone;
      s.activeLofted = isLoft;
      s.swingAnim = 0.01;
      soundEngine.playWhoosh();

      const nowMs = performance.now();
      const swingTs = typeof swingTimestampMs === 'number' ? swingTimestampMs : nowMs;
      const contactRefTs =
        typeof estimatedContactAtMs === 'number' ? estimatedContactAtMs : swingTs;

      const expectedFlightSec = Math.max(0.25, s.phaseDuration);
      const predictedMs =
        predictedContactTimeMsRef.current > 0
          ? predictedContactTimeMsRef.current
          : predictBallContactTimeMs(nowMs - s.phaseTimer * 1000, expectedFlightSec);

      const timingOffsetMs = contactRefTs - predictedMs;
      const scaleMs = Math.max(260, Math.min(540, expectedFlightSec * 420));
      const timingDelta =
        typeof timingDeltaOverride === 'number'
          ? Math.max(-1, Math.min(1, timingDeltaOverride))
          : Math.max(-1, Math.min(1, timingOffsetMs / scaleMs));

      const outcome = evaluateShot(
        s.delivery,
        zone,
        timingDelta,
        isLoft,
        config.stadiumId,
        s.handedness,
        s.difficulty,
        s.fieldPreset,
        powerScale,
        {
          timingOffsetMs,
          flightDurationSec: expectedFlightSec,
          isFreeHit: inningsStateRef.current.freeHitNext,
        }
      );

      shotDebugRef.current = {
        deliveryId: ballSeqRef.current,
        source,
        swingDetected: true,
        swingTimestampMs: Math.round(swingTs),
        predictedContactTimeMs: Math.round(predictedMs),
        timingOffsetMs: Math.round(timingOffsetMs),
        timingClassification: outcome.timingClass ?? 'MISSED',
        shotExecuted: true,
        contactResult: outcome.contactResult ?? 'MISS',
        contactReason: null,
        shotLabel: outcome.shotLabel,
        swingDx: source === 'camera' ? lastSwingDxRef.current : null,
        shotAngleDeg: Math.round(outcome.radarAngle),
      };
      lastSwingDxRef.current = null;
      setShotDebugSnap(shotDebugRef.current);

      commitOutcome(outcome, s.delivery);
      return true;
    },
    [commitOutcome, config.stadiumId]
  );

  // Unified batting command entrypoint for Camera, Swipe, and Keyboard
  const executeBattingCommand = useCallback(
    (cmd: BattingCommand): boolean => {
      if (typeof cmd.deliveryId === 'number' && cmd.deliveryId !== ballSeqRef.current) {
        return false;
      }
      return triggerShot(
        cmd.zone,
        cmd.lofted,
        cmd.powerScale ?? 1.0,
        cmd.timingDeltaOverride,
        cmd.source,
        cmd.swingTimestampMs,
        cmd.estimatedContactAtMs
      );
    },
    [triggerShot]
  );

  const startNextBallOrTransition = useCallback(
    (skipOverSummary = false, skipIncomingBatter = false) => {
      const s = simRef.current;
      if (
        s.pendingFinish ||
        s.inningsBreak ||
        s.inningsTransitioned ||
        (s.overBreak && !skipOverSummary && !skipIncomingBatter)
      ) {
        return;
      }

      const cur = inningsStateRef.current;

      if (cur.inningsEnded) {
        if (config.mode !== 'nets' && config.twoInnings && s.inningsNum === 1) {
          s.inningsTransitioned = true;
          s.inningsLocked = true;
          const finishedRole = s.role;
          const nextRole: InningsRole = finishedRole === 'batting' ? 'bowling' : 'batting';
          const firstRuns = cur.runs;
          const firstWkts = cur.wickets;
          const target = firstRuns + 1;

          s.targetRuns = target;
          s.inningsNum = 2;
          s.role = nextRole;
          s.delivery = null;
          s.outcome = null;
          s.shotTriggered = false;
          s.ballResolved = false;
          s.activeShotZone = null;
          s.stumpsBroken = false;
          s.stumpDebris = [];
          s.umpireSignal = 'idle';
          s.umpireAnim = 0;

          inningsStateRef.current = createInningsState(
            nextRole === 'batting' ? playerTeam.short : opponentTeam.short
          );
          s.opponentHandedness = inningsStateRef.current.striker.handedness;
          setStrikerUi(inningsStateRef.current.striker);
          setNonStrikerUi(inningsStateRef.current.nonStriker);
          setExtrasUi(0);
          setFreeHitUi(false);
          setOverSummary(null);
          pendingOverSummaryRef.current = false;
          setIncomingBatterCard(null);
          pendingIncomingBatterRef.current = null;
          setInningsEndReason(null);
          setCurrentDelivery(null);
          setLastOutcome(null);
          setTargetRuns(target);
          setInningsNum(2);
          setRole(nextRole);
          const breakSnapshot: InningsBreakSnapshot = {
            title: cur.endReason === 'all_out' ? 'All Out — Innings Complete' : 'Innings Complete',
            firstScore: `${finishedRole === 'batting' ? playerTeam.name : opponentTeam.name} ${firstRuns}/${firstWkts}`,
            endLabel: cur.endReason === 'all_out' ? 'All out' : `${config.overs} overs completed`,
            target,
            nextRole,
          };
          inningsBreakRef.current = breakSnapshot;
          setInningsBreak(breakSnapshot);
          persistRef.current();
          return;
        }

        s.inningsTransitioned = true;
        s.umpireSignal = 'idle';
        s.umpireAnim = 0;
        finishMatch(
          s.playerRuns,
          s.playerWickets,
          s.playerBalls,
          s.opponentRuns,
          s.opponentWickets,
          s.opponentBalls,
          s.ballLog
        );
        return;
      }

      const activeFilter =
        config.mode === 'nets'
          ? s.netsFilter
          : config.mode === 'scenario' && config.scenarioId === 'yorker_test'
            ? 'yorker'
            : config.mode === 'scenario' && config.scenarioId === 'spin_web'
              ? 'spin'
              : config.mode === 'scenario' && config.scenarioId === 'last_over_18'
                ? 'fast'
                : 'mixed';
      const bowlingTeamShort = s.role === 'batting' ? opponentTeam.short : playerTeam.short;
      const nextOverIdx = Math.floor(cur.legalBalls / 6);

      // Broadcast New Batter arrival card after a wicket (never in Practice Nets)
      if (config.mode !== 'nets' && pendingIncomingBatterRef.current && !skipIncomingBatter) {
        const incoming = pendingIncomingBatterRef.current;
        pendingIncomingBatterRef.current = null;
        s.umpireSignal = 'idle';
        s.umpireAnim = 0;
        s.overBreak = true;
        setOverSummary(null);
        setIncomingBatterCard(incoming);
        return;
      }

      // Pause cleanly at the end of each completed over to show bowler summary (never in Practice Nets)
      if (config.mode !== 'nets' && pendingOverSummaryRef.current && !skipOverSummary && nextOverIdx > 0) {
        pendingOverSummaryRef.current = false;
        setIncomingBatterCard(null);
        const completedOverIdx = nextOverIdx - 1;
        const completedBowler = getBowlerForOver(bowlingTeamShort, completedOverIdx, activeFilter);
        const nextBowler = getBowlerForOver(bowlingTeamShort, nextOverIdx, activeFilter);
        const overBallsDone = s.ballLog.filter(
          (b) => b.role === s.role && b.over === completedOverIdx
        );
        const runsConceded = overBallsDone.reduce((sum, b) => sum + b.runs, 0);
        const wickets = overBallsDone.filter((b) => Boolean(b.dismissal)).length;
        const wasPP = completedOverIdx < getPowerplayOvers(config.overs);
        const isNextPP = nextOverIdx < getPowerplayOvers(config.overs);

        const nextBowlerSquad = getSquadBowlerRotation(bowlingTeamShort).find(
          (pl) => pl.name === nextBowler.name
        );

        s.umpireSignal = 'idle';
        s.umpireAnim = 0;
        s.overBreak = true;
        const summarySnap: OverSummarySnapshot = {
          overNumber: completedOverIdx + 1,
          bowlerName: completedBowler.name,
          bowlerStyle: completedBowler.style,
          bowlerStyleLabel: completedBowler.label,
          runsConceded,
          wickets,
          balls: overBallsDone,
          nextBowlerName: nextBowler.name,
          nextBowlerStyle: nextBowler.style,
          nextBowlerStyleLabel: nextBowler.label,
          nextBowlerRole: nextBowlerSquad?.role ?? (nextBowler.style === 'spin' ? 'Spinner' : 'Fast Bowler'),
          nextBowlerMatches: nextBowlerSquad?.career.matches ?? 0,
          nextBowlerWickets: nextBowlerSquad?.career.wickets ?? 0,
          nextBowlerEconomy: nextBowlerSquad?.career.economy ?? 0,
          isNextPowerplay: isNextPP,
          powerplayJustEnded: wasPP && !isNextPP,
        };
        overSummaryRef.current = summarySnap;
        setOverSummary(summarySnap);
        persistRef.current();
        return;
      }

      // Reset umpire & advance ball sequence cleanly BEFORE next delivery begins
      s.overBreak = false;
      overSummaryRef.current = null;
      incomingBatterCardRef.current = null;
      setOverSummary(null);
      setIncomingBatterCard(null);
      ballSeqRef.current += 1;
      flightStartMsRef.current = 0;
      predictedContactTimeMsRef.current = 0;
      shotDebugRef.current = createEmptyShotDebugInfo(ballSeqRef.current);
      if (showDebugOverlayRef.current) {
        setShotDebugSnap(shotDebugRef.current);
      }
      s.stumpsBroken = false;
      s.stumpDebris = [];
      s.umpireSignal = 'idle';
      s.umpireAnim = 0;
      s.shotTriggered = false;
      s.ballResolved = false;
      s.activeShotZone = null;
      s.bouncePlayed = false;
      s.footstepIdx = 0;
      s.outcome = null;
      s.opponentHandedness = cur.striker.handedness;
      swipeRef.current = null;
      aimDragPointerRef.current = null;
      bowlingRunupRef.current = 0;
      pendingBowlReleaseRef.current = null;
      setBowlCueText(null);
      setBowlReleaseSweetSpot(false);
      setShowBowlTelemetry(false);
      setLastOutcome(null);

      // Update current over's bowler profile (Express Fast -> Off-Spin -> Medium -> Leg-Spin)
      const bowlerProfile = getBowlerForOver(bowlingTeamShort, nextOverIdx, activeFilter);
      currentBowlerRef.current = bowlerProfile;
      setCurrentBowlerUi(bowlerProfile);

      // Enforce authentic Powerplay fielding restriction (max 2 outside 30-yd ring -> aggressive preset)
      if (config.mode !== 'nets') {
        const inPP = isPowerplayOver(cur.legalBalls, config.overs, config.mode);
        if (inPP && s.fieldPreset !== 'aggressive') {
          s.fieldPreset = 'aggressive';
          setFieldPreset('aggressive');
        } else if (!inPP && nextOverIdx === getPowerplayOvers(config.overs) && s.fieldPreset === 'aggressive') {
          s.fieldPreset = 'balanced';
          setFieldPreset('balanced');
        }
      }

      if (s.role === 'batting') {
        s.delivery = generateDelivery(
          config.stadiumId,
          s.difficulty,
          activeFilter,
          config.mode !== 'nets',
          config.mode === 'nets' && s.netsFilter !== 'mixed' ? undefined : bowlerProfile.archetype
        );
        s.phase = 'ready';
        s.phaseTimer = 0;
        // Snappy 1.5-1.9s breathing room between deliveries to reset batting stance
        s.phaseDuration =
          controlMode === 'camera' ? 1.9 : config.mode === 'nets' ? 1.5 : 1.7;
        lastReadySecRef.current = Math.ceil(s.phaseDuration);
        setReadyCountdownUi(Math.ceil(s.phaseDuration));
        setCurrentDelivery(s.delivery);
        setPhaseUi('ready');
      } else {
        // Automatically lock bowling variations to the active over's bowler style (Fast vs Spin)
        const currentKindMeta = BOWL_DELIVERIES.find((d) => d.kind === s.selectedBowlKind);
        if (!currentKindMeta || currentKindMeta.style !== bowlerProfile.style) {
          const nextKind: DeliveryKind = bowlerProfile.style === 'spin' ? 'off_spin' : 'yorker';
          s.selectedBowlKind = nextKind;
          setSelectedBowlKind(nextKind);
          s.targetZ = nextKind === 'yorker' ? 0.88 : 0.66;
          const len = classifyLength(s.targetZ).toUpperCase();
          const handedX = s.opponentHandedness === 'LHB' ? -s.targetX : s.targetX;
          const line = classifyLine(handedX).replace('_', ' ').toUpperCase();
          setBowlAimTag(`${len} · ${line}`);
        }
        s.delivery = null;
        s.phase = 'bowling_target';
        s.phaseTimer = 0;
        setCurrentDelivery(null);
        setPhaseUi('bowling_target');
        const msg = `Bowling to ${cur.striker.name} (${cur.striker.handedness}) — aim pitch & release.`;
        commentaryRef.current = msg;
        setCommentary(msg);
      }
      persistRef.current();
    },
    [config, controlMode, finishMatch, opponentTeam.name, opponentTeam.short, playerTeam.name, playerTeam.short]
  );

  // Auto-advance New Batter card (2.4s) & Over Complete / New Bowler card (2.6s) — no Continue button needed
  useEffect(() => {
    if ((!incomingBatterCard && !overSummary) || inningsBreak || paused) {
      setCardBarDraining(false);
      return;
    }
    setCardBarDraining(false);
    const raf = window.requestAnimationFrame(() => setCardBarDraining(true));
    const isBatter = Boolean(incomingBatterCard);
    const timer = window.setTimeout(
      () => {
        if (isBatter) {
          startNextBallOrTransition(false, true);
        } else {
          startNextBallOrTransition(true, true);
        }
      },
      isBatter ? 2400 : 2600
    );
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [incomingBatterCard, inningsBreak, overSummary, paused, startNextBallOrTransition]);

  // First delivery / resumed delivery setup on mount (resume-safe!)
  useEffect(() => {
    const s = simRef.current;
    const curState = inningsStateRef.current;

    // If user quit during the result cutscene of an ended innings/match, complete that transition cleanly
    if (curState.inningsEnded && !inningsBreakRef.current && !s.pendingFinish) {
      startNextBallOrTransition();
      return;
    }

    // If paused during an over summary or incoming batter transition, leave modal open
    if (inningsBreakRef.current || overSummaryRef.current || incomingBatterCardRef.current) {
      return;
    }

    // If exited right after final ball of over before Over Summary card popped up, advance cleanly
    if (pendingOverSummaryRef.current || pendingIncomingBatterRef.current) {
      startNextBallOrTransition();
      return;
    }

    const activeRole = s.role;
    const curOverIdx = Math.floor(curState.legalBalls / 6);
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
    const bowlingTeamShort = activeRole === 'batting' ? opponentTeam.short : playerTeam.short;
    const bowlerProfile = getBowlerForOver(bowlingTeamShort, curOverIdx, filter);
    currentBowlerRef.current = bowlerProfile;
    setCurrentBowlerUi(bowlerProfile);

    if (activeRole === 'batting') {
      if (!resumeSnap && config.mode !== 'nets' && isPowerplayOver(0, config.overs, config.mode)) {
        s.fieldPreset = 'aggressive';
        setFieldPreset('aggressive');
      }
      const first = generateDelivery(
        config.stadiumId,
        settings.difficulty,
        filter,
        config.mode !== 'nets',
        config.mode === 'nets' && filter !== 'mixed' ? undefined : bowlerProfile.archetype
      );
      s.delivery = first;
      s.phase = 'ready';
      s.phaseTimer = 0;
      s.phaseDuration = 1.8;
      s.ballResolved = false;
      lastReadySecRef.current = 2;
      setReadyCountdownUi(2);
      setCurrentDelivery(first);
      setPhaseUi('ready');
    } else {
      const kindMeta = BOWL_DELIVERIES.find((d) => d.kind === s.selectedBowlKind);
      if (!kindMeta || kindMeta.style !== bowlerProfile.style) {
        const nextKind: DeliveryKind = bowlerProfile.style === 'spin' ? 'off_spin' : 'yorker';
        s.selectedBowlKind = nextKind;
        setSelectedBowlKind(nextKind);
        s.targetZ = nextKind === 'yorker' ? 0.88 : 0.66;
      }
      const len = classifyLength(s.targetZ).toUpperCase();
      const handedX = s.opponentHandedness === 'LHB' ? -s.targetX : s.targetX;
      const line = classifyLine(handedX).replace('_', ' ').toUpperCase();
      setBowlAimTag(`${len} · ${line}`);
      s.delivery = null;
      s.phase = 'bowling_target';
      s.phaseTimer = 0;
      setCurrentDelivery(null);
      setPhaseUi('bowling_target');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, opponentTeam.short, playerTeam.short]);

  // Start live in-match Pose Tracking loop once calibration locks
  const startLivePoseLoop = useCallback(
    async (stream: MediaStream, baseline: CalibrationBaseline) => {
      // Never kill the exact incoming stream if re-attaching
      const reusingSameStream = camStreamRef.current === stream;
      poseSessionRef.current += 1;
      const sessionId = poseSessionRef.current;

      if (stopPoseLoopRef.current) {
        stopPoseLoopRef.current();
        stopPoseLoopRef.current = null;
      }
      if (poseRafRef.current !== null) {
        cancelAnimationFrame(poseRafRef.current);
        poseRafRef.current = null;
      }
      if (camStreamRef.current && !reusingSameStream) {
        camStreamRef.current.getTracks().forEach((t) => t.stop());
      }

      camStreamRef.current = stream;
      baselineRef.current = baseline;
      cameraLastErrRef.current = null;
      setCameraActive(true);
      setControlMode('camera');
      onUpdateSettings({ controlMode: 'camera' });
      setShowCalibration(false);
      setRecalSuggestedMsg(null);
      simRef.current.calibrating = false;
      detectorRef.current.reset();
      bowlDetectorRef.current.reset();
      qualityMonitorRef.current.reset();
      diagTrackerRef.current.reset();
      cameraReleaseQualityRef.current = null;

      // Query real camera permission state for diagnostics
      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        navigator.permissions
          .query({ name: 'camera' as PermissionName })
          .then((res) => {
            cameraPermRef.current = res.state;
          })
          .catch(() => {
            cameraPermRef.current = 'unknown';
          });
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onmute = () => {
          if (sessionId === poseSessionRef.current) {
            cameraLastErrRef.current = 'Camera track muted (app interruption?)';
            setCamHealth('LOST');
            setCamHint('Camera paused — checking…');
          }
        };
        videoTrack.onunmute = () => {
          if (sessionId === poseSessionRef.current) {
            cameraLastErrRef.current = null;
            if (pipVideoRef.current) {
              pipVideoRef.current.play().catch(() => {});
            }
          }
        };
        videoTrack.onended = () => {
          if (sessionId === poseSessionRef.current) {
            cameraLastErrRef.current = 'Camera stream ended by OS/browser';
            setCamHealth('LOST');
            setCamHint('Camera ended — tap Recalibrate or Touch Mode');
          }
        };
      }

      // Wait for React to mount <video ref={pipVideoRef}> after setCameraActive(true)
      const waitForVideoEl = async (): Promise<HTMLVideoElement | null> => {
        for (let attempt = 0; attempt < 36; attempt += 1) {
          if (sessionId !== poseSessionRef.current) return null;
          if (pipVideoRef.current) return pipVideoRef.current;
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => resolve());
          });
        }
        return pipVideoRef.current;
      };

      const landmarkerPromise = initPoseLandmarker();
      const [videoEl, landmarker] = await Promise.all([
        waitForVideoEl(),
        landmarkerPromise.catch((err) => {
          cameraLastErrRef.current =
            err instanceof Error ? err.message : 'PoseLandmarker init failed';
          console.warn('[MatchView] PoseLandmarker init failed:', cameraLastErrRef.current);
          return null;
        }),
      ]);

      if (sessionId !== poseSessionRef.current) return;
      if (!videoEl || !landmarker) {
        setCamHealth('LOST');
        setCamHint(
          !landmarker
            ? 'Tracker init error — tap Recalibrate or Touch Mode'
            : 'Camera preview not ready — tap Recalibrate'
        );
        return;
      }

      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      videoEl.play().catch((err) => {
        cameraLastErrRef.current =
          err instanceof Error ? `video.play: ${err.message}` : 'video.play blocked';
        console.warn('[MatchView]', cameraLastErrRef.current);
      });

      const isMobile =
        typeof navigator !== 'undefined' &&
        (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1);
      // With off-main-thread worker inference, process every fresh frame immediately (gated by inFlight).
      // On main-thread fallback, keep a light cap so Three.js rendering stays fluid.
      const minIntervalMs = isMobile ? (isPoseWorkerActive() ? 16 : 30) : 16;
      let consecutiveInferErrs = 0;
      let cpuFallbackTriggered = false;

      let prevFrameTs = 0;
      outOfFrameMsRef.current = 0;
      lostTrackingMsRef.current = 0;
      recoverInFrameMsRef.current = 0;
      outPausedUiRef.current = false;
      simRef.current.outOfPosition = false;
      setOutOfPositionBanner({ active: false, command: '' });

      const loopHandle = startPoseVideoLoop(
        videoEl,
        landmarker,
        (results, stats) => {
          if (sessionId !== poseSessionRef.current) return;
          const video = pipVideoRef.current;
          const canvas = pipCanvasRef.current;
          if (!video) return;

          const ts = stats.timestampMs;
          const dtFrame = prevFrameTs > 0 ? Math.min(120, Math.max(10, ts - prevFrameTs)) : 38;
          prevFrameTs = ts;

          const lm = results.landmarks?.[0] ?? null;
          const s = simRef.current;
          const quality = qualityMonitorRef.current.update(lm, ts, stats.frameAgeMs, true);

          if (quality.health === 'LOST' || quality.stale) {
            lostTrackingMsRef.current += dtFrame;
            // Allow fast-swing motion blur to pass without wiping out an active shot trajectory
            if (lostTrackingMsRef.current >= 420) {
              detectorRef.current.onTrackingLoss();
            }
          } else {
            lostTrackingMsRef.current = 0;
            consecutiveInferErrs = 0;
            if (stats.lastError === null) {
              cameraLastErrRef.current = null;
            }
          }

          if (ts - lastConfUiTsRef.current >= 180) {
            lastConfUiTsRef.current = ts;
            setCamHealth((prev) => (prev === quality.health ? prev : quality.health));
            setCamHint((prev) => (prev === quality.userHint ? prev : quality.userHint));

            const recalHint = shouldTriggerRecalibration(
              baselineRef.current,
              lm,
              lostTrackingMsRef.current,
              video.videoWidth,
              video.videoHeight
            );
            setRecalSuggestedMsg((prev) => (prev === recalHint ? prev : recalHint));
          }

          const runupProgForPos =
            s.phase === 'runup' && s.phaseDuration > 0 ? s.phaseTimer / s.phaseDuration : 0;
          const isLiveSwingWindow =
            s.role === 'batting' && (s.phase === 'flight' || (s.phase === 'runup' && runupProgForPos >= 0.72));
          // Never abort or pause out-of-position while the batter is actively leaning/swinging at a ball
          const shouldMonitorPos =
            !s.paused &&
            !s.calibrating &&
            !s.inningsBreak &&
            !s.inningsLocked &&
            !s.pendingFinish &&
            !isLiveSwingWindow &&
            (s.phase !== 'result' || outPausedUiRef.current);

          if (shouldMonitorPos) {
            if (!quality.inPosition) {
              recoverInFrameMsRef.current = 0;
              outOfFrameMsRef.current += dtFrame;

              if (!outPausedUiRef.current && outOfFrameMsRef.current >= 950) {
                outPausedUiRef.current = true;
                s.outOfPosition = true;
                setOutOfPositionBanner({ active: true, command: quality.inPosCommand });
                triggerHaptic(35);
              } else if (outPausedUiRef.current) {
                setOutOfPositionBanner((prev) =>
                  prev.command === quality.inPosCommand
                    ? prev
                    : { active: true, command: quality.inPosCommand }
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
                if (recoverInFrameMsRef.current >= 450) {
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
            const batExt = getLastBatExtension();
            const hasBatExt = Boolean(batExt?.detected);
            if (hasBatExt !== batDetectedRef.current) {
              batDetectedRef.current = hasBatExt;
              setBatObjectDetected(hasBatExt);
            }

            const flightProg =
              s.phase === 'flight' && s.phaseDuration > 0 ? s.phaseTimer / s.phaseDuration : 0;
            // CRITICAL FIX: Arm camera swing ONLY after ball is released and clearly in flight
            // so pre-release swings / follow-throughs never teleport or skip a delivery.
            const armed =
              !s.paused &&
              !s.calibrating &&
              !s.inningsBreak &&
              !s.overBreak &&
              !s.outOfPosition &&
              !s.inningsLocked &&
              !s.ballResolved &&
              !s.shotTriggered &&
              s.phase === 'flight' &&
              flightProg >= 0.24 &&
              flightProg <= 1.24;

            const deliveryCtx = s.delivery
              ? {
                  deliveryId: ballSeqRef.current,
                  delivery: s.delivery,
                  flightProgress: s.phase === 'flight' ? flightProg : 0,
                  flightDurationSec:
                    s.phase === 'flight'
                      ? s.phaseDuration
                      : computeFlightDuration(s.delivery, s.difficulty),
                }
              : null;

            const swing = detectorRef.current.update(
              lm,
              baselineRef.current,
              s.handedness,
              ts,
              armed,
              deliveryCtx,
              quality,
              cameraInvertXRef.current
            );
            if (swing && armed) {
              lastSwingDxRef.current = typeof swing.swingDx === 'number' ? swing.swingDx : null;
              const shotLabel = getShotDef(swing.zone).label;
              setLastCamSwing(
                `${shotLabel}${swing.shotClass === 'defensive' ? ' · DEF' : swing.lofted ? ' · LOFT' : ''}`
              );
              diagTrackerRef.current.recordShot(
                swing.shotClass,
                swing.trackingQuality,
                swing.deliveryId
              );
              // Compensate strictly for unmeasured delay BEFORE frame timestamping:
              // camera sensor/ISP/WebView buffer lag + midpoint of the current frame interval.
              // (stats.inferenceMs is already excluded because poseRuntime stamps ts before inference.)
              const sensorLeadMs = isMobile ? 42 : 18;
              const frameMidLeadMs = Math.min(48, Math.max(0, stats.frameAgeMs * 0.45));
              const latencyLeadMs = Math.min(92, sensorLeadMs + frameMidLeadMs);
              const compensatedSwingTs = swing.timestamp - latencyLeadMs;
              const compensatedContactTs = swing.estimatedContactAt - latencyLeadMs;
              // Keep camera swing power honest so normal drives stay along the ground
              const powerAdjusted =
                swing.shotClass === 'defensive'
                  ? Math.min(0.72, swing.powerScale)
                  : swing.powerScale;
              executeBattingCommand({
                zone: swing.zone,
                lofted: swing.shotClass === 'defensive' ? false : swing.lofted,
                powerScale: powerAdjusted,
                timingDeltaOverride: undefined,
                source: 'camera',
                deliveryId: swing.deliveryId,
                swingTimestampMs: compensatedSwingTs,
                estimatedContactAtMs: compensatedContactTs,
              });
            }
            trail = detectorRef.current.getTrail();
            accent = armed ? (hasBatExt ? '#FFC20F' : '#78FF06') : '#38BDF8';
          } else {
            const bowlArmed =
              !s.paused &&
              !s.calibrating &&
              !s.inningsBreak &&
              !s.overBreak &&
              !s.pendingFinish &&
              !s.outOfPosition &&
              !s.inningsLocked &&
              !s.ballResolved &&
              !pendingBowlReleaseRef.current &&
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

            if (res.release && bowlArmed) {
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
              s.footstepIdx = 0;
              // Run the bowler smoothly into the popping crease instead of teleporting straight to flight
              const remaining = Math.max(0.18, 1 - bowlingRunupRef.current);
              pendingBowlReleaseRef.current = {
                delivery,
                releaseQuality: rel.releaseQuality,
                source: 'camera',
                speedSec: delivery.style === 'spin' ? Math.max(0.32, remaining * 0.44) : Math.max(0.36, remaining * 0.56),
              };
              if (s.phase !== 'bowling_release') {
                bowlingRunupRef.current = Math.max(0.05, bowlingRunupRef.current);
                s.phase = 'bowling_release';
                setPhaseUi('bowling_release');
              }
              setCurrentDelivery(delivery);
              setBowlReleaseSweetSpot(false);
              setBowlCueText('RUN UP!');
              setShowBowlTelemetry(false);
              setLastCamBowl(`${delivery.speedKph} kph · ${delivery.lengthBand}`);
              triggerHaptic(18);
              soundEngine.playClick();
            }

            trail = bowlDetectorRef.current.getTrail();
            accent = bowlArmed ? (res.paceEnergy > 0.35 ? '#FFC20F' : '#78FF06') : '#38BDF8';
          }

          if (showDebugOverlayRef.current) {
            const rt = getPoseRuntimeStatus();
            const liveTrack = camStreamRef.current?.getVideoTracks()[0];
            const streamStatus: TrackingDiagnosticsSnapshot['streamStatus'] = liveTrack
              ? liveTrack.readyState === 'live'
                ? liveTrack.muted
                  ? 'muted'
                  : 'active'
                : 'ended'
              : 'none';
            const permState: TrackingDiagnosticsSnapshot['permissionStatus'] =
              cameraPermRef.current === 'granted' ||
              cameraPermRef.current === 'denied' ||
              cameraPermRef.current === 'prompt'
                ? cameraPermRef.current
                : 'unknown';
            const snap = diagTrackerRef.current.recordFrame(
              ts,
              stats.inferenceMs,
              stats.frameAgeMs,
              stats.droppedFrames,
              quality.health,
              quality.internalScore,
              detectorRef.current.getPhase(),
              getActivePoseRuntimeLabel(),
              {
                poseDetected: Boolean(lm && lm.length >= 25),
                lastTimestampMs: ts,
                lastError: stats.lastError ?? cameraLastErrRef.current ?? rt.lastInferenceError,
                sessionId: stats.loopSessionId,
                videoReadyState: video.readyState,
                videoWidth: video.videoWidth,
                videoHeight: video.videoHeight,
                streamStatus,
                landmarkerStatus: rt.initStatus,
                delegate: rt.delegate,
                permissionStatus: permState,
                sideOnDetected: quality.sideOnDetected,
              }
            );
            // Throttle React state update (~250ms) so mobile UI stays smooth
            if (ts - lastDiagUiTsRef.current >= 250) {
              lastDiagUiTsRef.current = ts;
              setDiagSnapshot(snap);
            }
          }

          if (canvas && showPipRef.current) {
            const vw = video.videoWidth || 320;
            const vh = video.videoHeight || 240;
            const targetW = Math.min(vw, 240);
            const targetH = Math.max(1, Math.round((vh * targetW) / vw));
            if (canvas.width !== targetW || canvas.height !== targetH) {
              canvas.width = targetW;
              canvas.height = targetH;
            }
            const ctx = canvas.getContext('2d');
            if (ctx) {
              drawPoseSkeleton(
                ctx,
                canvas.width,
                canvas.height,
                lm,
                trail,
                accent,
                true,
                true
              );
            }
          }
        },
        minIntervalMs,
        (errMsg) => {
          cameraLastErrRef.current = errMsg;
          consecutiveInferErrs += 1;
          // Auto-recover incompatible Android WebView GPU delegates by switching cleanly to CPU
          if (
            !cpuFallbackTriggered &&
            consecutiveInferErrs >= 5 &&
            getPoseRuntimeStatus().delegate === 'GPU' &&
            sessionId === poseSessionRef.current
          ) {
            cpuFallbackTriggered = true;
            setCamHint('Switching tracker to CPU mode…');
            reinitPoseLandmarkerCpu()
              .then(() => {
                if (sessionId === poseSessionRef.current && camStreamRef.current && baselineRef.current) {
                  startLivePoseLoop(camStreamRef.current, baselineRef.current);
                }
              })
              .catch((e) => {
                cameraLastErrRef.current =
                  e instanceof Error ? `CPU fallback: ${e.message}` : 'CPU fallback failed';
              });
          }
        }
      );

      stopPoseLoopRef.current = loopHandle.stop;
    },
    [config.stadiumId, executeBattingCommand, onUpdateSettings]
  );

  // Keep PiP video stream attached and recover playback after Android WebView visibility interruptions
  useEffect(() => {
    if (!cameraActive) return;
    const ensurePlay = () => {
      const video = pipVideoRef.current;
      const stream = camStreamRef.current;
      if (!video || !stream) return;
      if (video.srcObject !== stream) {
        video.srcObject = stream;
      }
      if (video.paused) {
        video.play().catch(() => {});
      }
    };
    ensurePlay();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        ensurePlay();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [showPip, cameraActive]);

  const handleCameraFallback = useCallback(() => {
    pendingBowlReleaseRef.current = null;
    stopCameraResources();
    setShowCalibration(false);
    simRef.current.calibrating = false;
    setControlMode('swipe');
    onUpdateSettings({ controlMode: 'swipe' });
  }, [onUpdateSettings, stopCameraResources]);

  const handleRecalibrate = useCallback(() => {
    pendingBowlReleaseRef.current = null;
    stopCameraResources();
    setShowCalibration(true);
    simRef.current.calibrating = true;
  }, [stopCameraResources]);

  const switchControlMode = useCallback(
    (nextMode: ControlMode) => {
      if (nextMode === 'camera') {
        setControlMode('camera');
        onUpdateSettings({ controlMode: 'camera' });
        if (!cameraActive) {
          handleRecalibrate();
        }
        return;
      }
      pendingBowlReleaseRef.current = null;
      stopCameraResources();
      setShowCalibration(false);
      simRef.current.calibrating = false;
      setControlMode(nextMode);
      onUpdateSettings({ controlMode: nextMode });
    },
    [cameraActive, handleRecalibrate, onUpdateSettings, stopCameraResources]
  );

  // Bowling actions
  const startReleaseMeter = useCallback(() => {
    const s = simRef.current;
    if (s.role !== 'bowling' || s.phase !== 'bowling_target' || s.inningsLocked || s.pendingFinish) return;
    releaseValRef.current = 0.1;
    releaseDirRef.current = 1;
    bowlingRunupRef.current = 0;
    s.footstepIdx = 0;
    s.phase = 'bowling_release';
    setBowlReleaseSweetSpot(false);
    setBowlCueText(null);
    setShowBowlTelemetry(false);
    setPhaseUi('bowling_release');
    soundEngine.playClick();
  }, []);

  const selectBowlDelivery = useCallback((kind: DeliveryKind) => {
    setSelectedBowlKind(kind);
    const s = simRef.current;
    s.selectedBowlKind = kind;
    if (kind === 'bouncer') {
      s.targetZ = 0.42;
    } else if (kind === 'yorker') {
      s.targetZ = 0.88;
    } else if (s.targetZ < 0.5 || s.targetZ > 0.84) {
      s.targetZ = 0.66;
    }
    const len = classifyLength(s.targetZ).toUpperCase();
    const handedX = s.opponentHandedness === 'LHB' ? -s.targetX : s.targetX;
    const line = classifyLine(handedX).replace('_', ' ').toUpperCase();
    setBowlAimTag(`${len} · ${line}`);
  }, []);

  const releaseBowl = useCallback(() => {
    const s = simRef.current;
    if (
      s.role !== 'bowling' ||
      s.phase !== 'bowling_release' ||
      s.inningsLocked ||
      s.pendingFinish ||
      s.ballResolved ||
      pendingBowlReleaseRef.current !== null
    ) {
      return;
    }
    cameraReleaseQualityRef.current = null;
    const val = releaseValRef.current;
    const quality = Math.max(0.1, 1 - Math.abs(val - 0.5) * 2.1);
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
    // If the bowler is already at the popping crease, release immediately; otherwise sprint smoothly to the crease
    if (bowlingRunupRef.current >= 0.94) {
      bowlingRunupRef.current = 1;
      s.delivery = delivery;
      s.phase = 'flight';
      s.phaseTimer = 0;
      s.phaseDuration = computeFlightDuration(delivery, s.difficulty);
      s.bouncePlayed = false;
      s.shotTriggered = false;
      s.ballResolved = false;
      setCurrentDelivery(delivery);
      setBowlReleaseSweetSpot(false);
      setBowlCueText('BOWL!');
      setShowBowlTelemetry(false);
      setPhaseUi('flight');
      triggerHaptic(22);
      soundEngine.playReleaseChime();
      setCommentary(`${delivery.label} delivered at ${delivery.speedKph} kph!`);
    } else {
      s.delivery = delivery;
      pendingBowlReleaseRef.current = {
        delivery,
        releaseQuality: quality,
        source: 'manual',
        speedSec: Math.max(0.18, (1 - bowlingRunupRef.current) * 0.44),
      };
      setCurrentDelivery(delivery);
      setBowlReleaseSweetSpot(false);
      setBowlCueText('RUN UP!');
      triggerHaptic(14);
      soundEngine.playClick();
    }
  }, [config.stadiumId]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();

      if (k === 'escape' || k === 'p') {
        if (!showCalibration && !inningsBreak) setPaused((prev) => !prev);
        return;
      }

      const s = simRef.current;
      if (s.paused || s.calibrating || s.inningsBreak || s.inningsLocked || s.pendingFinish) return;

      if (s.role === 'batting') {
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
          arrowleft: s.handedness === 'RHB' ? 'front_leg' : 'front_off',
          arrowright: s.handedness === 'RHB' ? 'front_off' : 'front_leg',
          arrowup: 'back_middle',
          arrowdown: 'front_middle',
        };
        if (map[k]) {
          e.preventDefault();
          executeBattingCommand({ zone: map[k], source: 'keyboard' });
        }
      } else {
        if (k === ' ' || k === 'enter') {
          e.preventDefault();
          if (s.phase === 'bowling_target') startReleaseMeter();
          else if (s.phase === 'bowling_release') releaseBowl();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [executeBattingCommand, inningsBreak, releaseBowl, showCalibration, startReleaseMeter]);

  // Main 60fps requestAnimationFrame loop
  useEffect(() => {
    const tick = (ts: number) => {
      if (!lastTsRef.current) lastTsRef.current = ts;
      const dt = Math.min(0.05, (ts - lastTsRef.current) / 1000);
      lastTsRef.current = ts;

      const s = simRef.current;

      if (!s.paused && !s.calibrating && !s.inningsBreak && !s.overBreak && !s.outOfPosition) {
        if (hitstopRef.current > 0) {
          hitstopRef.current = Math.max(0, hitstopRef.current - dt);
        } else {
          s.shake = Math.max(0, s.shake - dt * 26);
          s.flashAlpha = Math.max(0, s.flashAlpha - dt * 2.8);
          if (s.swingAnim > 0 && s.swingAnim < 1) {
            const swingRate = s.role === 'bowling' ? 1.9 : 3.8;
            s.swingAnim = Math.min(1, s.swingAnim + dt * swingRate);
          }
          if (s.umpireSignal !== 'idle') {
            if (s.phase === 'result' && s.phaseTimer < s.ballFinishSec) {
              s.umpireAnim = 0;
            } else {
              s.umpireAnim = Math.min(1, s.umpireAnim + dt * 2.1);
            }
          }

          if (s.particles.length > 0) {
            s.particles = s.particles.filter((p) => {
              p.life -= dt;
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              p.vy += 320 * dt;
              return p.life > 0;
            });
          }

          if (s.stumpsBroken) {
            for (const d of s.stumpDebris) {
              d.x += d.vx * dt;
              d.y += d.vy * dt;
              d.vy += 580 * dt;
              d.rot += d.vrot * dt;
            }
          }

          if (s.phase === 'bowling_release' && !s.inningsLocked) {
            const pending = pendingBowlReleaseRef.current;
            const runDur = pending ? pending.speedSec : 1.05;
            bowlingRunupRef.current = Math.min(1, bowlingRunupRef.current + dt / runDur);
            const runP = bowlingRunupRef.current;
            const stepMarks = [0.18, 0.40, 0.62, 0.82];
            if (s.footstepIdx < stepMarks.length && runP >= stepMarks[s.footstepIdx]) {
              soundEngine.playFootstep(0.65 + runP * 0.6);
              s.footstepIdx += 1;
            }

            if (pending) {
              if (runP >= 1) {
                pendingBowlReleaseRef.current = null;
                const d = pending.delivery;
                s.delivery = d;
                s.phase = 'flight';
                s.phaseTimer = 0;
                s.phaseDuration = computeFlightDuration(d, s.difficulty);
                s.bouncePlayed = false;
                s.shotTriggered = false;
                s.ballResolved = false;
                setCurrentDelivery(d);
                setBowlReleaseSweetSpot(false);
                setBowlCueText('BOWL!');
                setShowBowlTelemetry(false);
                setPhaseUi('flight');
                setCommentary(
                  pending.source === 'camera'
                    ? `${d.label} bowled at ${d.speedKph} kph (${d.lineBand.replace('_', ' ')}).`
                    : `${d.label} delivered at ${d.speedKph} kph!`
                );
                triggerHaptic(22);
                soundEngine.playReleaseChime();
              }
            } else {
              releaseValRef.current += releaseDirRef.current * 1.58 * dt;
              if (releaseValRef.current >= 1) {
                releaseValRef.current = 1;
                releaseDirRef.current = -1;
              } else if (releaseValRef.current <= 0) {
                releaseValRef.current = 0;
                releaseDirRef.current = 1;
              }
              const inZone = releaseValRef.current >= 0.37 && releaseValRef.current <= 0.63;
              setBowlReleaseSweetSpot((prev) => (prev === inZone ? prev : inZone));
              if (releaseNeedleRef.current) {
                releaseNeedleRef.current.style.left = `${releaseValRef.current * 100}%`;
              }
            }
          }

          if (s.phase === 'ready' && !s.inningsLocked) {
            s.phaseTimer += dt;
            const remSec = Math.max(0, Math.ceil(s.phaseDuration - s.phaseTimer));
            if (remSec !== lastReadySecRef.current) {
              lastReadySecRef.current = remSec;
              setReadyCountdownUi(remSec);
            }
            if (s.phaseTimer >= s.phaseDuration) {
              lastReadySecRef.current = 0;
              setReadyCountdownUi(0);
              s.phase = 'runup';
              s.phaseTimer = 0;
              // Shorter, smoother run-up for slow spin bowlers vs full pace run-up for fast bowlers
              s.phaseDuration = s.delivery?.style === 'spin' ? 0.68 : 0.98;
              s.footstepIdx = 0;
              // Clear pre-ball idle fidgets cleanly before bowler begins run-up
              detectorRef.current.clearSamples(ballSeqRef.current);
              setPhaseUi('runup');
            }
          } else if (s.phase === 'runup' && !s.inningsLocked) {
            s.phaseTimer += dt;
            const rp = s.phaseTimer / s.phaseDuration;
            const stepMarks = [0.18, 0.38, 0.56, 0.72, 0.88];
            if (s.footstepIdx < stepMarks.length && rp >= stepMarks[s.footstepIdx]) {
              soundEngine.playFootstep(0.65 + rp * 0.65);
              s.footstepIdx += 1;
            }
            if (s.phaseTimer >= s.phaseDuration) {
              s.phase = 'flight';
              s.phaseTimer = 0;
              s.phaseDuration = computeFlightDuration(s.delivery, s.difficulty);
              flightStartMsRef.current = performance.now();
              predictedContactTimeMsRef.current = predictBallContactTimeMs(
                flightStartMsRef.current,
                s.phaseDuration
              );
              if (!s.shotTriggered) {
                shotDebugRef.current = {
                  ...createEmptyShotDebugInfo(ballSeqRef.current),
                  predictedContactTimeMs: Math.round(predictedContactTimeMsRef.current),
                };
                if (showDebugOverlayRef.current) {
                  setShotDebugSnap(shotDebugRef.current);
                }
                // Always clear stale pre-release wrist motion so early swings before release never fire at t=0
                detectorRef.current.clearSamples(ballSeqRef.current);
              }
              triggerHaptic(18);
              soundEngine.playReleaseChime();
              setPhaseUi('flight');
              if (timingMarkerRef.current) {
                timingMarkerRef.current.style.left = '0%';
              }
            }
          } else if (s.phase === 'flight' && !s.inningsLocked) {
            s.phaseTimer += dt;
            const prog = s.phaseTimer / s.phaseDuration;
            if (timingMarkerRef.current) {
              timingMarkerRef.current.style.left = `${Math.min(100, prog * 100)}%`;
            }
            if (s.role === 'bowling' && prog >= 0.32) {
              setBowlCueText((prev) => (prev === null ? prev : null));
            }

            const bounceProg = s.delivery
              ? s.role === 'bowling'
                ? Math.max(0.20, Math.min(0.95, (s.delivery.bounceZ - 0.14) / 0.86))
                : s.delivery.bounceZ - 0.08
              : 0.7;

            if (s.delivery && !s.bouncePlayed && prog >= bounceProg && s.delivery.bounceZ < 0.97) {
              s.bouncePlayed = true;
              soundEngine.playBounce();
              const canvas = canvasRef.current;
              if (canvas) {
                const g = getPitchGeom(canvas.clientWidth, canvas.clientHeight);
                const visualZ = s.role === 'bowling' ? bowlingScreenZ(s.delivery.bounceZ) : s.delivery.bounceZ;
                const bp = projectPitch(g, s.delivery.bounceX, visualZ);
                spawnBurst(bp.px, bp.py, '#E5D3B3', 10, 105);
              }
            }

            // In Bowling View, resolve the AI batter's stroke right as the ball reaches the popping crease (0.96)
            // Keep Batting View's 1.30 grace window intact so in-flight camera tracking frames are never dropped.
            if (s.role === 'bowling' && prog >= 0.96 && s.delivery && !s.ballResolved && !s.shotTriggered) {
              s.shotTriggered = true;
              const releaseQuality =
                cameraReleaseQualityRef.current ??
                Math.max(0.1, 1 - Math.abs(releaseValRef.current - 0.5) * 2.1);
              cameraReleaseQualityRef.current = null;
              const outcome = simulateBotShot(
                s.delivery,
                releaseQuality,
                config.stadiumId,
                s.difficulty,
                s.fieldPreset,
                s.opponentHandedness
              );
              s.activeShotZone = outcome.shotZone;
              s.activeLofted = outcome.lofted;
              // Sync bat impact mid-swing on hits/edges; slightly delayed poke on misses/bowled
              if (outcome.shotZone !== null && outcome.contactResult !== 'MISS') {
                s.swingAnim = 0.22;
                soundEngine.playWhoosh();
              } else if (outcome.shotZone !== null) {
                s.swingAnim = 0.08;
                soundEngine.playWhoosh();
              } else {
                s.swingAnim = 0.01;
              }
              commitOutcome(outcome, s.delivery);
            } else if (s.role === 'batting' && prog >= 1.30 && s.delivery && !s.ballResolved && !s.shotTriggered) {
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
              shotDebugRef.current = {
                ...shotDebugRef.current,
                deliveryId: ballSeqRef.current,
                predictedContactTimeMs:
                  predictedContactTimeMsRef.current > 0
                    ? Math.round(predictedContactTimeMsRef.current)
                    : null,
                swingDetected: false,
                timingClassification: 'MISSED',
                shotExecuted: false,
                contactResult: 'MISS',
                shotLabel: outcome.shotLabel,
              };
              if (showDebugOverlayRef.current) {
                setShotDebugSnap(shotDebugRef.current);
              }
              commitOutcome(outcome, s.delivery);
            }
          } else if (s.phase === 'result') {
            s.phaseTimer += dt;
            if (s.role === 'bowling' && s.phaseTimer >= 0.22) {
              setShowBowlTelemetry((prev) => (prev ? prev : true));
            }
            if (s.phaseTimer >= s.phaseDuration) {
              startNextBallOrTransition();
            }
          }
        }
      }

      const umpireCutsceneActive =
        config.mode !== 'nets' &&
        s.phase === 'result' &&
        s.umpireSignal !== 'idle' &&
        s.phaseTimer >= s.ballFinishSec;

      const ballPhaseProgress =
        s.phase === 'result'
          ? Math.min(1, s.phaseTimer / Math.max(0.35, s.ballFinishSec))
          : s.phaseDuration > 0
            ? Math.min(1, s.phaseTimer / s.phaseDuration)
            : 0;

      const frameRenderState: RenderState = {
        stadiumId: config.stadiumId,
        playerTeam,
        opponentTeam,
        role: s.role,
        handedness: s.handedness,
        opponentHandedness: s.opponentHandedness,
        fieldPreset: s.fieldPreset,
        showBounceRing: s.showBounceRing,
        phase: s.phase,
        phaseProgress: ballPhaseProgress,
        delivery: s.delivery,
        outcome: s.outcome,
        activeShotZone: s.activeShotZone,
        activeLofted: s.activeLofted,
        swingAnimProgress: s.swingAnim,
        umpireSignal: s.umpireSignal,
        umpireAnim: s.umpireAnim,
        umpireCutsceneActive,
        shake: s.shake,
        flashAlpha: s.flashAlpha,
        particles: s.particles,
        stumpDebris: s.stumpDebris,
        stumpsBroken: s.stumpsBroken,
        bowlingSide: s.bowlingSide,
        bowlingRunupProgress: bowlingRunupRef.current,
        targetX: s.targetX,
        targetZ: s.targetZ,
        hoverX: s.hoverX,
        hoverZ: s.hoverZ,
        showFieldDebug: showDebugOverlayRef.current,
        isPractice: config.mode === 'nets',
        nowMs: ts,
      };
      renderStateRef.current = frameRenderState;

      // Render 2D Canvas strictly as fallback when WebGL 3D is unavailable
      const canvas = canvasRef.current;
      if (canvas && !threeCtrlRef.current) {
        const isMob =
          /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
        const dpr = Math.min(window.devicePixelRatio || 1, isMob ? 1.75 : 2);
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (w > 0 && h > 0 && (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr))) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (ctx && w > 0 && h > 0) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderFrame(ctx, w, h, bgImgRef.current, frameRenderState);
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [commitOutcome, config.mode, config.stadiumId, opponentTeam, playerTeam, spawnBurst, startNextBallOrTransition]);

  // Mount unified Three.js 3D stadium & pitch world (serves both Batting POV and Bowling POV)
  useEffect(() => {
    if (!threeAvailable) return;
    const mountEl = threeMountRef.current;
    if (!mountEl) return;

    const getFallbackState = (): RenderState => ({
      stadiumId: config.stadiumId,
      playerTeam,
      opponentTeam,
      role: simRef.current.role,
      handedness: simRef.current.handedness,
      opponentHandedness: simRef.current.opponentHandedness,
      fieldPreset: simRef.current.fieldPreset,
      showBounceRing: simRef.current.showBounceRing,
      phase: simRef.current.phase,
      phaseProgress: 0,
      delivery: simRef.current.delivery,
      outcome: simRef.current.outcome,
      activeShotZone: simRef.current.activeShotZone,
      activeLofted: simRef.current.activeLofted,
      swingAnimProgress: simRef.current.swingAnim,
      umpireSignal: simRef.current.umpireSignal,
      umpireAnim: simRef.current.umpireAnim,
      shake: simRef.current.shake,
      flashAlpha: simRef.current.flashAlpha,
      particles: simRef.current.particles,
      stumpDebris: simRef.current.stumpDebris,
      stumpsBroken: simRef.current.stumpsBroken,
      bowlingSide: simRef.current.bowlingSide,
      bowlingRunupProgress: 0,
      targetX: simRef.current.targetX,
      targetZ: simRef.current.targetZ,
      hoverX: simRef.current.hoverX,
      hoverZ: simRef.current.hoverZ,
      showFieldDebug: showDebugOverlayRef.current,
      isPractice: config.mode === 'nets',
      nowMs: performance.now(),
    });

    const ctrl = createCricket3DScene(
      mountEl,
      () => renderStateRef.current ?? getFallbackState(),
      () => setThreeAvailable(false)
    );
    threeCtrlRef.current = ctrl;

    const handleWinResize = () => {
      ctrl.resize(mountEl.clientWidth, mountEl.clientHeight);
    };
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (entry) {
          ctrl.resize(entry.contentRect.width, entry.contentRect.height);
        }
      });
      ro.observe(mountEl);
    } else {
      window.addEventListener('resize', handleWinResize);
    }

    return () => {
      if (ro) {
        ro.disconnect();
      } else {
        window.removeEventListener('resize', handleWinResize);
      }
      ctrl.dispose();
      if (threeCtrlRef.current === ctrl) {
        threeCtrlRef.current = null;
      }
    };
  }, [config.mode, config.stadiumId, opponentTeam, playerTeam, threeAvailable]);

  // Unified pointer handlers: Bowling Target Aim (Tap & Drag) + Batting Touch Swipe
  const updateAimTag = (x: number, z: number) => {
    const len = classifyLength(z).toUpperCase();
    const handedX = simRef.current.opponentHandedness === 'LHB' ? -x : x;
    const line = classifyLine(handedX).replace('_', ' ').toUpperCase();
    setBowlAimTag(`${len} · ${line}`);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    const s = simRef.current;
    if (s.paused || s.calibrating || s.inningsBreak || s.inningsLocked || s.pendingFinish) return;

    if (s.role === 'bowling' && s.phase === 'bowling_target') {
      const hit = threeCtrlRef.current?.screenToPitchTarget
        ? threeCtrlRef.current.screenToPitchTarget(e.clientX, e.clientY)
        : (() => {
            const rect = e.currentTarget.getBoundingClientRect();
            return screenToPitch(
              getPitchGeom(rect.width, rect.height),
              e.clientX - rect.left,
              e.clientY - rect.top,
              'bowling'
            );
          })();
      if (hit) {
        aimDragPointerRef.current = e.pointerId;
        s.targetX = hit.x;
        s.targetZ = hit.z;
        updateAimTag(hit.x, hit.z);
        soundEngine.playClick();
      }
      return;
    }

    if (
      s.role === 'batting' &&
      (s.phase === 'ready' || s.phase === 'runup' || s.phase === 'flight') &&
      !s.ballResolved &&
      !s.shotTriggered
    ) {
      swipeRef.current = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        fired: false,
      };
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const s = simRef.current;
    if (s.role === 'bowling' && s.phase === 'bowling_target') {
      const hit = threeCtrlRef.current?.screenToPitchTarget
        ? threeCtrlRef.current.screenToPitchTarget(e.clientX, e.clientY)
        : (() => {
            const rect = e.currentTarget.getBoundingClientRect();
            return screenToPitch(
              getPitchGeom(rect.width, rect.height),
              e.clientX - rect.left,
              e.clientY - rect.top,
              'bowling'
            );
          })();
      s.hoverX = hit ? hit.x : null;
      s.hoverZ = hit ? hit.z : null;
      if (hit && aimDragPointerRef.current === e.pointerId) {
        s.targetX = hit.x;
        s.targetZ = hit.z;
        updateAimTag(hit.x, hit.z);
      }
      return;
    }

    if (
      s.role === 'batting' &&
      swipeRef.current &&
      swipeRef.current.pointerId === e.pointerId &&
      !swipeRef.current.fired &&
      s.phase === 'flight' &&
      !s.ballResolved &&
      !s.inningsLocked &&
      !s.paused &&
      !s.calibrating &&
      !s.inningsBreak
    ) {
      const dx = e.clientX - swipeRef.current.x;
      const dy = e.clientY - swipeRef.current.y;
      const dist = Math.hypot(dx, dy);
      const curProg = s.phaseDuration > 0 ? s.phaseTimer / s.phaseDuration : 0;
      const readyToFireOnMove =
        dy > -26 ? dist >= 34 : dist >= 115 || (curProg >= 0.72 && dist >= 34);
      if (readyToFireOnMove) {
        const mapped = mapSwipeToShot(dx, dy, s.handedness, s.lofted);
        if (mapped) {
          const didFire = executeBattingCommand({
            zone: mapped.zone,
            lofted: mapped.lofted,
            source: 'swipe',
          });
          if (didFire && swipeRef.current) {
            swipeRef.current.fired = true;
          }
        }
      }
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore synthetic pointer events
    }
    if (aimDragPointerRef.current === e.pointerId) {
      aimDragPointerRef.current = null;
    }
    const s = simRef.current;
    if (!swipeRef.current || swipeRef.current.pointerId !== e.pointerId) return;

    if (
      !swipeRef.current.fired &&
      s.role === 'batting' &&
      s.phase === 'flight' &&
      !s.ballResolved &&
      !s.inningsLocked &&
      !s.paused &&
      !s.calibrating &&
      !s.inningsBreak
    ) {
      const dx = e.clientX - swipeRef.current.x;
      const dy = e.clientY - swipeRef.current.y;
      const mapped = mapSwipeToShot(dx, dy, s.handedness, s.lofted);
      if (mapped) {
        const didFire = executeBattingCommand({
          zone: mapped.zone,
          lofted: mapped.lofted,
          source: 'swipe',
        });
        if (didFire && swipeRef.current) {
          swipeRef.current.fired = true;
        }
      }
    }

    swipeRef.current = null;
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

  const activeTeamScore = role === 'batting' ? playerRuns : opponentRuns;
  const activeTeamWkts = Math.min(effectiveMaxWkts, role === 'batting' ? playerWickets : opponentWickets);
  const activeTeamBalls = role === 'batting' ? playerBalls : opponentBalls;
  const activeTeamObj = role === 'batting' ? playerTeam : opponentTeam;
  const currentRunRate =
    activeTeamBalls > 0 ? ((activeTeamScore / activeTeamBalls) * 6).toFixed(2) : '0.00';
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining !== null && ballsRemaining > 0
      ? ((runsNeeded / ballsRemaining) * 6).toFixed(2)
      : null;
  const bowlerBallsSoFar = activeRoleBalls.filter(
    (b) => b.bowlerName === currentBowlerUi.name
  );
  const bowlerLegalBalls = bowlerBallsSoFar.filter((b) => !b.isWide && !b.isNoBall).length;
  const bowlerRunsConceded = bowlerBallsSoFar.reduce((acc, b) => acc + b.runs, 0);
  const bowlerWktsTaken = bowlerBallsSoFar.filter((b) => Boolean(b.dismissal)).length;
  const isPracticeMode = config.mode === 'nets';
  const practicePerfectCount = isPracticeMode
    ? activeRoleBalls.filter((b) => b.timing === 'PERFECT').length
    : 0;
  const practiceWicketsCount = isPracticeMode
    ? activeRoleBalls.filter((b) => Boolean(b.dismissal)).length
    : 0;

  const pipBottomOffsetClass =
    role === 'bowling'
      ? phaseUi === 'bowling_target'
        ? 'bottom-[190px] sm:bottom-28'
        : 'bottom-[138px] sm:bottom-28'
      : controlMode === 'swipe'
        ? 'bottom-[138px] sm:bottom-28'
        : 'bottom-[104px] sm:bottom-4';

  return (
    <div className="relative w-full h-[var(--app-height,100dvh)] overflow-hidden bg-[#060E1F] select-none">
      {/* Shared Interactive Stage: Unified Three.js 3D Stadium (Batting & Bowling POV) + 2D Fallback Canvas */}
      <div
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={() => {
          swipeRef.current = null;
          aimDragPointerRef.current = null;
        }}
        className={`relative w-full h-full touch-none ${
          role === 'bowling' && phaseUi === 'bowling_target' ? 'cursor-crosshair' : 'cursor-default'
        }`}
      >
        {threeAvailable && (
          <div ref={threeMountRef} className="absolute inset-0 w-full h-full touch-none" />
        )}
        <canvas
          ref={canvasRef}
          className={`w-full h-full block touch-none ${threeAvailable ? 'hidden' : ''}`}
        />
      </div>

      {/* TOP HUD: DEDICATED ACADEMY BAR FOR PRACTICE NETS, COMPACT BROADCAST SCOREBOARD FOR MATCHES */}
      {isPracticeMode ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 pt-safe pl-safe pr-safe pb-1 sm:p-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 w-full">
            {/* Academy Practice Label & Session Counters */}
            <div className="pointer-events-auto flex items-center gap-2.5 sm:gap-3.5 rounded-2xl bg-[#060E1F]/92 border border-[#F5C542]/40 px-3 py-1.5 shadow-[0_8px_22px_rgba(0,0,0,0.45)] min-w-0">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span className="text-[10px] sm:text-[11px] font-mono-num font-bold uppercase tracking-[0.14em] text-[#F5C542]">
                    Net Practice
                  </span>
                  <span className="text-[9.5px] font-mono-num uppercase text-slate-300">
                    · {role === 'batting' ? 'Batting' : 'Bowling'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 mt-0.5 text-[10.5px] sm:text-xs font-mono-num text-white whitespace-nowrap">
                  <span>
                    <strong className="text-[#FDE047]">{activeRoleBalls.length}</strong>
                    <span className="text-slate-400"> b</span>
                  </span>
                  {role === 'batting' ? (
                    <>
                      <span>
                        <strong className="text-emerald-300">{practicePerfectCount}</strong>
                        <span className="text-slate-400"> sweet</span>
                      </span>
                      <span>
                        <strong className="text-sky-300">
                          {activeRoleBalls.length > 0
                            ? Math.round((practicePerfectCount / activeRoleBalls.length) * 100)
                            : 0}%
                        </strong>
                        <span className="text-slate-400"> accuracy</span>
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        <strong className="text-red-300">{practiceWicketsCount}</strong>
                        <span className="text-slate-400"> w</span>
                      </span>
                      {currentDelivery && (
                        <span>
                          <strong className="text-sky-300">{currentDelivery.speedKph}</strong>
                          <span className="text-slate-400"> kph</span>
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Exit Practice Button + Minimal Audio Toggle */}
            <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                {...fastTap(() => onUpdateSettings({ soundEnabled: !settings.soundEnabled }), { immediate: true })}
                aria-label="Toggle sound"
                className="p-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-[#060E1F]/92 border border-white/14 text-slate-200 cursor-pointer"
              >
                {settings.soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                {...fastTap(() => {
                  soundEngine.stopAmbientCrowd();
                  onExit();
                }, { immediate: true })}
                className="px-3 py-2 min-h-[38px] rounded-xl bg-[#060E1F]/94 border border-[#F5C542]/45 text-[11px] font-bold text-[#F5C542] hover:bg-[#0E1D3A] cursor-pointer whitespace-nowrap"
              >
                Exit Practice
              </button>
            </div>
          </div>

          {/* Second minimal row: Feed selector (batting only) + Cam/Swipe + RHB/LHB */}
          <div className="flex items-center justify-between gap-2 w-full">
            {role === 'batting' ? (
              <div className="pointer-events-auto flex items-center rounded-xl bg-[#060E1F]/92 border border-white/14 p-0.5 text-[10px]">
                {(['mixed', 'fast', 'spin'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    {...fastTap(() => setNetsFilter(f), { immediate: true })}
                    className={`px-2.5 py-1 min-h-[30px] rounded-lg capitalize font-semibold cursor-pointer ${
                      netsFilter === f
                        ? 'bg-[#F5C542] text-[#060E1F] font-bold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            ) : (
              <span className="pointer-events-none px-2.5 py-1 rounded-lg bg-[#060E1F]/88 border border-white/12 text-[10px] font-mono-num text-sky-300 font-bold">
                {(BOWL_DELIVERIES.find((d) => d.kind === selectedBowlKind)?.style ?? 'fast').toUpperCase()} · {bowlAimTag}
              </span>
            )}

            <div className="pointer-events-auto flex items-center gap-1.5">
              {role === 'batting' && (
                <button
                  type="button"
                  {...fastTap(() =>
                    onUpdateSettings({ handedness: settings.handedness === 'RHB' ? 'LHB' : 'RHB' }),
                    { immediate: true }
                  )}
                  title="Switch batting handedness"
                  className="px-2 py-1 min-h-[32px] rounded-xl bg-[#060E1F]/92 border border-white/14 text-[10px] font-mono-num font-bold text-[#F5C542] cursor-pointer"
                >
                  {settings.handedness}
                </button>
              )}
              <div className="flex items-center rounded-xl bg-[#060E1F]/92 border border-white/14 p-0.5 text-[10px]">
                {([
                  { id: 'camera' as ControlMode, label: 'Cam' },
                  { id: 'swipe' as ControlMode, label: 'Swipe' },
                ]).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    {...fastTap(() => switchControlMode(m.id), { immediate: true })}
                    className={`px-2.5 py-1 min-h-[30px] rounded-lg font-bold cursor-pointer whitespace-nowrap ${
                      controlMode === m.id
                        ? 'bg-[#F5C542] text-[#060E1F]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 pt-safe pl-safe pr-safe pb-1 sm:p-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-2">
        {/* ROW 1 ON MOBILE / LEFT SCOREBOARD ON DESKTOP */}
        <div className="pointer-events-none flex flex-col items-start gap-1.5 w-full sm:w-auto sm:min-w-0 sm:flex-1">
          <div className="flex items-center justify-between gap-1.5 w-full sm:w-auto max-w-full">
            {/* Primary Team Scoreboard (Spacious, clean, broadcast pill - NO over summary crammed here) */}
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl bg-[#060E1F]/94 border border-[#F5C542]/38 px-3.5 py-1.5 shadow-[0_8px_22px_rgba(0,0,0,0.58)] relative overflow-hidden">
              {/* Gold top broadcast hairline */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#F5C542] via-[#FDE047]/65 to-transparent"
              />
              <div className="flex items-center gap-2 min-w-0">
                <TeamCrest teamId={activeTeamObj.id} size="xs" />
                <div className="min-w-0">
                  <div className="flex items-baseline gap-1.5 sm:gap-2 whitespace-nowrap">
                    <span className="text-[11px] sm:text-xs font-extrabold text-[#F5C542] tracking-wider">
                      {activeTeamObj.short}
                    </span>
                    <span className="font-display text-xl sm:text-3xl leading-none text-white tabular-nums">
                      {activeTeamScore}/{activeTeamWkts}
                    </span>
                    <span className="font-mono-num text-[10.5px] sm:text-xs text-slate-300">
                      ({formatOvers(activeTeamBalls)}/{config.overs} ov)
                    </span>
                    <span className="hidden xs:inline font-mono-num text-[10px] text-slate-400 pl-1 border-l border-white/10">
                      CRR {currentRunRate}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Mobile-only compact icon cluster right beside the scoreboard */}
            <div className="pointer-events-auto flex sm:hidden items-center gap-1 shrink-0">
              {role === 'batting' && (
                <button
                  type="button"
                  {...fastTap(() =>
                    onUpdateSettings({ handedness: settings.handedness === 'RHB' ? 'LHB' : 'RHB' }),
                    { immediate: true }
                  )}
                  title="Switch batting handedness"
                  className="px-2 py-2 min-h-[36px] rounded-xl bg-[#060E1F]/94 border border-white/14 text-[9.5px] font-mono-num font-bold text-[#F5C542] cursor-pointer"
                >
                  {settings.handedness}
                </button>
              )}
              <button
                type="button"
                {...fastTap(() => setShowFieldRadar((v) => !v), { immediate: true })}
                aria-label="Toggle field radar"
                className={`p-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl border cursor-pointer ${
                  showFieldRadar
                    ? 'bg-[#F5C542]/20 border-[#F5C542]/75 text-[#F5C542]'
                    : 'bg-[#060E1F]/94 border-white/14 text-slate-200'
                }`}
              >
                <Radar className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                {...fastTap(() => onUpdateSettings({ soundEnabled: !settings.soundEnabled }), { immediate: true })}
                aria-label="Toggle sound"
                className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl bg-[#060E1F]/94 border border-white/14 text-slate-200 cursor-pointer"
              >
                {settings.soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                {...fastTap(() => setPaused((p) => !p), { immediate: true })}
                aria-label="Pause match"
                className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl bg-[#060E1F]/94 border border-[#F5C542]/35 text-[#F5C542] cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* DEDICATED LIVE BATTERS BROADCAST CARD */}
          <div className="pointer-events-auto flex items-center justify-between gap-2.5 px-3 py-1.5 rounded-xl bg-[#060E1F]/94 border border-[#F5C542]/30 shadow-[0_6px_20px_rgba(0,0,0,0.5)] text-[11px] font-mono-num w-full max-w-[340px] sm:max-w-md">
            {/* Striker */}
            <div className="flex items-center gap-1.5 min-w-0 flex-1 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-[#F5C542] shrink-0 animate-pulse" />
              <span className="font-bold text-white truncate max-w-[125px]">
                {strikerUi.name}*
              </span>
              <span className="font-extrabold text-[#FDE047]">
                {strikerUi.runs}
              </span>
              <span className="text-slate-400 text-[10px]">
                ({strikerUi.balls})
              </span>
              {strikerUi.fours > 0 && (
                <span className="text-[9.5px] text-emerald-400 font-semibold shrink-0">
                  {strikerUi.fours}x4
                </span>
              )}
              {strikerUi.sixes > 0 && (
                <span className="text-[9.5px] text-[#F5C542] font-semibold shrink-0">
                  {strikerUi.sixes}x6
                </span>
              )}
            </div>

            <span className="text-white/20 shrink-0">|</span>

            {/* Non-Striker */}
            <div className="flex items-center gap-1.5 min-w-0 flex-1 justify-end truncate text-slate-300">
              <span className="font-medium text-slate-200 truncate max-w-[115px]">
                {nonStrikerUi.name}
              </span>
              <span className="font-bold text-white">
                {nonStrikerUi.runs}
              </span>
              <span className="text-slate-400 text-[10px]">
                ({nonStrikerUi.balls})
              </span>
            </div>
          </div>

          {/* ROW 3: Bowler Figures + DEDICATED OVER SUMMARY (left) & Cam/Swipe (right) */}
          <div className="flex items-center justify-between gap-1.5 w-full sm:w-auto">
            {!outOfPositionBanner.active && !inningsBreak ? (
              <div className="pointer-events-none flex items-center gap-1.5 text-[9.5px] sm:text-[10px] font-mono-num min-w-0 flex-wrap sm:flex-nowrap">
                {isPowerplayOver(activeTeamBalls, config.overs, config.mode) && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#0E1D3A]/92 border border-[#F5C542]/55 text-[#FDE047] font-bold tracking-wider whitespace-nowrap">
                    PP
                  </span>
                )}
                {freeHitUi && role === 'batting' && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#F5C542] text-[#060E1F] font-black tracking-wider whitespace-nowrap">
                    FREE HIT
                  </span>
                )}
                {role === 'batting' && (
                  <span className="px-2 py-0.5 rounded-lg bg-[#060E1F]/90 border border-white/12 text-slate-200 truncate max-w-[170px] sm:max-w-[220px]">
                    {currentBowlerUi.name.split(' ').slice(-1)[0]}{' '}
                    <span className={currentBowlerUi.style === 'spin' ? 'text-sky-300 font-semibold' : 'text-[#F5C542] font-semibold'}>
                      {bowlerWktsTaken}-{bowlerRunsConceded}
                    </span>
                    <span className="text-slate-400"> ({formatOvers(bowlerLegalBalls)})</span>
                  </span>
                )}
                {role === 'bowling' && (
                  <span className="sm:hidden inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[#060E1F]/90 border border-white/12">
                    <span className="font-bold text-[#F5C542]">
                      {(BOWL_DELIVERIES.find((d) => d.kind === selectedBowlKind)?.style ?? 'fast').toUpperCase()}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-200 truncate max-w-[92px]">
                      {strikerUi.name.split(' ').slice(-1)[0]}* {strikerUi.runs}({strikerUi.balls})
                    </span>
                  </span>
                )}

                {/* DEDICATED OVER SUMMARY PILL (Completely separated from scoreboard pill) */}
                <div className="pointer-events-auto flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[#060E1F]/92 border border-white/14 text-[9.5px] sm:text-[10px] font-mono-num shadow-sm">
                  <span className="text-[9px] text-[#F5C542] font-bold uppercase whitespace-nowrap mr-0.5">
                    Ov {currentOverNum + 1}:
                  </span>
                  {overBalls.length === 0 ? (
                    <span className="text-[9px] text-slate-500 font-mono-num px-0.5">•</span>
                  ) : (
                    overBalls.slice(-6).map((b, i) => (
                      <span
                        key={i}
                        title={
                          b.isWide
                            ? 'Wide Ball'
                            : b.isNoBall
                              ? 'No Ball'
                              : b.dismissal
                                ? `OUT (${b.dismissal})`
                                : `${b.runs} run${b.runs === 1 ? '' : 's'}`
                        }
                        className={`h-[17px] sm:h-[19px] rounded-full text-[8.5px] sm:text-[9.5px] font-bold font-mono-num flex items-center justify-center shrink-0 ${
                          b.isWide || b.isNoBall ? 'min-w-[20px] sm:min-w-[22px] px-0.5' : 'w-[17px] sm:w-[19px]'
                        } ${
                          b.isWide
                            ? 'bg-sky-400 text-[#060E1F]'
                            : b.isNoBall
                              ? 'bg-amber-300 text-[#060E1F]'
                              : b.dismissal
                                ? 'bg-red-600 text-white'
                                : b.isSix
                                  ? 'bg-[#F5C542] text-[#060E1F]'
                                  : b.isFour
                                    ? 'bg-emerald-400 text-[#060E1F]'
                                    : 'bg-white/14 text-slate-100'
                        }`}
                      >
                        {b.isWide ? 'WD' : b.isNoBall ? 'NB' : b.dismissal ? 'W' : b.runs}
                      </span>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div />
            )}

            {/* Mobile-only Control Mode Switcher right-aligned on row 2 (Cam / Swipe) */}
            <div className="pointer-events-auto flex sm:hidden items-center rounded-xl bg-[#060E1F]/94 border border-white/14 p-0.5 text-[10px] shrink-0">
              {([
                { id: 'camera' as ControlMode, label: 'Cam' },
                { id: 'swipe' as ControlMode, label: 'Swipe' },
              ]).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  {...fastTap(() => switchControlMode(m.id), { immediate: true })}
                  className={`px-2.5 py-1 min-h-[30px] rounded-lg font-bold cursor-pointer whitespace-nowrap ${
                    controlMode === m.id
                      ? 'bg-[#F5C542] text-[#060E1F]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Desktop-only Right Controls + Live Control Mode Switcher */}
        <div className="pointer-events-auto hidden sm:flex items-center gap-2 shrink-0">
          {/* Seamless Control Mode Switcher (Cam / Swipe) */}
          <div className="flex items-center rounded-xl bg-[#060E1F]/94 border border-white/14 p-0.5 text-[11px]">
            {([
              { id: 'camera' as ControlMode, label: 'Cam' },
              { id: 'swipe' as ControlMode, label: 'Swipe' },
            ]).map((m) => (
              <button
                key={m.id}
                type="button"
                {...fastTap(() => switchControlMode(m.id), { immediate: true })}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer whitespace-nowrap ${
                  controlMode === m.id
                    ? 'bg-[#F5C542] text-[#060E1F]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {cameraActive && (
            <button
              type="button"
              {...fastTap(handleRecalibrate, { immediate: true })}
              title="Recalibrate camera stance"
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-[#0E1D3A]/94 border border-[#F5C542]/60 text-[#F5C542] text-xs font-semibold cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
          )}

          {role === 'batting' && (
            <button
              type="button"
              {...fastTap(() =>
                onUpdateSettings({ handedness: settings.handedness === 'RHB' ? 'LHB' : 'RHB' }),
                { immediate: true }
              )}
              title="Switch batting handedness"
              className="px-2.5 py-2 rounded-xl bg-[#060E1F]/94 border border-white/14 text-xs font-mono-num font-bold text-[#F5C542] hover:border-[#F5C542]/50 cursor-pointer"
            >
              {settings.handedness}
            </button>
          )}

          <button
            type="button"
            {...fastTap(() => setShowFieldRadar((v) => !v), { immediate: true })}
            aria-label="Toggle field radar"
            title="Toggle Field Radar"
            className={`p-2 rounded-xl border cursor-pointer ${
              showFieldRadar
                ? 'bg-[#F5C542]/20 border-[#F5C542]/75 text-[#F5C542]'
                : 'bg-[#060E1F]/94 border-white/14 text-slate-200 hover:text-white hover:border-white/30'
            }`}
          >
            <Radar className="w-4 h-4" />
          </button>

          <button
            type="button"
            {...fastTap(() => onUpdateSettings({ soundEnabled: !settings.soundEnabled }), { immediate: true })}
            aria-label="Toggle sound"
            className="p-2 rounded-xl bg-[#060E1F]/94 border border-white/14 text-slate-200 hover:text-white hover:border-white/30 cursor-pointer"
          >
            {settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            type="button"
            {...fastTap(() => setPaused((p) => !p), { immediate: true })}
            aria-label="Pause match"
            className="p-2 rounded-xl bg-[#060E1F]/94 border border-[#F5C542]/40 text-[#F5C542] hover:bg-[#0E1D3A] cursor-pointer"
          >
            <Pause className="w-4 h-4" />
          </button>
        </div>
      </div>
      )}

      {/* LIVE OUT-OF-POSITION AUTO-PAUSE COMMAND BANNER */}
      {outOfPositionBanner.active && !showCalibration && !paused && !inningsBreak && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-30 w-[92%] max-w-xl pointer-events-auto">
          <div className="rounded-xl border border-amber-400/70 bg-[#090F1B]/96 px-4 py-3 shadow-2xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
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
              Switch to Swipe
            </button>
          </div>
        </div>
      )}

      {/* DESKTOP BOWLING STYLE & BALLS LEFT CHIP */}
      {role === 'bowling' &&
        !outOfPositionBanner.active &&
        !inningsBreak &&
        !(currentDelivery && (phaseUi === 'runup' || phaseUi === 'flight')) && (
          <div className="pointer-events-none hidden sm:flex absolute top-5 left-1/2 -translate-x-1/2 z-20 items-center gap-2 rounded-xl bg-[#060E1F]/94 border border-[#F5C542]/35 px-3.5 py-1.5 text-[11px] font-mono-num shadow-lg">
            <span className="font-bold text-[#F5C542]">
              {(BOWL_DELIVERIES.find((d) => d.kind === selectedBowlKind)?.style ?? 'fast').toUpperCase()}
            </span>
            {ballsRemaining !== null && (
              <>
                <span className="text-slate-500">·</span>
                <span className="font-semibold text-white">{ballsRemaining} BALLS LEFT</span>
              </>
            )}
          </div>
        )}

      {/* LIVE DELIVERY SPEED GUN (Runup & Flight only — hidden on Result to avoid duplication) */}
      {!outOfPositionBanner.active &&
        !overSummary &&
        !incomingBatterCard &&
        currentDelivery &&
        (phaseUi === 'runup' || phaseUi === 'flight') && (
          <div className="pointer-events-none absolute top-[102px] sm:top-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 rounded-full bg-[#060E1F]/90 border border-[#F5C542]/30 px-3 py-1 text-[10px] sm:text-xs whitespace-nowrap shadow-md">
            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: currentDelivery.color }} />
            <span className="font-semibold text-white">{currentDelivery.label}</span>
            <span className="text-slate-500">·</span>
            <span className="font-mono-num text-[#FDE047] font-bold">{currentDelivery.speedKph} kph</span>
          </div>
        )}

      {/* BOWLING RELEASE & FLIGHT CUES */}
      {role === 'bowling' && phaseUi === 'bowling_release' && bowlReleaseSweetSpot && !paused && !showCalibration && (
        <div className="pointer-events-none absolute inset-x-0 top-[24%] z-20 flex justify-center">
          <div className="px-4 py-1.5 rounded-xl bg-[#F5C542] text-[#060E1F] font-display text-2xl sm:text-3xl tracking-wider shadow-[0_0_24px_rgba(245,197,66,0.6)]">
            RELEASE NOW!
          </div>
        </div>
      )}
      {role === 'bowling' && (phaseUi === 'flight' || phaseUi === 'bowling_release') && bowlCueText && (
        <div className="pointer-events-none absolute inset-x-0 top-[22%] z-20 flex justify-center">
          <div className="px-4 py-1 rounded-xl bg-[#0E1D3A]/95 border border-[#F5C542]/60 text-[#F5C542] font-display text-2xl sm:text-3xl tracking-wider shadow-[0_8px_22px_rgba(0,0,0,0.55)]">
            {bowlCueText}
          </div>
        </div>
      )}

      {/* BETWEEN-BALL BREATHER COUNTDOWN */}
      {role === 'batting' &&
        phaseUi === 'ready' &&
        readyCountdownUi > 0 &&
        !paused &&
        !showCalibration &&
        !inningsBreak &&
        !overSummary &&
        !incomingBatterCard &&
        !outOfPositionBanner.active && (
          <div className="absolute inset-x-0 top-[22%] z-20 flex justify-center pointer-events-none">
            <button
              type="button"
              onClick={() => {
                simRef.current.phaseTimer = simRef.current.phaseDuration;
                setReadyCountdownUi(0);
              }}
              className="pointer-events-auto inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#060E1F]/92 border border-[#F5C542]/50 text-xs font-mono-num text-white shadow-xl cursor-pointer hover:bg-[#0E1D3A]"
            >
              <span className="text-[#F5C542] font-bold">GET READY</span>
              <span className="text-slate-500">·</span>
              <span>Next ball in {readyCountdownUi}s</span>
              <span className="text-[10px] text-slate-400">(Tap to skip)</span>
            </button>
          </div>
        )}

      {/* CORNER WAGON WHEEL / LIVE FIELD RADAR (Hidden in Practice Nets) */}
      {!isPracticeMode && !(role === 'bowling' && phaseUi === 'result' && showBowlTelemetry) && (
          <div
            className={`pointer-events-none ${
              showFieldRadar ? 'flex' : 'hidden lg:flex'
            } flex-col items-center absolute right-2 sm:right-4 top-24 sm:top-20 z-20 rounded-2xl bg-[#060E1F]/92 border border-[#F5C542]/28 p-2 sm:p-2.5 shadow-xl`}
          >
            <WagonWheel
              balls={activeRoleBalls}
              fieldPreset={fieldPreset}
              handedness={role === 'batting' ? settings.handedness : strikerUi.handedness}
              size={showFieldRadar ? 124 : 136}
              highlightLast={phaseUi === 'result'}
            />
            <div className="mt-1 text-[10px] font-mono-num text-slate-300">
              {lastOutcome && lastOutcome.distanceM > 0
                ? `${lastOutcome.distanceM}m · ${lastOutcome.exitSpeedKph} kph`
                : `${FIELD_PRESETS[fieldPreset].label} Field`}
            </div>
          </div>
      )}

      {/* DEVELOPER-ONLY FIELD & CAMERA DEBUG OVERLAY (DEFAULT OFF) */}
      {showDebugOverlay && !inningsBreak && (() => {
        const activeHand = role === 'batting' ? settings.handedness : strikerUi.handedness;
        const sharedField = buildSharedFieldState({
          fieldPreset,
          handedness: activeHand,
          role,
          phase: phaseUi,
        });
        const vpW = canvasRef.current?.clientWidth || window.innerWidth || 390;
        const vpH = canvasRef.current?.clientHeight || window.innerHeight || 844;
        const projected2D = projectAllFieldersForView(
          sharedField,
          getPitchGeom(vpW, vpH),
          projectPitch
        );
        const projMap = new Map(projected2D.map((p) => [p.id, p]));
        const snap = sceneDebugSnap;
        const fieldersList = snap?.fielders ?? sharedField.fielders.map((f) => ({
          id: f.id,
          name: f.name,
          side: f.side,
          worldX: f.worldX,
          worldZ: f.worldZ,
          visible: true,
          inFrustum: true,
          distFromCameraM: Math.round(Math.hypot(f.worldX, FIELD_DIMENSIONS.strikerCreaseZ - f.worldZ) * 10) / 10,
        }));

        return (
          <div
            data-testid="field-debug-overlay"
            className="pointer-events-none absolute left-2 sm:left-4 top-[calc(max(0.5rem,env(safe-area-inset-top,0px))+4.25rem)] z-30 w-[min(92vw,316px)] max-h-[46vh] overflow-y-auto rounded-xl bg-[#050A14]/94 border border-cyan-400/50 px-2.5 py-2 text-[10px] font-mono-num text-cyan-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-1 mb-1">
              <span className="font-bold text-cyan-300">DBG · {role.toUpperCase()}</span>
              <span>
                {fieldPreset} · {activeHand} · {snap?.phase ?? phaseUi}
              </span>
            </div>
            {/* Real-Runtime Camera & MediaPipe Tracking Diagnostics (14 live metrics) */}
            <div className="mb-1.5 rounded-lg bg-black/50 border border-white/10 p-1.5 text-[9px] leading-snug space-y-0.5">
              <div className="font-bold text-cyan-300 flex justify-between">
                <span>CAM TRACKING RUNTIME</span>
                <span>{diagSnapshot ? `SES#${diagSnapshot.sessionId}` : cameraActive ? 'INIT' : 'OFF'}</span>
              </div>
              <div className="grid grid-cols-2 gap-x-2 text-slate-200">
                <span>perm: {diagSnapshot?.permissionStatus ?? cameraPermRef.current}</span>
                <span>stream: {diagSnapshot?.streamStatus ?? (camStreamRef.current ? 'live' : 'none')}</span>
                <span>ready: {diagSnapshot?.videoReadyState ?? (pipVideoRef.current?.readyState ?? 0)}</span>
                <span>
                  res: {diagSnapshot ? `${diagSnapshot.videoWidth}x${diagSnapshot.videoHeight}` : '0x0'}
                </span>
                <span>lm: {diagSnapshot?.landmarkerStatus ?? getPoseRuntimeStatus().initStatus}</span>
                <span>dev: {diagSnapshot?.delegate ?? getPoseRuntimeStatus().delegate}</span>
                <span className={diagSnapshot?.poseDetected ? 'text-[#78FF06]' : 'text-amber-300'}>
                  pose: {diagSnapshot?.poseDetected ? 'DETECTED' : 'NOT DETECTED'}
                </span>
                <span
                  className={
                    (diagSnapshot?.health ?? camHealth) === 'GOOD'
                      ? 'text-[#78FF06]'
                      : (diagSnapshot?.health ?? camHealth) === 'LOW'
                        ? 'text-amber-300'
                        : 'text-rose-400'
                  }
                >
                  status: {diagSnapshot?.health ?? camHealth}
                </span>
                <span>vis: {diagSnapshot?.internalScore ?? 0}%{diagSnapshot?.sideOnDetected ? ' (side)' : ''}</span>
                <span>inf: {diagSnapshot?.inferenceMs ?? 0}ms</span>
                <span>fps: {diagSnapshot?.fps ?? 0}</span>
                <span>ts: {diagSnapshot?.lastTimestampMs ?? 0}ms</span>
              </div>
              {(diagSnapshot?.lastError || cameraLastErrRef.current) && (
                <div className="text-rose-300 truncate">
                  err: {diagSnapshot?.lastError ?? cameraLastErrRef.current}
                </div>
              )}
            </div>
            {/* Temporary Shot Execution Pipeline Debug Telemetry */}
            <div
              data-testid="shot-pipeline-debug"
              className="mb-1.5 rounded-lg bg-black/55 border border-lime-400/35 p-1.5 text-[9px] leading-snug space-y-0.5"
            >
              <div className="font-bold text-[#78FF06] flex justify-between">
                <span>SHOT EXECUTION PIPELINE</span>
                <span>
                  #{shotDebugSnap.deliveryId}
                  {shotDebugSnap.source ? ` · ${shotDebugSnap.source.toUpperCase()}` : ''}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-y-0.5 text-slate-100">
                <div>
                  Swing detected:{' '}
                  <span
                    className={
                      shotDebugSnap.swingDetected ? 'font-bold text-[#78FF06]' : 'text-amber-300'
                    }
                  >
                    {shotDebugSnap.swingDetected ? 'YES' : 'NO'}
                  </span>
                </div>
                <div>
                  Swing timestamp:{' '}
                  <span>
                    {shotDebugSnap.swingTimestampMs !== null
                      ? `${shotDebugSnap.swingTimestampMs}ms`
                      : '—'}
                  </span>
                </div>
                <div>
                  Ball predicted contact:{' '}
                  <span>
                    {shotDebugSnap.predictedContactTimeMs !== null
                      ? `${shotDebugSnap.predictedContactTimeMs}ms`
                      : '—'}
                  </span>
                </div>
                <div>
                  Timing classification:{' '}
                  <span
                    className={
                      shotDebugSnap.timingClassification === 'PERFECT'
                        ? 'font-bold text-[#78FF06]'
                        : shotDebugSnap.timingClassification === 'EARLY'
                          ? 'font-bold text-cyan-300'
                          : shotDebugSnap.timingClassification === 'LATE'
                            ? 'font-bold text-amber-300'
                            : 'text-rose-300'
                    }
                  >
                    {shotDebugSnap.timingClassification ?? '—'}
                    {shotDebugSnap.timingOffsetMs !== null
                      ? ` (${shotDebugSnap.timingOffsetMs >= 0 ? '+' : ''}${shotDebugSnap.timingOffsetMs}ms)`
                      : ''}
                  </span>
                </div>
                <div>
                  Shot execution:{' '}
                  <span
                    className={
                      shotDebugSnap.shotExecuted ? 'font-bold text-[#78FF06]' : 'text-amber-300'
                    }
                  >
                    {shotDebugSnap.shotExecuted ? 'YES' : 'NO'}
                    {shotDebugSnap.shotLabel ? ` · ${shotDebugSnap.shotLabel}` : ''}
                  </span>
                </div>
                <div>
                  Contact result:{' '}
                  <span
                    className={
                      shotDebugSnap.contactResult === 'HIT'
                        ? 'font-bold text-[#78FF06]'
                        : shotDebugSnap.contactResult === 'EDGE'
                          ? 'font-bold text-amber-300'
                          : 'font-bold text-rose-300'
                    }
                  >
                    {shotDebugSnap.contactResult ?? '—'}
                  </span>
                </div>
                <div>
                  Dir:{' '}
                  <span>
                    dx={shotDebugSnap.swingDx !== null && shotDebugSnap.swingDx !== undefined ? shotDebugSnap.swingDx : '—'}
                    {' · '}ang={shotDebugSnap.shotAngleDeg !== null && shotDebugSnap.shotAngleDeg !== undefined ? `${shotDebugSnap.shotAngleDeg}°` : '—'}
                    {' · '}flip={settings.cameraInvertX ? 'ON' : 'OFF'}
                  </span>
                </div>
              </div>
            </div>
            {snap && (
              <div className="text-[9px] text-slate-300 space-y-0.5 mb-1.5">
                <div>
                  cam({snap.cameraPos.x},{snap.cameraPos.y},{snap.cameraPos.z}) → look({snap.lookTarget.x},{snap.lookTarget.y},{snap.lookTarget.z})
                </div>
                <div>
                  fov:{snap.fovDeg}° asp:{snap.aspect} stumpsZ:{snap.strikerStumpsZ}/{snap.bowlerStumpsZ} cr:{snap.strikerCreaseZ}
                </div>
                <div>
                  ball:{snap.ballPos ? `(${snap.ballPos.x},${snap.ballPos.y},${snap.ballPos.z})` : 'idle'}
                </div>
              </div>
            )}
            <div className="grid grid-cols-[24px_1fr_54px_46px_26px] gap-x-1 text-[9px] text-slate-400 border-b border-white/10 pb-0.5 mb-0.5">
              <span>ID</span>
              <span>Pos</span>
              <span>World</span>
              <span>2D</span>
              <span>Vis</span>
            </div>
            <div className="space-y-0.5 text-[9px]">
              {fieldersList.map((f) => {
                const p2 = projMap.get(f.id);
                return (
                  <div
                    key={f.id}
                    className={`grid grid-cols-[24px_1fr_54px_46px_26px] gap-x-1 items-center ${
                      !f.visible ? 'text-rose-400' : f.inFrustum ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    <span className="font-bold">{f.id}</span>
                    <span className="truncate">{f.name}</span>
                    <span>
                      {Math.round(f.worldX)},{Math.round(f.worldZ)}
                    </span>
                    <span>{p2 ? `${p2.px},${p2.py}` : '-'}</span>
                    <span>{f.visible ? (f.inFrustum ? 'IN' : 'OUT') : 'HID'}</span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* BOWLING OUTCOME PACE BAR + CIRCULAR RADAR CARD */}
      {role === 'bowling' &&
        phaseUi === 'result' &&
        lastOutcome &&
        currentDelivery &&
        showBowlTelemetry &&
        !inningsBreak && (
          <div className="pointer-events-none absolute inset-x-0 bottom-[92px] sm:bottom-[104px] z-20 flex justify-center px-3">
            <div className="w-[min(92vw,312px)] rounded-2xl bg-[#060E1F]/94 border border-[#F5C542]/38 px-3 py-2.5 shadow-2xl flex flex-col items-center gap-1.5">
              {/* Segmented Pace Speed Bar + KPH */}
              <div className="w-full">
                <div className="flex items-center justify-between text-[11px] font-mono-num mb-1">
                  <span className="font-semibold text-slate-200 truncate">{currentDelivery.label}</span>
                  <span className="font-black text-[#F5C542] text-xs">{currentDelivery.speedKph} KPH</span>
                </div>
                <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden p-[1px]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#B47D0E] via-[#F5C542] to-[#FEF08A] transition-all duration-300"
                    style={{
                      width: `${Math.round(
                        Math.max(22, Math.min(100, ((currentDelivery.speedKph - 65) / 92) * 100))
                      )}%`,
                    }}
                  />
                </div>
              </div>

              {/* Circular Field Radar + Shot Summary */}
              <div className="flex items-center justify-center gap-3 w-full">
                <WagonWheel
                  balls={activeRoleBalls}
                  fieldPreset={fieldPreset}
                  handedness={strikerUi.handedness}
                  size={96}
                  highlightLast
                />
                <div className="flex flex-col items-start min-w-0 text-left gap-1">
                  <span className="text-[10px] font-mono-num uppercase tracking-wider text-slate-400">
                    {lastOutcome.timing}
                  </span>
                  <span
                    className={`font-display text-2xl leading-none ${
                      lastOutcome.dismissal
                        ? 'text-red-400'
                        : lastOutcome.isSix
                          ? 'text-[#F5C542]'
                          : lastOutcome.isFour
                            ? 'text-emerald-400'
                            : 'text-white'
                    }`}
                  >
                    {lastOutcome.dismissal
                      ? lastOutcome.dismissal
                      : lastOutcome.isWide
                        ? 'WIDE'
                        : lastOutcome.isNoBall
                          ? 'NO BALL'
                          : lastOutcome.isSix
                            ? '6!'
                            : lastOutcome.isFour
                              ? '4!'
                              : lastOutcome.runs === 0
                                ? 'DOT BALL'
                                : `${lastOutcome.runs} RUN${lastOutcome.runs > 1 ? 'S' : ''}`}
                  </span>
                  {lastOutcome.distanceM > 0 && (
                    <span className="text-[11px] font-mono-num text-slate-300">
                      {lastOutcome.distanceM}m · {lastOutcome.exitSpeedKph} kph
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

      {/* COMPACT LIVE WEBCAM PiP — video element stays mounted while hidden so pose tracking never stops */}
      {cameraActive && (
        <div
          className={`pointer-events-none absolute left-2.5 sm:left-4 ${pipBottomOffsetClass} z-20 flex flex-col gap-1 max-w-[min(46vw,210px)] sm:max-w-[230px]`}
        >
          <div
            className={
              showPip
                ? `relative w-28 sm:w-44 aspect-[4/3] rounded-xl overflow-hidden border bg-black shadow-xl ${
                    camHealth === 'LOST'
                      ? 'border-rose-500/80'
                      : camHealth === 'LOW'
                        ? 'border-amber-400/80'
                        : role === 'bowling' && camBowlPace > 0.35
                          ? 'border-[#FFC20F]/75'
                          : 'border-[#78FF06]/60'
                  }`
                : 'absolute w-px h-px opacity-0 pointer-events-none overflow-hidden'
            }
            aria-hidden={!showPip}
          >
            <video
              ref={pipVideoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover -scale-x-100 opacity-82"
            />
            <canvas
              ref={pipCanvasRef}
              className="absolute inset-0 w-full h-full object-cover pointer-events-none"
            />
            {showPip && (
              <>
                <div className="absolute inset-x-0 top-0 px-1.5 py-1 bg-black/75 flex items-center justify-between gap-1 text-[8px] sm:text-[9px] font-mono-num leading-none">
                  <span className="text-slate-300 truncate">{camHint}</span>
                  <span
                    className={`px-1 py-0.5 rounded font-bold shrink-0 ${
                      camHealth === 'GOOD'
                        ? 'bg-[#78FF06]/20 text-[#78FF06]'
                        : camHealth === 'LOW'
                          ? 'bg-amber-400/20 text-amber-300'
                          : 'bg-rose-500/25 text-rose-300'
                    }`}
                  >
                    {camHealth}
                  </span>
                </div>
                {role === 'bowling' && (
                  <div className="absolute inset-x-0 top-5 p-1 bg-gradient-to-b from-black/80 to-transparent">
                    <div className="flex items-center justify-between text-[8px] sm:text-[9px] font-mono-num text-slate-200 mb-0.5">
                      <span>PACE</span>
                      <span className="text-[#FFC20F] font-bold">{camBowlKph} KPH</span>
                    </div>
                    <div className="h-1 rounded-full bg-white/15 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#78FF06] to-[#FFC20F] transition-all duration-75"
                        style={{ width: `${Math.round(Math.min(1, camBowlPace) * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
                {showDebugOverlay && diagSnapshot && (
                  <div className="absolute inset-x-0 bottom-4 px-1.5 py-0.5 bg-black/82 text-[8px] font-mono-num text-cyan-200 leading-tight">
                    <div>
                      {diagSnapshot.fps}fps · {diagSnapshot.inferenceMs}ms · {diagSnapshot.swingPhase}
                    </div>
                    <div className="truncate text-slate-300">
                      q:{diagSnapshot.internalScore} {diagSnapshot.delegate} {diagSnapshot.lastShotClass ?? ''}
                    </div>
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 px-1.5 py-0.5 bg-gradient-to-t from-black/88 to-transparent flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-mono-num text-slate-200">
                  <span className="truncate">
                    {role === 'batting'
                      ? lastCamSwing ?? 'Swing to hit'
                      : lastCamBowl ?? 'Jog: pace · Whip: bowl'}
                  </span>
                  {role === 'batting' && batObjectDetected && (
                    <span className="px-1 py-0.5 rounded bg-[#FFC20F]/90 text-[#090F1B] text-[8px] font-black shrink-0">
                      BAT
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
          {recalSuggestedMsg && (
            <button
              type="button"
              onClick={handleRecalibrate}
              className="pointer-events-auto px-2 py-1.5 rounded bg-amber-500/20 border border-amber-400/60 text-[10px] font-medium text-amber-200 text-left cursor-pointer"
            >
              {recalSuggestedMsg}
            </button>
          )}
          <div className="pointer-events-auto flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => setShowPip((v) => !v)}
              className="min-h-[32px] px-2 py-1 rounded bg-[#090F1B]/92 border border-white/15 text-[10px] font-medium text-slate-200 hover:text-white cursor-pointer"
            >
              {showPip ? 'Hide' : 'Cam'}
            </button>
            <button
              type="button"
              onClick={handleRecalibrate}
              aria-label="Recalibrate"
              className="min-h-[32px] inline-flex items-center gap-1 px-2 py-1 rounded bg-[#090F1B]/92 border border-white/15 text-[10px] font-medium text-slate-200 hover:text-white cursor-pointer"
            >
              <RefreshCw className="w-2.5 h-2.5" />
              <span className="hidden sm:inline">Recalibrate</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ cameraInvertX: !settings.cameraInvertX })}
              title="Flip camera shot direction left/right"
              className={`min-h-[32px] px-2 py-1 rounded border text-[10px] font-mono-num cursor-pointer ${
                settings.cameraInvertX
                  ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                  : 'bg-[#090F1B]/92 border-white/15 text-slate-300 hover:text-white'
              }`}
            >
              L↔R
            </button>
            <button
              type="button"
              onClick={() => setShowDebugOverlay((v) => !v)}
              className={`min-h-[32px] px-2 py-1 rounded border text-[10px] font-mono-num cursor-pointer ${
                showDebugOverlay
                  ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-200'
                  : 'bg-[#090F1B]/92 border-white/15 text-slate-300 hover:text-white'
              }`}
            >
              DBG
            </button>
            <button
              type="button"
              onClick={() => switchControlMode('swipe')}
              className="min-h-[32px] px-2 py-1 rounded bg-amber-500/20 border border-amber-400/50 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30 cursor-pointer"
            >
              Touch
            </button>
          </div>
        </div>
      )}

      {/* SINGLE-SLOT AUTO-DISMISSING BROADCAST NOTIFICATION (Never overlaps batter/pitch) */}
      {phaseUi === 'result' && resultBannerVisible && lastOutcome && (() => {
        const sig = resolveUmpireSignal(lastOutcome);
        const isDot = sig === 'idle' && lastOutcome.runs === 0;
        let badgeLabel = '';
        let accentClass = '';

        if (isPracticeMode) {
          if (sig === 'out' || lastOutcome.dismissal) {
            badgeLabel = lastOutcome.dismissal === 'BOWLED' ? 'BOWLED' : 'WICKET';
            accentClass = 'border-red-500/70 text-red-400 bg-[#1B090C]/92';
          } else if (
            lastOutcome.shotLabel?.toLowerCase().includes('defense') ||
            lastOutcome.shotZone === null
          ) {
            badgeLabel = 'SOLID DEFENSE';
            accentClass = 'border-slate-400/50 text-slate-200 bg-[#060E1F]/92';
          } else if (lastOutcome.timing === 'PERFECT') {
            badgeLabel = 'SWEET SPOT';
            accentClass = 'border-[#F5C542]/80 text-[#F5C542] bg-[#161408]/92';
          } else if (lastOutcome.contactResult === 'EDGE') {
            badgeLabel = 'EDGE';
            accentClass = 'border-amber-400/70 text-amber-200 bg-[#181308]/92';
          } else if (lastOutcome.timing === 'MISSED' || isDot) {
            badgeLabel = 'BEATEN · DOT';
            accentClass = 'border-white/20 text-slate-300 bg-[#060E1F]/90';
          } else {
            badgeLabel = 'WELL TIMED';
            accentClass = 'border-emerald-400/75 text-emerald-300 bg-[#061A14]/92';
          }
        } else {
          badgeLabel =
            sig === 'out'
              ? inningsEndReason === 'all_out'
                ? 'ALL OUT'
                : 'WICKET'
              : sig === 'noball'
                ? `NO BALL${lastOutcome.runs > 1 ? ` +${lastOutcome.runs - 1}` : ''}`
                : sig === 'wide'
                  ? 'WIDE'
                  : sig === 'six'
                    ? 'SIX'
                    : sig === 'four'
                      ? 'FOUR'
                      : inningsEndReason === 'target_chased'
                        ? 'MATCH WON'
                        : isDot
                          ? 'DOT BALL'
                          : `${lastOutcome.runs} RUN${lastOutcome.runs > 1 ? 'S' : ''}`;

          accentClass =
            sig === 'out'
              ? 'border-red-500/70 text-red-400 bg-[#1B090C]/92'
              : sig === 'six'
                ? 'border-[#F5C542]/80 text-[#F5C542] bg-[#161408]/92'
                : sig === 'four'
                  ? 'border-emerald-400/75 text-emerald-300 bg-[#061A14]/92'
                  : sig === 'noball'
                    ? 'border-amber-300/70 text-amber-200 bg-[#181308]/92'
                    : sig === 'wide'
                      ? 'border-sky-400/70 text-sky-300 bg-[#071526]/92'
                      : 'border-white/20 text-white bg-[#060E1F]/90';
        }

        // Single concise meta row (timing + shot type OR bowling feedback + distance)
        const metaParts: string[] = [];
        if (isPracticeMode && role === 'bowling' && currentDelivery) {
          metaParts.push(`${currentDelivery.lengthBand.toUpperCase()} · ${currentDelivery.speedKph} kph`);
        } else {
          if (lastOutcome.timing) metaParts.push(lastOutcome.timing);
          if (sig === 'out' && lastOutcome.dismissal) metaParts.push(lastOutcome.dismissal);
          else if (lastOutcome.shotLabel) metaParts.push(lastOutcome.shotLabel);
          if (lastOutcome.distanceM > 0) metaParts.push(`${lastOutcome.distanceM}m`);
        }

        return (
          <div className="pointer-events-none absolute inset-x-0 top-[104px] sm:top-[76px] z-20 flex justify-center px-3 ng-fade-up">
            <div
              className={`inline-flex flex-col items-center rounded-2xl border px-4 py-1.5 shadow-[0_10px_28px_rgba(0,0,0,0.55)] max-w-[92vw] ${accentClass}`}
            >
              <span className="font-display text-2xl sm:text-3xl leading-none tracking-wider">
                {badgeLabel}
              </span>
              {metaParts.length > 0 && (
                <span className="mt-0.5 text-[10px] sm:text-[11px] font-mono-num text-slate-200 truncate max-w-full">
                  {metaParts.join(' · ')}
                </span>
              )}
            </div>
          </div>
        );
      })()}

      {/* BOTTOM CONTROLS AREA (Exact original positions & touch zones preserved) */}
      <div className="absolute inset-x-0 bottom-0 z-10 pt-1.5 pl-safe pr-safe pb-safe sm:p-4 flex flex-col items-center gap-1.5 sm:gap-2 pointer-events-none">
        {/* Minimal single-line commentary (hidden in Practice Nets & while outcome badge is active) */}
        {!isPracticeMode && !resultBannerVisible && commentary && (
          <div className="max-w-md text-center px-3 py-0.5 rounded-full bg-[#060E1F]/78 border border-white/10 text-[10px] sm:text-[11px] text-slate-200 truncate">
            {commentary}
          </div>
        )}

        {/* BATTING HUD: Timing Bar + Swipe Strip (pointer-events-none so swipes anywhere hit the stage) */}
        {role === 'batting' && (
          <div className="pointer-events-none w-full max-w-2xl flex flex-col gap-2">
            {/* Sweet-Spot Timing Meter */}
            <div className="relative h-3 rounded-full bg-[#060E1F]/92 border border-white/16 overflow-hidden shadow-inner">
              <div
                className="absolute inset-y-0 bg-[#F5C542]/28 border-x border-[#F5C542]/75"
                style={{ left: '72%', width: '24%' }}
              />
              <div className="absolute inset-y-0 w-0.5 bg-[#FDE047]" style={{ left: '84%' }} />
              {phaseUi === 'flight' && (
                <div
                  ref={timingMarkerRef}
                  className="absolute top-0 bottom-0 w-3 -ml-1.5 rounded-full bg-white shadow-[0_0_12px_#F5C542] will-change-[left]"
                  style={{ left: '0%' }}
                />
              )}
            </div>

            {controlMode === 'swipe' && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-[#060E1F]/90 border border-[#F5C542]/28 shadow-lg">
                <div className="text-xs text-slate-200 leading-tight">
                  <span className="font-bold text-[#F5C542]">Swipe anywhere</span> to play shot
                  <span className="hidden sm:inline text-slate-400"> · Short flick: ground · Long up swipe: loft</span>
                </div>
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setLofted((v) => !v);
                    soundEngine.playClick();
                  }}
                  className={`pointer-events-auto inline-flex items-center gap-1.5 px-3 py-2 min-h-[42px] rounded-xl border text-xs font-extrabold shrink-0 cursor-pointer touch-manipulation ${
                    lofted
                      ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                      : 'bg-white/6 border-white/16 text-slate-200 hover:bg-white/12'
                  }`}
                >
                  <Flame className="w-4 h-4" />
                  <span>{lofted ? 'LOFT ON' : 'LOFT'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* BOWLING HUD */}
        {role === 'bowling' && (
          <div
            className={`pointer-events-auto w-full max-w-3xl rounded-2xl bg-[#060E1F]/94 border border-[#F5C542]/32 shadow-[0_10px_30px_rgba(0,0,0,0.62)] flex flex-col ${
              phaseUi === 'flight' || phaseUi === 'result' ? 'px-3 py-2' : 'p-2.5 gap-2'
            }`}
          >
            {phaseUi === 'bowling_release' ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#F5C542] font-bold">Release Point Meter</span>
                  <span className="font-mono-num text-slate-400">Tap Release or Space at center</span>
                </div>
                <div className="relative h-4.5 rounded-full bg-white/10 overflow-hidden border border-white/10">
                  <div
                    className="absolute inset-y-0 bg-[#F5C542]/34 border-x border-[#F5C542]"
                    style={{ left: '40%', width: '20%' }}
                  />
                  <div className="absolute inset-y-0 w-1 bg-[#FDE047]" style={{ left: '49.5%' }} />
                  <div
                    ref={releaseNeedleRef}
                    className="absolute top-0 bottom-0 w-3 -ml-1.5 rounded bg-white shadow-[0_0_12px_#F5C542] will-change-[left]"
                    style={{ left: '15%' }}
                  />
                </div>
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    releaseBowl();
                  }}
                  className="ng-gold-cta w-full py-2 min-h-[42px] rounded-xl font-extrabold text-sm tracking-wide uppercase hover:brightness-105 transition-all cursor-pointer touch-manipulation"
                >
                  Release Ball
                </button>
              </div>
            ) : phaseUi === 'flight' || phaseUi === 'result' ? (
              <div className="flex items-center justify-between gap-2 text-xs font-mono-num">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor:
                        currentDelivery?.color ??
                        (BOWL_DELIVERIES.find((d) => d.kind === selectedBowlKind)?.style === 'spin'
                          ? '#38BDF8'
                          : '#F5C542'),
                    }}
                  />
                  <span className="font-semibold text-white truncate">
                    {currentDelivery?.label ??
                      BOWL_DELIVERIES.find((d) => d.kind === selectedBowlKind)?.label}
                  </span>
                  {currentDelivery && (
                    <span className="font-bold text-[#F5C542] shrink-0">{currentDelivery.speedKph} KPH</span>
                  )}
                </div>
                <span className="text-slate-400 capitalize shrink-0">{bowlingSide} wicket</span>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1 shrink-0">
                    {(['over', 'around'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        {...fastTap(() => {
                          simRef.current.bowlingSide = s;
                          setBowlingSide(s);
                        }, { immediate: true })}
                        className={`px-2.5 py-2 min-h-[36px] rounded-lg text-[11px] sm:text-xs font-bold capitalize cursor-pointer active:scale-[0.97] border ${
                          bowlingSide === s
                            ? 'bg-white border-white text-[#060E1F]'
                            : 'bg-white/6 border-white/12 text-slate-300 hover:text-white'
                        }`}
                      >
                        {s}
                        <span className="hidden sm:inline"> wicket</span>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 text-[11px] sm:text-xs text-slate-200 min-w-0">
                    <Crosshair className="w-3.5 h-3.5 text-[#F5C542] shrink-0" />
                    <span className="truncate font-mono-num">
                      {cameraActive ? `Raise arm & whip · ${camBowlKph} kph` : bowlAimTag}
                    </span>
                  </div>
                  <button
                    type="button"
                    {...fastTap(() => {
                      if (simRef.current.phase === 'bowling_target') startReleaseMeter();
                    }, { immediate: true })}
                    disabled={phaseUi !== 'bowling_target'}
                    className="ng-gold-cta px-3.5 py-1.5 min-h-[38px] rounded-xl font-extrabold text-xs disabled:opacity-40 cursor-pointer shrink-0 active:scale-[0.97]"
                  >
                    Start Run-Up
                  </button>
                </div>

                <div
                  className={`grid gap-1 sm:flex sm:flex-wrap sm:gap-1.5 ${
                    currentBowlerUi.style === 'spin' ? 'grid-cols-3' : 'grid-cols-5'
                  }`}
                >
                  {(currentBowlerUi.style === 'spin' ? SPIN_DELIVERIES : FAST_DELIVERIES).map((d) => (
                    <button
                      key={d.kind}
                      type="button"
                      {...fastTap(() => selectBowlDelivery(d.kind), { immediate: true })}
                      className={`px-1 sm:px-2.5 py-2 min-h-[36px] rounded-lg text-[10px] sm:text-xs font-semibold border cursor-pointer truncate text-center active:scale-[0.97] ${
                        selectedBowlKind === d.kind
                          ? d.style === 'spin'
                            ? 'bg-sky-500/22 border-sky-400 text-sky-200'
                            : 'bg-[#F5C542]/20 border-[#F5C542] text-[#FDE047]'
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
          handedness={settings.handedness}
          onCalibrated={startLivePoseLoop}
          onFallback={handleCameraFallback}
        />
      )}

      {/* INNINGS BREAK OVERLAY */}
      {inningsBreak && (
        <div className="absolute inset-0 z-40 bg-[#040914]/90 flex items-center justify-center p-4">
          <div className="ng-glass-strong ng-sheet-in w-full max-w-md rounded-3xl border border-[#F5C542]/45 p-6 text-center">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F5C542]/18 border border-[#F5C542]/50 flex items-center justify-center mb-3">
              <Flag className="w-6 h-6 text-[#F5C542]" />
            </div>
            <div className="text-[10px] font-mono-num uppercase tracking-[0.2em] text-[#F5C542]">
              Innings Break
            </div>
            <h2 className="font-display text-4xl text-white leading-none mt-1">
              {inningsBreak.title}
            </h2>
            <p className="text-xs text-slate-300 mt-1.5 font-mono-num">
              {inningsBreak.firstScore} · {inningsBreak.endLabel}
            </p>
            <div className="my-5 py-4 rounded-2xl bg-[#071226] border border-[#F5C542]/28">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                2nd Innings Target
              </div>
              <div className="font-display text-6xl text-[#F5C542] tabular-nums leading-none mt-1">
                {inningsBreak.target}
              </div>
              <div className="text-xs text-slate-200 mt-1.5">
                {inningsBreak.nextRole === 'batting'
                  ? `Chase ${inningsBreak.target} in ${config.overs} overs`
                  : `Defend ${inningsBreak.target - 1} in ${config.overs} overs`}
              </div>
            </div>
            <button
              type="button"
              {...fastTap(() => {
                const s = simRef.current;
                ballSeqRef.current += 1;
                flightStartMsRef.current = 0;
                predictedContactTimeMsRef.current = 0;
                shotDebugRef.current = createEmptyShotDebugInfo(ballSeqRef.current);
                if (showDebugOverlayRef.current) {
                  setShotDebugSnap(shotDebugRef.current);
                }
                s.inningsLocked = false;
                s.inningsTransitioned = false;
                s.ballResolved = false;
                s.shotTriggered = false;
                s.activeShotZone = null;
                s.outcome = null;
                s.bouncePlayed = false;
                s.footstepIdx = 0;
                s.stumpsBroken = false;
                s.stumpDebris = [];
                s.umpireSignal = 'idle';
                s.umpireAnim = 0;
                s.opponentHandedness = inningsStateRef.current.striker.handedness;
                swipeRef.current = null;

                inningsBreakRef.current = null;
                setInningsBreak(null);
                setLastOutcome(null);
                setInningsEndReason(null);

                if (inningsBreak.nextRole === 'batting') {
                  const first = generateDelivery(config.stadiumId, settings.difficulty, 'mixed', true);
                  s.delivery = first;
                  s.phase = 'ready';
                  s.phaseTimer = 0;
                  s.phaseDuration = 1.6;
                  lastReadySecRef.current = 2;
                  setReadyCountdownUi(2);
                  setCurrentDelivery(first);
                  setPhaseUi('ready');
                  const msg = `2nd Innings underway — Need ${inningsBreak.target} to win!`;
                  commentaryRef.current = msg;
                  setCommentary(msg);
                } else {
                  const firstBowler = getBowlerForOver(playerTeam.short, 0, 'mixed');
                  const firstKind: DeliveryKind = firstBowler.style === 'spin' ? 'off_spin' : 'yorker';
                  currentBowlerRef.current = firstBowler;
                  setCurrentBowlerUi(firstBowler);
                  s.selectedBowlKind = firstKind;
                  setSelectedBowlKind(firstKind);
                  s.targetZ = firstKind === 'yorker' ? 0.88 : 0.66;
                  const len = classifyLength(s.targetZ).toUpperCase();
                  const handedX = s.opponentHandedness === 'LHB' ? -s.targetX : s.targetX;
                  const line = classifyLine(handedX).replace('_', ' ').toUpperCase();
                  setBowlAimTag(`${len} · ${line}`);

                  bowlDetectorRef.current.reset();
                  cameraReleaseQualityRef.current = null;
                  pendingBowlReleaseRef.current = null;
                  bowlingRunupRef.current = 0;
                  aimDragPointerRef.current = null;
                  s.delivery = null;
                  s.phase = 'bowling_target';
                  setCurrentDelivery(null);
                  setBowlCueText(null);
                  setBowlReleaseSweetSpot(false);
                  setShowBowlTelemetry(false);
                  setPhaseUi('bowling_target');
                  const msg = `Defend ${inningsBreak.target - 1} runs! Aim on the pitch grid.`;
                  commentaryRef.current = msg;
                  setCommentary(msg);
                }
                persistRef.current();

                // Preserve existing successful calibration; only prompt if Camera mode selected without active stream
                if (controlMode === 'camera' && !cameraActive) {
                  setShowCalibration(true);
                  s.calibrating = true;
                }
              }, { immediate: true })}
              className="ng-gold-cta w-full py-3 min-h-[50px] rounded-2xl font-extrabold text-sm tracking-wide uppercase hover:brightness-105 cursor-pointer active:scale-[0.98]"
            >
              Start 2nd Innings
            </button>
          </div>
        </div>
      )}

      {/* NEW BATTER ARRIVAL & CAREER CARD */}
      {incomingBatterCard && !inningsBreak && (
        <div className="pointer-events-none absolute inset-0 z-40 bg-[#040914]/76 flex items-center justify-center p-4">
          <div className="ng-glass-strong ng-sheet-in w-full max-w-sm rounded-3xl border border-[#F5C542]/40 overflow-hidden shadow-2xl">
            <div
              className="h-1.5 w-full"
              style={{ backgroundColor: activeTeamObj.primary }}
            />
            <div className="p-5 text-center">
              <div className="text-[10px] font-mono-num font-bold tracking-[0.18em] text-[#F5C542] uppercase">
                Wicket · No. {incomingBatterCard.battingOrder} Incoming Batter
              </div>
              <h2 className="font-display text-4xl text-white mt-1.5 leading-none">
                {incomingBatterCard.name}
              </h2>
              <div className="mt-2 inline-flex items-center gap-2 text-xs font-mono-num text-slate-300">
                <span className="px-2 py-0.5 rounded bg-white/8 border border-white/12 text-[#F5C542]">
                  {incomingBatterCard.handedness}
                </span>
                <span>{incomingBatterCard.role}</span>
              </div>

              <div className="grid grid-cols-3 gap-2 mt-4 mb-1 text-center">
                {[
                  { label: 'MATCHES', val: incomingBatterCard.career.matches },
                  { label: 'RUNS', val: incomingBatterCard.career.runs.toLocaleString() },
                  { label: 'AVG', val: incomingBatterCard.career.average.toFixed(1) },
                  { label: 'SR', val: incomingBatterCard.career.strikeRate.toFixed(1) },
                  { label: 'HIGH', val: incomingBatterCard.career.highScore },
                  {
                    label: '50s / 100s',
                    val: `${incomingBatterCard.career.fifties} / ${incomingBatterCard.career.hundreds}`,
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl bg-[#071226] border border-white/10 py-2 px-1"
                  >
                    <div className="text-[9px] font-mono-num text-slate-400 tracking-wider">
                      {stat.label}
                    </div>
                    <div className="font-display text-xl text-white leading-tight mt-0.5 tabular-nums">
                      {stat.val}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="h-1 w-full bg-white/10 overflow-hidden">
              <div
                className={`h-full bg-[#F5C542] transition-all duration-[2400ms] ease-linear ${
                  cardBarDraining ? 'w-0' : 'w-full'
                }`}
              />
            </div>
          </div>
        </div>
      )}

      {/* OVER COMPLETE & NEW BOWLER BROADCAST CARD */}
      {overSummary && !incomingBatterCard && !inningsBreak && (
        <div className="pointer-events-none absolute inset-0 z-40 bg-[#040914]/76 flex items-center justify-center p-4">
          <div className="ng-glass-strong ng-sheet-in w-full max-w-md rounded-3xl border border-[#F5C542]/40 overflow-hidden shadow-2xl">
            <div
              className="h-1.5 w-full"
              style={{
                backgroundColor: overSummary.nextBowlerStyle === 'spin' ? '#38BDF8' : '#F5C542',
              }}
            />
            <div className="p-5 text-center">
              <div className="text-[11px] font-mono-num font-bold tracking-[0.16em] text-[#F5C542] uppercase">
                Over {overSummary.overNumber} Complete · {overSummary.runsConceded} RUN{overSummary.runsConceded === 1 ? '' : 'S'}
                {overSummary.wickets > 0 ? ` · ${overSummary.wickets} WKT${overSummary.wickets > 1 ? 'S' : ''}` : ''}
              </div>
              <p className="text-[11px] text-slate-300 mt-1 font-mono-num">
                {overSummary.bowlerName} · {overSummary.bowlerStyleLabel}
              </p>

              {/* Ball-by-ball summary strip */}
              <div className="flex items-center justify-center gap-1.5 flex-wrap my-3.5">
                {overSummary.balls.map((b, i) => (
                  <span
                    key={i}
                    title={b.isWide ? 'Wide Ball' : b.isNoBall ? 'No Ball' : b.dismissal ? `OUT (${b.dismissal})` : `${b.runs} run${b.runs === 1 ? '' : 's'}`}
                    className={`h-7 rounded-full text-[11px] font-bold font-mono-num flex items-center justify-center ${
                      b.isWide || b.isNoBall ? 'min-w-[30px] px-1.5' : 'w-7'
                    } ${
                      b.isWide
                        ? 'bg-sky-400 text-[#060E1F]'
                        : b.isNoBall
                          ? 'bg-amber-300 text-[#060E1F]'
                          : b.dismissal
                            ? 'bg-red-600 text-white'
                            : b.isSix
                              ? 'bg-[#F5C542] text-[#060E1F]'
                              : b.isFour
                                ? 'bg-emerald-400 text-[#060E1F]'
                                : 'bg-white/14 text-slate-100'
                    }`}
                  >
                    {b.isWide ? 'WD' : b.isNoBall ? 'NB' : b.dismissal ? 'W' : b.runs}
                  </span>
                ))}
              </div>

              {overSummary.powerplayJustEnded && (
                <div className="mb-3 px-3 py-1.5 rounded-xl bg-[#F5C542]/14 border border-[#F5C542]/45 text-xs font-semibold text-[#FDE047]">
                  Powerplay Complete — Field restrictions lifted
                </div>
              )}

              {/* Incoming Bowler Broadcast Card */}
              <div className="rounded-2xl bg-[#071226] border border-white/12 p-4 text-center">
                <div className="flex items-center justify-center gap-2 text-[10px] font-mono-num text-slate-300 uppercase">
                  <span>
                    New Bowler · Over {overSummary.overNumber + 1}
                    {overSummary.isNextPowerplay ? ` · PP (${overSummary.overNumber + 1}/${getPowerplayOvers(config.overs)})` : ''}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-black tracking-wider ${
                      overSummary.nextBowlerStyle === 'spin'
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-400/50'
                        : 'bg-[#F5C542]/18 text-[#F5C542] border border-[#F5C542]/50'
                    }`}
                  >
                    {overSummary.nextBowlerStyle === 'spin' ? 'SPIN' : 'PACE'}
                  </span>
                </div>
                <div className="font-display text-3xl text-white mt-1.5 leading-none">
                  {overSummary.nextBowlerName}
                </div>
                <div
                  className={`text-xs font-mono-num font-semibold mt-1 ${
                    overSummary.nextBowlerStyle === 'spin' ? 'text-sky-300' : 'text-[#F5C542]'
                  }`}
                >
                  {overSummary.nextBowlerRole} · {overSummary.nextBowlerStyleLabel}
                </div>
                {overSummary.nextBowlerMatches > 0 && (
                  <div className="grid grid-cols-3 gap-2 mt-3">
                    <div className="rounded-xl bg-[#0A1830] border border-white/10 py-1.5">
                      <div className="text-[9px] font-mono-num text-slate-400">MATCHES</div>
                      <div className="font-display text-lg text-white leading-tight tabular-nums">
                        {overSummary.nextBowlerMatches}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#0A1830] border border-white/10 py-1.5">
                      <div className="text-[9px] font-mono-num text-slate-400">WKTS</div>
                      <div className="font-display text-lg text-[#F5C542] leading-tight tabular-nums">
                        {overSummary.nextBowlerWickets}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#0A1830] border border-white/10 py-1.5">
                      <div className="text-[9px] font-mono-num text-slate-400">ECON</div>
                      <div className="font-display text-lg text-white leading-tight tabular-nums">
                        {overSummary.nextBowlerEconomy.toFixed(1)}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="h-1 w-full bg-white/10 overflow-hidden">
              <div
                className={`h-full transition-all duration-[2600ms] ease-linear ${
                  overSummary.nextBowlerStyle === 'spin' ? 'bg-sky-400' : 'bg-[#F5C542]'
                } ${cardBarDraining ? 'w-0' : 'w-full'}`}
              />
            </div>
          </div>
        </div>
      )}

      {/* PAUSE MODAL */}
      {paused && (
        <div className="absolute inset-0 z-40 bg-[#040914]/90 flex items-center justify-center p-4">
          <div className="ng-glass-strong ng-sheet-in w-full max-w-sm rounded-3xl border border-[#F5C542]/40 p-6">
            <div className="text-[10px] font-mono-num uppercase tracking-[0.2em] text-[#F5C542]">
              {activeTeamObj.short} {activeTeamScore}/{activeTeamWkts} · {formatOvers(activeTeamBalls)} ov
            </div>
            <h2 className="font-display text-4xl text-white leading-none mt-1 mb-5">
              Match Paused
            </h2>

            <div className="space-y-4 mb-6">
              <div>
                <div className="text-xs font-semibold text-slate-300 mb-2">Control Mode</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    { id: 'camera' as ControlMode, label: 'Camera' },
                    { id: 'swipe' as ControlMode, label: 'Swipe' },
                  ]).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      {...fastTap(() => switchControlMode(m.id))}
                      className={`py-2.5 min-h-[42px] rounded-xl text-xs font-bold border cursor-pointer ${
                        controlMode === m.id
                          ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                          : 'bg-[#071226] border-white/14 text-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-slate-300 mb-2">
                  <span>Field Preset</span>
                  {config.mode !== 'nets' && isPowerplayOver(activeTeamBalls, config.overs, config.mode) && (
                    <span className="text-[10px] font-mono-num text-[#F5C542]">Powerplay lock</span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(Object.keys(FIELD_PRESETS) as FieldPresetId[]).map((fp) => {
                    const ppLocked =
                      config.mode !== 'nets' &&
                      isPowerplayOver(activeTeamBalls, config.overs, config.mode) &&
                      fp === 'defensive';
                    return (
                      <button
                        key={fp}
                        type="button"
                        disabled={ppLocked}
                        {...fastTap(() => {
                          if (ppLocked) return;
                          simRef.current.fieldPreset = fp;
                          setFieldPreset(fp);
                        })}
                        className={`py-2.5 min-h-[42px] rounded-xl text-xs font-bold border ${
                          ppLocked
                            ? 'bg-white/5 border-white/5 text-slate-500 opacity-50 cursor-not-allowed'
                            : fieldPreset === fp
                              ? 'bg-[#F5C542]/20 border-[#F5C542] text-[#FDE047] cursor-pointer'
                              : 'bg-[#071226] border-white/14 text-slate-300 cursor-pointer'
                        }`}
                      >
                        {FIELD_PRESETS[fp].label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-200">Pitch Bounce Ring</span>
                <button
                  type="button"
                  {...fastTap(() => onUpdateSettings({ showBounceRing: !settings.showBounceRing }))}
                  className={`px-4 min-h-[38px] min-w-[60px] rounded-xl text-xs font-bold border cursor-pointer ${
                    settings.showBounceRing
                      ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  {settings.showBounceRing ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-200">Flip Camera (L↔R)</span>
                <button
                  type="button"
                  {...fastTap(() => onUpdateSettings({ cameraInvertX: !settings.cameraInvertX }))}
                  className={`px-4 min-h-[38px] min-w-[60px] rounded-xl text-xs font-mono-num font-bold border cursor-pointer ${
                    settings.cameraInvertX
                      ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  {settings.cameraInvertX ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-400">Developer Overlay (DBG)</span>
                <button
                  type="button"
                  {...fastTap(() => setShowDebugOverlay((v) => !v))}
                  className={`px-4 min-h-[38px] min-w-[60px] rounded-xl text-xs font-mono-num font-bold border cursor-pointer ${
                    showDebugOverlay
                      ? 'bg-sky-400 border-sky-400 text-[#060E1F]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  {showDebugOverlay ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                {...fastTap(() => setPaused(false))}
                className="ng-gold-cta w-full inline-flex items-center justify-center gap-2 min-h-[48px] rounded-2xl font-extrabold text-sm tracking-wide uppercase cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                Resume Match
              </button>
              <button
                type="button"
                {...fastTap(onRestart)}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[46px] rounded-2xl bg-white/8 border border-white/14 text-white font-bold text-sm hover:bg-white/14 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Restart Match
              </button>
              <button
                type="button"
                {...fastTap(() => {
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
                    persistRef.current();
                    onExit();
                  }
                })}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[46px] rounded-2xl bg-[#071226] border border-white/12 text-slate-300 hover:text-white hover:border-[#F5C542]/45 font-semibold text-sm cursor-pointer"
              >
                <Home className="w-4 h-4" />
                {config.mode === 'nets'
                  ? 'Finish Nets & View Radar'
                  : config.mode === 'tournament'
                    ? 'Save & Exit to Tournament'
                    : 'Exit to Menu'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
