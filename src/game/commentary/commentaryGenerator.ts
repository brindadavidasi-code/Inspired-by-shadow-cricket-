import type { DeliverySpec, ShotOutcome } from '../types';
import {
  CommentaryLanguageManager,
  type ActiveSpeechLanguage,
} from './commentaryLanguageManager';
import type { CommentaryPriority, CommentaryTone } from './commentaryQueue';
import type {
  CommentaryDecision,
  CommentaryMatchContextExtras,
  CommentarySpeaker,
  GeneratedDialogueTurn,
  TopicCategory,
} from './commentaryTypes';

export interface CommentaryMatchContext extends CommentaryMatchContextExtras {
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
  bowlerName: string;
  bowlerStyle: 'fast' | 'spin';
  partnershipRuns: number;
  partnershipBalls: number;
  previousBallRuns: number | null;
  previousBallWasWicket: boolean;
  previousBallWasBoundary: boolean;
  consecutiveDots: number;
  recentWicketsIn12Balls: number;
  isPowerplay: boolean;
  isSuperOver?: boolean;
  inningsNum: 1 | 2;
}

export interface GeneratedCommentaryLine {
  eventType: string;
  text: string;
  priority: CommentaryPriority;
  tone: CommentaryTone;
  badge: string;
}

function formatOverShort(balls: number): string {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

function safeRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return (runs / balls) * 6;
}

function getRequiredInfo(ctx: CommentaryMatchContext): {
  runsNeeded: number;
  ballsLeft: number;
  rrr: number;
} | null {
  if (ctx.targetRuns === null) return null;
  const maxBalls = Math.max(1, ctx.maxOvers * 6);
  const runsNeeded = Math.max(0, ctx.targetRuns - ctx.runs);
  const ballsLeft = Math.max(0, maxBalls - ctx.legalBalls);
  const rrr = ballsLeft > 0 ? (runsNeeded / ballsLeft) * 6 : runsNeeded > 0 ? 99 : 0;
  return { runsNeeded, ballsLeft, rrr };
}

function describeDelivery(delivery: DeliverySpec | null, lang: ActiveSpeechLanguage): string {
  if (!delivery) return lang === 'hi' ? 'गेंद' : 'delivery';
  if (lang === 'hi') {
    if (delivery.kind === 'yorker') return 'यॉर्कर';
    if (delivery.kind === 'bouncer') return 'बाउंसर';
    if (delivery.kind === 'inswing') return 'इनस्विंग गेंद';
    if (delivery.kind === 'outswing') return 'आउटस्विंग गेंद';
    if (delivery.kind === 'googly') return 'गुगली';
    if (delivery.kind === 'leg_spin') return 'लेग स्पिन';
    if (delivery.kind === 'off_spin') return 'ऑफ स्पिन';
    if (delivery.kind === 'full_toss') return 'फुल टॉस';
    if (delivery.lengthBand === 'good') return 'गुड लेंथ गेंद';
    if (delivery.lengthBand === 'short') return 'शॉर्ट गेंद';
    if (delivery.style === 'spin') return 'स्पिन गेंद';
    return 'तेज़ गेंद';
  }
  if (delivery.kind === 'yorker') return 'yorker';
  if (delivery.kind === 'bouncer') return 'bouncer';
  if (delivery.kind === 'inswing') return 'inswinger';
  if (delivery.kind === 'outswing') return 'outswinger';
  if (delivery.kind === 'googly') return 'googly';
  if (delivery.kind === 'leg_spin') return 'leg-break';
  if (delivery.kind === 'off_spin') return 'off-break';
  if (delivery.kind === 'full_toss') return 'full toss';
  if (delivery.lengthBand === 'good') return 'good-length delivery';
  if (delivery.lengthBand === 'short') return 'short ball';
  if (delivery.style === 'spin') return 'spinning delivery';
  return 'fast delivery';
}

function describeShot(outcome: ShotOutcome, lang: ActiveSpeechLanguage): string {
  const lbl = (outcome.shotLabel || '').toLowerCase();
  if (lang === 'hi') {
    if (lbl.includes('cover drive')) return 'कवर ड्राइव';
    if (lbl.includes('straight drive')) return 'स्ट्रेट ड्राइव';
    if (lbl.includes('pull')) return 'पुल शॉट';
    if (lbl.includes('cut')) return 'कट शॉट';
    if (lbl.includes('flick')) return 'फ्लिक';
    if (lbl.includes('punch')) return 'बैक-फुट पंच';
    if (lbl.includes('defense') || lbl.includes('defence')) return 'रक्षात्मक शॉट';
    if (lbl.includes('leave')) return 'छोड़ी गई गेंद';
    return outcome.lofted ? 'ऊँचा शॉट' : 'शॉट';
  }
  if (lbl.includes('cover drive')) return 'cover drive';
  if (lbl.includes('straight drive')) return 'straight drive';
  if (lbl.includes('pull')) return 'pull shot';
  if (lbl.includes('cut')) return 'cut shot';
  if (lbl.includes('flick')) return 'flick';
  if (lbl.includes('punch')) return 'back-foot punch';
  if (lbl.includes('defense') || lbl.includes('defence')) return 'solid defensive block';
  return outcome.lofted ? 'lofted stroke' : 'stroke';
}

/**
 * Rich, context-aware, anti-repetitive English and Hindi cricket commentary generator.
 * Pure & offline-first: zero network calls per delivery.
 */
export class CommentaryGenerator {
  private readonly langManager: CommentaryLanguageManager;
  private readonly recentIndices = new Map<string, number[]>();
  private rng: () => number;

  constructor(
    langManager: CommentaryLanguageManager,
    rng: () => number = Math.random
  ) {
    this.langManager = langManager;
    this.rng = rng;
  }

  public reset(): void {
    this.recentIndices.clear();
  }

  private pickTemplate(bucket: string, templates: string[]): string {
    if (templates.length === 0) return '';
    if (templates.length === 1) return templates[0];
    const recent = this.recentIndices.get(bucket) ?? [];
    const available: number[] = [];
    for (let i = 0; i < templates.length; i += 1) {
      if (!recent.includes(i)) available.push(i);
    }
    const pool = available.length > 0 ? available : templates.map((_, i) => i);
    const chosenIdx = pool[Math.floor(this.rng() * pool.length) % pool.length];
    const nextRecent = [...recent, chosenIdx].slice(-Math.min(6, templates.length - 1));
    this.recentIndices.set(bucket, nextRecent);
    return templates[chosenIdx];
  }

  private makeLine(
    lang: ActiveSpeechLanguage,
    eventType: string,
    text: string,
    priority: CommentaryPriority,
    tone: CommentaryTone
  ): GeneratedCommentaryLine {
    return {
      eventType,
      text: text.trim(),
      priority,
      tone,
      badge: this.langManager.getEventBadge(eventType, lang),
    };
  }

  public generateBallCommentary(
    outcome: ShotOutcome,
    delivery: DeliverySpec | null,
    ctx: CommentaryMatchContext,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    const batTeam = this.langManager.getTeamDisplayName(ctx.battingTeam, lang);
    const bowler = ctx.bowlerName;
    const batter = ctx.strikerName;
    const delText = describeDelivery(delivery, lang);
    const shotText = describeShot(outcome, lang);
    const req = getRequiredInfo(ctx);
    const crr = safeRate(ctx.runs, ctx.legalBalls);
    const isMatchWinning =
      req !== null && req.runsNeeded === 0 && !outcome.dismissal && ctx.inningsNum === 2;
    const isCloseFinish = req !== null && req.ballsLeft <= 12 && req.runsNeeded > 0;
    const isLastOver = req !== null && req.ballsLeft <= 6 && req.runsNeeded > 0;
    const isNearBoundary =
      !outcome.isFour &&
      !outcome.isSix &&
      !outcome.dismissal &&
      (outcome.distanceM >= 46 || outcome.radarDistFrac >= 0.78);
    const isDefensive =
      outcome.runs === 0 &&
      !outcome.dismissal &&
      !outcome.isWide &&
      !outcome.isNoBall &&
      (outcome.shotLabel || '').toLowerCase().includes('defen');
    const isEdge = outcome.contactResult === 'EDGE';
    const isEarly = outcome.timingClass === 'EARLY' || outcome.timing === 'EARLY' || outcome.timing === 'VERY EARLY';
    const isLate = outcome.timingClass === 'LATE' || outcome.timing === 'LATE' || outcome.timing === 'VERY LATE';
    const isPowerful = outcome.exitSpeedKph >= 122 || outcome.timing === 'PERFECT';

    // 1. MATCH-WINNING SHOT (highest priority!)
    if (isMatchWinning) {
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:win_shot', [
              outcome.isSix
                ? `छक्का! ${batter} ने शानदार अंदाज़ में मैच खत्म किया! ${batTeam} ने यह मुकाबला जीत लिया है।`
                : outcome.isFour
                  ? `चौका! और इसी के साथ ${batTeam} की शानदार जीत! ${batter} ने यादगार पारी खेली।`
                  : `${batTeam} ने लक्ष्य हासिल कर लिया है! ${batter} ने विजयी रन पूरा करते ही स्टेडियम झूम उठा।`,
              outcome.isSix || outcome.isFour
                ? `गजब का फिनिश! ${shotText} के साथ ${batTeam} ने शानदार जीत दर्ज की।`
                : `मैच समाप्त! ${batTeam} ने धैर्य और कौशल से यह मुकाबला अपने नाम किया।`,
            ])
          : this.pickTemplate('en:win_shot', [
              outcome.isSix
                ? `Six to seal it! ${batter} finishes in style and ${batTeam} win a memorable contest.`
                : outcome.isFour
                  ? `Four runs and that is the game! ${batTeam} seal the chase emphatically.`
                  : `They have done it! ${batter} knocks off the winning runs and ${batTeam} take the match.`,
              outcome.isSix || outcome.isFour
                ? `What a finish! A crisp ${shotText} seals victory for ${batTeam}.`
                : `Game over! ${batTeam} hold their nerve to complete a clinical chase.`,
            ]);
      return this.makeLine(lang, 'match_win', text, 1, 'climactic');
    }

    // 2. WICKETS
    if (outcome.dismissal) {
      const fielder = outcome.caughtBy ?? (lang === 'hi' ? 'फील्डर' : 'the fielder');
      const isCollapse = ctx.recentWicketsIn12Balls >= 2;
      if (outcome.dismissal === 'BOWLED') {
        const text =
          lang === 'hi'
            ? this.pickTemplate('hi:wicket_bowled', [
                `बोल्ड! ${bowler} की बेहतरीन ${delText} सीधे स्टंप्स पर जा लगी। ${batter} को पवेलियन लौटना होगा।`,
                `स्टंप्स बिखर गए! ${bowler} को बड़ी सफलता, ${batter} के पास इस ${delText} का कोई जवाब नहीं था।`,
                `जबरदस्त गेंदबाजी! ${bowler} ने ${batter} को क्लीन बोल्ड किया। अब स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
              ])
            : this.pickTemplate('en:wicket_bowled', [
                `Bowled him! ${bowler} castles ${batter} with a superb ${delText}.`,
                `Through the gate! Timber! ${bowler} knocks over the stumps and ${batter} must walk.`,
                `Clean bowled! A sensational ${delText} from ${bowler}. ${batTeam} now ${ctx.runs} for ${ctx.wickets}.`,
              ]);
        const suffix = isCollapse
          ? lang === 'hi'
            ? ' लगातार विकेट गिरने से बल्लेबाजी टीम दबाव में है।'
            : ' Another blow — wickets are tumbling quickly here.'
          : '';
        return this.makeLine(lang, 'wicket', `${text}${suffix}`, 1, 'climactic');
      }

      if (outcome.dismissal === 'CAUGHT') {
        const text =
          lang === 'hi'
            ? this.pickTemplate('hi:wicket_caught', [
                `आउट! हवा में गई गेंद और ${fielder} ने कोई गलती नहीं की। ${batter} की पारी समाप्त।`,
                `शानदार कैच ${fielder} का! ${bowler} को बड़ी विकेट मिली, ${batter} पवेलियन वापस।`,
                isEdge
                  ? `बल्ले का किनारा लगा और ${fielder} ने आसान कैच लपका। ${bowler} की सटीक ${delText}!`
                  : `ऊँचा शॉट सीधा ${fielder} के हाथों में। ${batter} को बड़ा झटका, स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
              ])
            : this.pickTemplate('en:wicket_caught', [
                `In the air and taken! ${fielder} makes no mistake and ${batter} has to go.`,
                `Big wicket for ${bowler}! Safe hands from ${fielder} to end ${batter}'s stay.`,
                isEdge
                  ? `Edged and gone! ${bowler} draws the false stroke with a smart ${delText}, caught by ${fielder}.`
                  : `Skied straight to ${fielder}! Huge breakthrough as ${batTeam} slip to ${ctx.runs} for ${ctx.wickets}.`,
              ]);
        const suffix = isCollapse
          ? lang === 'hi'
            ? ' यह पारी का बड़ा झटका है।'
            : ' That puts real pressure on the batting order.'
          : '';
        return this.makeLine(lang, 'wicket', `${text}${suffix}`, 1, 'climactic');
      }

      // LBW
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:wicket_lbw', [
              `अंपायर की उंगली उठी! ${batter} एलबीडब्ल्यू आउट। ${bowler} की सटीक ${delText} ने कमाल कर दिया।`,
              `पैड पर सीधे लगी गेंद और आउट! ${bowler} ने ${batter} को चकमा देकर बड़ी सफलता दिलाई।`,
            ])
          : this.pickTemplate('en:wicket_lbw', [
              `Up goes the finger! ${batter} is trapped LBW by ${bowler}'s pinpoint ${delText}.`,
              `Plumb in front! ${bowler} pins ${batter} on the crease for a huge wicket.`,
            ]);
      return this.makeLine(lang, 'wicket', text, 1, 'climactic');
    }

    // 3. NO-BALL / FREE HIT
    if (outcome.isNoBall) {
      const bonusPart = outcome.isSix
        ? lang === 'hi'
          ? ' और उस पर छक्का भी!'
          : ' — and it is smashed for six as well!'
        : outcome.isFour
          ? lang === 'hi'
            ? ' और चौका भी बटोर लिया!'
            : ' — and dispatched to the boundary for four!'
          : outcome.runs > 1
            ? lang === 'hi'
              ? ` कुल ${outcome.runs} रन जुड़े।`
              : ` ${outcome.runs} runs added in total.`
            : '';
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:noball', [
              `नो बॉल! ${bowler} का पैर लाइन से बाहर गया${bonusPart} अगली गेंद फ्री हिट होगी।`,
              `अतिरिक्त मौका बल्लेबाज के लिए — नो बॉल का इशारा${bonusPart} अब फ्री हिट आने वाली है।`,
            ])
          : this.pickTemplate('en:noball', [
              `No ball called! ${bowler} oversteps${bonusPart} Free hit coming up next.`,
              `Big error from ${bowler}, that is a no ball${bonusPart} A free hit awaits ${batter}.`,
            ]);
      return this.makeLine(lang, 'noball', text, outcome.isSix || outcome.isFour ? 2 : 3, 'excited');
    }

    // 4. WIDE
    if (outcome.isWide) {
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:wide', [
              `वाइड गेंद! ${bowler} ने लाइन से बाहर गेंद डाली, अतिरिक्त रन ${batTeam} के खाते में।`,
              `अंपायर ने दोनों हाथ फैलाए — वाइड बॉल। दबाव में दिशा भटक गए ${bowler}।`,
              isCloseFinish
                ? `इस नाज़ुक मोड़ पर वाइड! ${bowler} को लाइन पर नियंत्रण रखना होगा।`
                : `ऑफ स्टंप के काफी बाहर, आसान वाइड। फिर से गेंद फेंकनी होगी।`,
            ])
          : this.pickTemplate('en:wide', [
              `Wide ball! ${bowler} drifts outside the line, one extra run to ${batTeam}.`,
              `Arms stretched wide from the umpire. ${bowler} will have to reload.`,
              isCloseFinish
                ? `A costly wide at this stage of the chase! Extra pressure on ${bowler}.`
                : `Too far outside the tramline, easy call for a wide.`,
            ]);
      return this.makeLine(lang, 'wide', text, 5, 'calm');
    }

    // 5. SIX
    if (outcome.isSix) {
      const dist = Math.round(Math.max(66, outcome.distanceM || 78));
      const base =
        lang === 'hi'
          ? this.pickTemplate('hi:six', [
              `शानदार छक्का! ${batter} ने ${bowler} की ${delText} को ${dist} मीटर दूर दर्शकों के बीच भेज दिया।`,
              `गेंद सीधी बाउंड्री के बाहर! क्या दमदार ${shotText} लगाया है ${batter} ने!`,
              `बल्ले से निकलते ही छह! ${dist} मीटर लंबा छक्का, स्टेडियम में ज़बरदस्त शोर।`,
              ctx.previousBallWasBoundary
                ? `लगातार दूसरी बाउंड्री! ${batter} बिल्कुल लय में हैं, इस बार ${shotText} पर छह रन।`
                : `ऊँचा और बहुत लंबा! ${bowler} की ${delText} पर ${batter} का करारा जवाब।`,
            ])
          : this.pickTemplate('en:six', [
              `Massive six! ${batter} sends that ${delText} soaring ${dist} meters into the stands.`,
              `Dispatched cleanly over the rope! What a ${shotText} from ${batter}.`,
              `That went a long way! ${dist} meters off the middle of the bat.`,
              ctx.previousBallWasBoundary
                ? `Back-to-back boundaries! ${batter} is taking ${bowler} apart here.`
                : `Launched into the crowd! ${batter} punishes the ${delText} for six.`,
            ]);
      const sit = isLastOver && req
        ? lang === 'hi'
          ? ` अब जीत के लिए ${req.ballsLeft} गेंदों में ${req.runsNeeded} रन चाहिए।`
          : ` Now just ${req.runsNeeded} needed from ${req.ballsLeft} balls.`
        : '';
      return this.makeLine(lang, 'six', `${base}${sit}`, 2, 'climactic');
    }

    // 6. FOUR
    if (outcome.isFour) {
      const base =
        lang === 'hi'
          ? this.pickTemplate('hi:four', [
              `शानदार चौका! ${batter} का बेहतरीन ${shotText}, गेंद तेज़ी से बाउंड्री पार कर गई।`,
              isPowerful
                ? `करारा प्रहार! ${shotText} में कमाल की टाइमिंग, फील्डर के पास कोई मौका नहीं था।`
                : `गैप में खूबसूरती से खेला गया ${shotText}। चार रन ${batTeam} के खाते में।`,
              isEdge
                ? `किस्मत का साथ! बल्ले का किनारा लेकर गेंद चौके के लिए चली गई।`
                : `क्या लाजवाब ${shotText} है! ${bowler} की ${delText} पर चार रन बटोरे।`,
              ctx.previousBallWasBoundary
                ? `एक और बाउंड्री! ${batter} आज शानदार फॉर्म में नज़र आ रहे हैं।`
                : `तेज़ आउटफील्ड का पूरा फायदा उठाया, गेंद सीधे सीमा रेखा के पार।`,
            ])
          : this.pickTemplate('en:four', [
              `Cracking four! ${batter} threads the ${shotText} cleanly to the boundary.`,
              isPowerful
                ? `Timed to perfection! That ${shotText} raced across the turf for four.`
                : `Found the gap beautifully! Four more runs for ${batTeam}.`,
              isEdge
                ? `Thick edge away from the fielders and it runs away for four! Fortuitous for ${batter}.`
                : `Superb ${shotText} off the ${delText}! No chance for the chasing fielder.`,
              ctx.previousBallWasBoundary
                ? `Another boundary! ${batter} is finding the rope with real ease now.`
                : `Fast outfield does the rest, racing away for four runs.`,
            ]);
      return this.makeLine(lang, 'four', base, 2, 'excited');
    }

    // 7. NEAR BOUNDARY / FIELDING SAVE (1, 2, or 3 runs deep in outfield)
    if (isNearBoundary && outcome.runs > 0) {
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:fielding_save', [
              `बाउंड्री के बिल्कुल करीब शानदार बचाव! सिर्फ ${outcome.runs} रन मिले, बेहतरीन फील्डिंग।`,
              `गेंद लगभग चौके तक पहुँच गई थी लेकिन डीप में तेज़ डाइव लगाकर ${outcome.runs === 3 ? 'एक' : outcome.runs === 2 ? 'दो' : 'तीन'} रन बचा लिए।`,
            ])
          : this.pickTemplate('en:fielding_save', [
              `Superb save right near the rope! They limit ${batter} to ${outcome.runs} ${outcome.runs === 1 ? 'run' : 'runs'}.`,
              `Inches away from the boundary, brilliant chase keeps it down to ${outcome.runs}.`,
            ]);
      return this.makeLine(lang, 'fielding_save', text, 3, 'excited');
    }

    // 8. TRIPLE
    if (outcome.runs === 3) {
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:three', [
              `शानदार दौड़ विकेटों के बीच! ${batter} ने तीन रन पूरे किए, बेहतरीन रनिंग।`,
              `गैप में लंबा ${shotText} और आसानी से तीन रन मिल गए। स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
            ])
          : this.pickTemplate('en:three', [
              `Excellent running between the wickets! They push hard and take three runs.`,
              `Placed deep into the gap off a crisp ${shotText} — three valuable runs.`,
            ]);
      return this.makeLine(lang, 'runs', text, 5, 'focused');
    }

    // 9. DOUBLE
    if (outcome.runs === 2) {
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:two', [
              `बढ़िया दो रन! ${shotText} को खाली हिस्से में खेला और तेज़ी से वापसी की।`,
              `अच्छी रनिंग, ${bowler} की ${delText} पर आसानी से दो रन पूरे किए।`,
              isEarly || isLate
                ? `टाइमिंग थोड़ी ${isEarly ? 'जल्दी' : 'देर से'} रही, फिर भी दो रन बटोर लिए।`
                : `तेज़ दौड़ के साथ स्कोर बोर्ड चलता हुआ, दो रन जुड़े।`,
            ])
          : this.pickTemplate('en:two', [
              `Two runs taken comfortably! Well placed off the ${shotText}.`,
              `Good hustle between the wickets to convert that ${delText} into a pair.`,
              isEarly || isLate
                ? `Slightly ${isEarly ? 'early' : 'late'} on the shot, yet still picks up two.`
                : `Smart placement into the outfield keeps the scoreboard ticking with two.`,
            ]);
      return this.makeLine(lang, 'runs', text, 5, 'calm');
    }

    // 10. SINGLE
    if (outcome.runs === 1) {
      const timingTagHi = isEdge
        ? 'किस्मत से किनारा लगा और '
        : isEarly
          ? 'थोड़ा जल्दी खेला लेकिन '
          : isLate
            ? 'थोड़ा देर से खेला फिर भी '
            : '';
      const timingTagEn = isEdge
        ? 'Outside edge, '
        : isEarly
          ? 'Slightly early, '
          : isLate
            ? 'Played late, '
            : '';
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:one', [
              `${timingTagHi}${batter} ने एक रन लेकर स्ट्राइक रोटेट की।`,
              `सिंगल! ${bowler} की ${delText} को आसानी से दिशा दिखाई।`,
              isCloseFinish && req
                ? `एक रन लिया — अब ${req.ballsLeft} गेंदों में ${req.runsNeeded} रन बाकी हैं।`
                : `समझदारी भरी बल्लेबाजी, सिंगल के साथ स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
            ])
          : this.pickTemplate('en:one', [
              `${timingTagEn}${batter} works a tidy single to rotate the strike.`,
              `One run added off the ${delText}. Easy rotation for ${batTeam}.`,
              isCloseFinish && req
                ? `Just a single — ${req.runsNeeded} needed from ${req.ballsLeft} balls now.`
                : `Sensible batting, nudged into space for a quick single.`,
            ]);
      return this.makeLine(lang, 'runs', text, 5, 'calm');
    }

    // 11. DOT BALL / DEFENSIVE / BEATEN / MISSED
    if (outcome.contactResult === 'MISS' || outcome.timing === 'MISSED') {
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:beaten', [
              `शानदार गेंद! ${bowler} की ${delText} ने ${batter} को पूरी तरह चकमा दिया।`,
              isEarly
                ? `बहुत जल्दी शॉट खेल बैठे ${batter}, गेंद सीधे विकेटकीपर के दस्तानों में।`
                : isLate
                  ? `बल्ला थोड़ा देर से आया, ${bowler} की तेज़ ${delText} निकल गई।`
                  : `बीट हुए बल्लेबाज! ${bowler} बेहतरीन लाइन और लेंथ पर गेंदबाजी कर रहे हैं।`,
              ctx.consecutiveDots >= 2
                ? `लगातार डॉट गेंदें! ${batter} पर अब दबाव साफ दिखाई दे रहा है।`
                : `कोई रन नहीं, ${bowler} का दमदार ओवर जारी।`,
            ])
          : this.pickTemplate('en:beaten', [
              `Beaten! ${bowler} deceives ${batter} completely with a sharp ${delText}.`,
              isEarly
                ? `Swung too early and missed! Cleanly collected behind the stumps.`
                : isLate
                  ? `Late on the stroke — that ${delText} zipped straight past the bat.`
                  : `Play and a miss! ${bowler} is asking serious questions here.`,
              ctx.consecutiveDots >= 2
                ? `Building real pressure now with consecutive dot balls!`
                : `No run. Superb discipline from ${bowler}.`,
            ]);
      return this.makeLine(lang, 'beaten', text, 5, 'focused');
    }

    if (isDefensive) {
      const text =
        lang === 'hi'
          ? this.pickTemplate('hi:defense', [
              `मज़बूत रक्षात्मक शॉट! ${batter} ने ${bowler} की ${delText} का सम्मान किया।`,
              `सीधे बल्ले से सुरक्षित खेला, कोई रन नहीं।`,
              ctx.maxOvers >= 45
                ? `वनडे क्रिकेट में ज़रूरी संयम, गेंद को शांति से रोका।`
                : `अच्छी लेंथ की गेंद थी, ${batter} ने आसानी से डिफेंड किया।`,
            ])
          : this.pickTemplate('en:defense', [
              `Solid defense from ${batter}, showing full respect to that ${delText}.`,
              `Straight bat, dead weight behind it. No run.`,
              ctx.maxOvers >= 45
                ? `Patient ODI batting, absorbing the spell cleanly.`
                : `Good line from ${bowler} and ${batter} blocks it safely.`,
            ]);
      return this.makeLine(lang, 'dot', text, 5, 'calm');
    }

    const dotText =
      lang === 'hi'
        ? this.pickTemplate('hi:dot', [
            `डॉट गेंद! फील्डर ने तेज़ी से रोककर कोई रन नहीं दिया।`,
            ctx.consecutiveDots >= 2
              ? `लगातार दबाव बना रहे हैं ${bowler}, एक और डॉट बॉल। रन रेट ${crr.toFixed(1)}।`
              : `${bowler} की कसी हुई ${delText}, सीधा फील्डर के हाथ में।`,
            isEdge
              ? `हल्का किनारा लगा लेकिन सुरक्षित गिरी, कोई रन नहीं।`
              : `रन नहीं मिला, ${batTeam} का स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
          ])
        : this.pickTemplate('en:dot', [
            `Dot ball! Tightly stopped inside the ring, no run taken.`,
            ctx.consecutiveDots >= 2
              ? `Pressure mounting with another dot ball from ${bowler}! Run rate is ${crr.toFixed(1)}.`
              : `Accurate ${delText} from ${bowler}, pushed straight to the fielder.`,
            isEdge
              ? `Soft edge falls well short — stays a dot ball.`
              : `No run there. ${batTeam} remain on ${ctx.runs} for ${ctx.wickets}.`,
          ]);
    return this.makeLine(lang, isEdge ? 'edge' : 'dot', dotText, 5, 'calm');
  }

  public generateSituationLine(
    ctx: CommentaryMatchContext,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine | null {
    const req = getRequiredInfo(ctx);
    const batTeam = this.langManager.getTeamDisplayName(ctx.battingTeam, lang);

    if (ctx.isSuperOver && req && req.runsNeeded > 0) {
      const text =
        lang === 'hi'
          ? `सुपर ओवर का रोमांच! ${batTeam} को आखिरी ${req.ballsLeft} गेंदों में जीत के लिए ${req.runsNeeded} रन चाहिए।`
          : `Super Over drama! ${batTeam} need ${req.runsNeeded} runs from ${req.ballsLeft} balls.`;
      return this.makeLine(lang, 'last_over', text, 4, 'climactic');
    }

    if (req && req.runsNeeded > 0 && req.ballsLeft > 0) {
      // Exact broadcast-style final-overs line matching user prompt spirit
      if (req.ballsLeft === 12) {
        const text =
          lang === 'hi'
            ? `मुकाबला अब काफी रोमांचक हो गया है। बल्लेबाजी टीम को आखिरी दो ओवरों में ${req.runsNeeded} रन चाहिए।`
            : `Things are getting interesting here. The batting side needs ${req.runsNeeded} from the final two overs.`;
        return this.makeLine(lang, 'situation', text, 4, 'excited');
      }

      if (req.ballsLeft === 6) {
        const text =
          lang === 'hi'
            ? `आखिरी ओवर की घड़ी! जीत के लिए ${batTeam} को 6 गेंदों में ${req.runsNeeded} रन चाहिए।`
            : `Final over thriller! ${batTeam} need ${req.runsNeeded} runs off the last 6 balls.`;
        return this.makeLine(lang, 'last_over', text, 4, 'climactic');
      }

      if (req.rrr >= 12) {
        const text =
          lang === 'hi'
            ? `आवश्यक रन रेट अब ${req.rrr.toFixed(1)} तक पहुँच गया है। ${batTeam} को ${req.ballsLeft} गेंदों में ${req.runsNeeded} रन चाहिए।`
            : `The required rate has climbed to ${req.rrr.toFixed(1)}. ${batTeam} need ${req.runsNeeded} off ${req.ballsLeft} balls.`;
        return this.makeLine(lang, 'run_chase', text, 4, 'excited');
      }

      const text =
        lang === 'hi'
          ? `${batTeam} को जीत के लिए ${req.ballsLeft} गेंदों में ${req.runsNeeded} रन चाहिए, आवश्यक रन रेट ${req.rrr.toFixed(1)}।`
          : `${batTeam} need ${req.runsNeeded} from ${req.ballsLeft} balls at a required rate of ${req.rrr.toFixed(1)}.`;
      return this.makeLine(lang, 'run_chase', text, 4, 'focused');
    }

    const crr = safeRate(ctx.runs, ctx.legalBalls);
    if (ctx.legalBalls >= 12 && crr >= 10) {
      const text =
        lang === 'hi'
          ? `तेज़ रफ्तार बल्लेबाजी! ${batTeam} का रन रेट ${crr.toFixed(1)} है और स्कोर ${ctx.runs} पर ${ctx.wickets}।`
          : `Relentless scoring! ${batTeam} are flying at ${crr.toFixed(1)} an over on ${ctx.runs} for ${ctx.wickets}.`;
      return this.makeLine(lang, 'situation', text, 4, 'excited');
    }

    if (ctx.legalBalls >= 12 && crr <= 5.2 && ctx.maxOvers <= 20) {
      const text =
        lang === 'hi'
          ? `कम स्कोर वाला कड़ा मुकाबला! गेंदबाजों ने रन रेट को ${crr.toFixed(1)} पर रोक रखा है।`
          : `Low-scoring tug of war here! The bowlers have kept the rate down to ${crr.toFixed(1)}.`;
      return this.makeLine(lang, 'situation', text, 4, 'focused');
    }

    return null;
  }

  public generateOverComplete(
    overNumber: number,
    overRuns: number,
    overWickets: number,
    bowlerName: string,
    nextBowlerName: string,
    ctx: CommentaryMatchContext,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    const batTeam = this.langManager.getTeamDisplayName(ctx.battingTeam, lang);
    const req = getRequiredInfo(ctx);
    const crr = safeRate(ctx.runs, ctx.legalBalls);

    let text: string;
    if (lang === 'hi') {
      const overTail =
        overWickets > 0
          ? ` इस ओवर में ${overRuns} रन आए और ${overWickets} विकेट भी गिरे।`
          : ` इस ओवर से कुल ${overRuns} रन आए।`;
      const chaseTail =
        req && req.runsNeeded > 0
          ? ` जीत के लिए ${req.ballsLeft} गेंदों में ${req.runsNeeded} रन बाकी हैं।`
          : ` रन रेट ${crr.toFixed(1)} है।`;
      const nextTail = nextBowlerName ? ` अब ${nextBowlerName} गेंदबाजी संभालेंगे।` : '';
      text = `${overNumber} ओवर समाप्त, ${batTeam} का स्कोर ${ctx.runs} पर ${ctx.wickets}।${overTail}${chaseTail}${nextTail}`;
    } else {
      const overTail =
        overWickets > 0
          ? ` ${overRuns} runs and ${overWickets} ${overWickets === 1 ? 'wicket' : 'wickets'} from ${bowlerName}.`
          : ` ${overRuns} runs from ${bowlerName}'s over.`;
      const chaseTail =
        req && req.runsNeeded > 0
          ? ` ${req.runsNeeded} needed from ${req.ballsLeft} balls.`
          : ` Run rate sits at ${crr.toFixed(1)}.`;
      const nextTail = nextBowlerName ? ` ${nextBowlerName} comes into the attack.` : '';
      text = `End of over ${overNumber}, ${batTeam} are ${ctx.runs} for ${ctx.wickets}.${overTail}${chaseTail}${nextTail}`;
    }
    return this.makeLine(lang, 'over_complete', text, 4, req && req.ballsLeft <= 12 ? 'excited' : 'focused');
  }

  public generatePowerplayEvent(
    started: boolean,
    oversLimit: number,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    const text = started
      ? lang === 'hi'
        ? `पावरप्ले शुरू! शुरुआती ${oversLimit} ओवरों में फील्डिंग पाबंदी का पूरा फायदा उठाना चाहेगी बल्लेबाजी टीम।`
        : `Powerplay underway! Only two fielders outside the circle for the opening ${oversLimit} overs.`
      : lang === 'hi'
        ? `पावरप्ले समाप्त हुआ। अब बाउंड्री पर अतिरिक्त फील्डर तैनात किए जा सकते हैं।`
        : `That marks the end of the powerplay. The fielding side can now spread men to the boundary.`;
    return this.makeLine(lang, started ? 'powerplay_start' : 'powerplay_end', text, 4, 'focused');
  }

  public generateMilestone(
    type: 'fifty' | 'century' | 'partnership',
    name: string,
    runs: number,
    balls: number,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    if (type === 'century') {
      const text =
        lang === 'hi'
          ? `ऐतिहासिक शतक! ${name} ने सिर्फ ${balls} गेंदों में ${runs} रन पूरे किए। पूरा स्टेडियम खड़े होकर तालियाँ बजा रहा है!`
          : `A magnificent century! ${name} brings up a hundred off just ${balls} balls — stand up and applaud!`;
      return this.makeLine(lang, 'century', text, 1, 'climactic');
    }
    if (type === 'fifty') {
      const text =
        lang === 'hi'
          ? `शानदार अर्धशतक! ${name} ने ${balls} गेंदों में ${runs} रन पूरे किए, बेहतरीन पारी।`
          : `Half-century for ${name}! Reaches ${runs} off ${balls} balls with real authority.`;
      return this.makeLine(lang, 'fifty', text, 2, 'excited');
    }
    const text =
      lang === 'hi'
        ? `साझेदारी के ${runs} रन पूरे! दोनों बल्लेबाजों ने ${balls} गेंदों में शानदार तालमेल दिखाया है।`
        : `That brings up the ${runs}-run partnership off ${balls} balls! A vital stand in the middle.`;
    return this.makeLine(lang, 'partnership', text, 4, 'excited');
  }

  public generateNewBatter(
    batterName: string,
    ctx: CommentaryMatchContext,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    const text =
      lang === 'hi'
        ? `अब क्रीज़ पर नए बल्लेबाज ${batterName} आए हैं। ${formatOverShort(ctx.legalBalls)} ओवर में स्कोर ${ctx.runs} पर ${ctx.wickets}।`
        : `${batterName} walks out to the middle with the score on ${ctx.runs} for ${ctx.wickets}.`;
    return this.makeLine(lang, 'new_batter', text, 4, 'focused');
  }

  public generateCollapseWarning(
    wicketsDropped: number,
    ctx: CommentaryMatchContext,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    const batTeam = this.langManager.getTeamDisplayName(ctx.battingTeam, lang);
    const text =
      lang === 'hi'
        ? `लगातार दबाव! पिछली कुछ गेंदों में ${wicketsDropped} विकेट गिर चुके हैं। ${batTeam} मुश्किल में है।`
        : `Mini collapse here! ${batTeam} have lost ${wicketsDropped} wickets quickly and need calm heads now.`;
    return this.makeLine(lang, 'collapse', text, 1, 'excited');
  }

  public generateToss(
    winnerTeam: string,
    decision: 'bat' | 'bowl',
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    const winner = this.langManager.getTeamDisplayName(winnerTeam, lang);
    const text =
      lang === 'hi'
        ? `${winner} ने टॉस जीता है और पहले ${decision === 'bat' ? 'बल्लेबाजी' : 'गेंदबाजी'} करने का फैसला किया है।`
        : `${winner} have won the toss and elected to ${decision} first.`;
    return this.makeLine(lang, 'toss', text, 4, 'focused');
  }

  public generateInningsStart(
    inningsNum: 1 | 2,
    battingTeam: string,
    overs: number,
    targetRuns: number | null,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    const batTeam = this.langManager.getTeamDisplayName(battingTeam, lang);
    const formatLbl = this.langManager.getFormatLabel(overs, lang);
    const text =
      inningsNum === 2 && targetRuns !== null
        ? lang === 'hi'
          ? `दूसरी पारी शुरू! ${batTeam} को इस ${formatLbl} मुकाबले में जीत के लिए ${targetRuns} रन का लक्ष्य मिला है।`
          : `Second innings underway! ${batTeam} need ${targetRuns} runs to win this ${formatLbl}.`
        : lang === 'hi'
          ? `इस ${formatLbl} मुकाबले में पहली पारी की शुरुआत! ${batTeam} के सलामी बल्लेबाज तैयार हैं।`
          : `We are ready for the ${formatLbl}! ${batTeam}'s openers are taking guard.`;
    return this.makeLine(lang, 'innings_start', text, 4, 'focused');
  }

  public generateMatchEnd(
    winnerTeam: string | null,
    isTie: boolean,
    summaryDetail: string,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    if (isTie) {
      const text =
        lang === 'hi'
          ? `क्या अविश्वसनीय मुकाबला! दोनों टीमों का स्कोर बराबर, यह मैच टाई रहा है!`
          : `What an extraordinary contest! Scores are level — the match ends in a thrilling tie!`;
      return this.makeLine(lang, 'match_end', text, 1, 'climactic');
    }
    const winner = winnerTeam ? this.langManager.getTeamDisplayName(winnerTeam, lang) : '';
    const text =
      lang === 'hi'
        ? `मैच समाप्त! ${winner} ने यह शानदार जीत दर्ज की है। बेहतरीन क्रिकेट का प्रदर्शन रहा।`
        : `That concludes the match! ${winner} claim a well-earned victory. ${summaryDetail}`;
    return this.makeLine(lang, 'match_end', text, 1, 'climactic');
  }

  /**
   * Optional templates reserved strictly for genuine future fielding/run-out engine triggers.
   * Never invoked unless the match engine actually reports the event.
   */
  public generateFieldingMoment(
    kind: 'dropped_catch' | 'run_out' | 'direct_hit' | 'misfield',
    fielderName: string,
    lang: ActiveSpeechLanguage
  ): GeneratedCommentaryLine {
    if (kind === 'dropped_catch') {
      const text =
        lang === 'hi'
          ? `ओह, कैच छूट गया! ${fielderName} से बड़ी चूक, बल्लेबाज को जीवनदान मिला।`
          : `Oh no, dropped! ${fielderName} spills the chance and gives the batter a huge lifeline.`;
      return this.makeLine(lang, 'fielding_save', text, 3, 'excited');
    }
    if (kind === 'run_out') {
      const text =
        lang === 'hi'
          ? `रन आउट! ${fielderName} के शानदार थ्रो ने बल्लेबाज की पारी खत्म कर दी।`
          : `Run out! A razor-sharp throw from ${fielderName} catches the batter short of the crease.`;
      return this.makeLine(lang, 'wicket', text, 1, 'climactic');
    }
    if (kind === 'direct_hit') {
      const text =
        lang === 'hi'
          ? `सीधा निशाना! ${fielderName} का लाजवाब थ्रो सीधे स्टंप्स पर लगा।`
          : `Direct hit from ${fielderName}! Brilliant piece of athleticism in the field.`;
      return this.makeLine(lang, 'fielding_save', text, 3, 'excited');
    }
    const text =
      lang === 'hi'
        ? `मिसफील्ड! ${fielderName} से गेंद फिसल गई और अतिरिक्त रन चले गए।`
        : `Rare misfield from ${fielderName}, letting a clean chance slip through.`;
    return this.makeLine(lang, 'fielding_save', text, 3, 'focused');
  }

  /**
   * Generates a natural 1..4 turn broadcast conversation between Nitin ('lead')
   * and Jocelyn ('analyst') for a delivery, avoiding repetitive score/name loops
   * and weaving in tactical follow-ups, agreements, and disagreements.
   */
  public generateConversationalBallDialogue(params: {
    outcome: ShotOutcome;
    delivery: DeliverySpec | null;
    ctx: CommentaryMatchContext;
    lang: ActiveSpeechLanguage;
    decision: CommentaryDecision;
    speakerSequence: CommentarySpeaker[];
    includeScore: boolean;
    useStrikerName: boolean;
    useBowlerName: boolean;
    recentStems?: ReadonlyArray<string>;
  }): GeneratedDialogueTurn[] {
    const {
      outcome,
      delivery,
      ctx,
      lang,
      decision,
      speakerSequence,
      includeScore,
      useStrikerName,
      useBowlerName,
    } = params;

    const baseLine = this.generateBallCommentary(outcome, delivery, ctx, lang);
    const batterRef = useStrikerName
      ? ctx.strikerName
      : lang === 'hi'
        ? 'बल्लेबाज'
        : 'the batter';
    const bowlerRef = useBowlerName
      ? ctx.bowlerName
      : lang === 'hi'
        ? 'गेंदबाज'
        : ctx.bowlerStyle === 'spin'
          ? 'the spinner'
          : 'the seamer';
    const delText = describeDelivery(delivery, lang);
    const emotion: GeneratedDialogueTurn['emotion'] =
      decision.tone === 'climactic'
        ? 'climactic'
        : decision.tone === 'excited'
          ? 'excited'
          : decision.tone === 'focused'
            ? 'focused'
            : 'calm';

    // If Jocelyn opens spontaneously on a tactical dot/beaten delivery
    if (speakerSequence.length === 1 && speakerSequence[0] === 'analyst') {
      const analystLine = this.buildAnalystObservation({
        outcome,
        delivery,
        ctx,
        lang,
        topic: decision.topic,
        batterRef,
        bowlerRef,
      });
      return [{ speaker: 'analyst', text: analystLine, emotion: 'focused', delayMs: 0 }];
    }

    const leadText = this.trimRedundantScore(baseLine.text, includeScore, lang);
    const turns: GeneratedDialogueTurn[] = [
      {
        speaker: speakerSequence[0] ?? 'lead',
        text: leadText,
        emotion,
        delayMs: 0,
      },
    ];

    if (speakerSequence.length >= 2) {
      const secondSpeaker = speakerSequence[1];
      const secondText =
        secondSpeaker === 'analyst'
          ? this.buildAnalystReactionToBall({
              outcome,
              delivery,
              ctx,
              lang,
              style: decision.conversationStyle,
              batterRef,
              bowlerRef,
              delText,
            })
          : this.buildLeadPickup({ ctx, lang, batterRef, bowlerRef });
      turns.push({
        speaker: secondSpeaker,
        text: secondText,
        emotion: decision.tone === 'climactic' ? 'excited' : 'focused',
        delayMs: 320,
      });
    }

    if (speakerSequence.length >= 3) {
      const thirdSpeaker = speakerSequence[2];
      const thirdText =
        thirdSpeaker === 'lead'
          ? this.buildLeadReplyToDisagreementOrExtension({
              outcome,
              ctx,
              lang,
              style: decision.conversationStyle,
              includeScore,
            })
          : this.buildAnalystSecondObservation({ ctx, lang, bowlerRef });
      turns.push({
        speaker: thirdSpeaker,
        text: thirdText,
        emotion: 'focused',
        delayMs: 340,
      });
    }

    if (speakerSequence.length >= 4) {
      const fourthSpeaker = speakerSequence[3];
      const fourthText =
        fourthSpeaker === 'analyst'
          ? this.buildAnalystSecondObservation({ ctx, lang, bowlerRef })
          : this.buildLeadPickup({ ctx, lang, batterRef, bowlerRef });
      turns.push({
        speaker: fourthSpeaker,
        text: fourthText,
        emotion: 'calm',
        delayMs: 320,
      });
    }

    return turns;
  }

  /**
   * Generates multi-turn tactical, general cricket, between-ball, and special-event
   * conversations grounded strictly in verified MatchContext values.
   */
  public generateConversationalTopicDialogue(params: {
    topic: TopicCategory;
    ctx: CommentaryMatchContext | null;
    lang: ActiveSpeechLanguage;
    decision: CommentaryDecision;
    speakerSequence: CommentarySpeaker[];
    includeScore: boolean;
    extra?: {
      batterName?: string;
      bowlerName?: string;
      nextBowlerName?: string;
      overNumber?: number;
      overRuns?: number;
      overWickets?: number;
      powerplayLimit?: number;
      winnerTeam?: string | null;
      isTie?: boolean;
      summaryDetail?: string;
      tossDecision?: 'bat' | 'bowl';
    };
  }): GeneratedDialogueTurn[] {
    const { topic, ctx, lang, decision, speakerSequence, includeScore, extra } = params;
    const emotion: GeneratedDialogueTurn['emotion'] =
      decision.tone === 'climactic'
        ? 'climactic'
        : decision.tone === 'excited'
          ? 'excited'
          : decision.tone === 'focused'
            ? 'focused'
            : 'calm';

    const script = this.pickTopicExchange({
      topic,
      ctx,
      lang,
      style: decision.conversationStyle,
      includeScore,
      extra,
    });

    const turns: GeneratedDialogueTurn[] = [];
    for (let i = 0; i < speakerSequence.length; i += 1) {
      const speaker = speakerSequence[i];
      const chosenText =
        script[i] ??
        (speaker === 'analyst'
          ? this.buildGenericAnalystBackup(ctx, lang)
          : this.buildGenericLeadBackup(ctx, lang));
      turns.push({
        speaker,
        text: chosenText,
        emotion: i === 0 ? emotion : 'focused',
        delayMs: i > 0 ? 330 : 0,
      });
    }
    return turns;
  }

  private trimRedundantScore(
    text: string,
    includeScore: boolean,
    lang: ActiveSpeechLanguage
  ): string {
    if (includeScore) return text;
    if (lang === 'en') {
      return text
        .replace(/\s*[A-Za-z .]+ (?:now |are |remain on |slip to )?\d+\s+for\s+\d+\.?/gi, '.')
        .replace(/\.\.+/g, '.')
        .trim();
    }
    return text.trim();
  }

  private buildAnalystObservation(params: {
    outcome: ShotOutcome;
    delivery: DeliverySpec | null;
    ctx: CommentaryMatchContext;
    lang: ActiveSpeechLanguage;
    topic: TopicCategory;
    batterRef: string;
    bowlerRef: string;
  }): string {
    const { outcome, delivery, ctx, lang, batterRef, bowlerRef } = params;
    const crr = ctx.currentRunRate ?? safeRate(ctx.runs, ctx.legalBalls);

    if (lang === 'hi') {
      if (ctx.consecutiveDots >= 3) {
        return this.pickTemplate('hi:analyst_dot_obs', [
          `${bowlerRef} लगातार एक ही चैनल में गेंदबाजी कर रहे हैं, जिससे ${batterRef} पर दबाव बढ़ रहा है।`,
          `लगातार डॉट गेंदें खेल का रुख बदलती हैं — अब बल्लेबाज को कुछ अलग सोचना होगा।`,
        ]);
      }
      if (delivery?.style === 'spin') {
        return this.pickTemplate('hi:analyst_spin_obs', [
          `रफ़्तार में हल्का बदलाव करके ${bowlerRef} ने बल्लेबाज को क्रीज़ पर रोक रखा है।`,
          `स्पिन को थोड़ा हवा देकर बल्लेबाज के पैर परखना एक समझदारी भरी रणनीति है।`,
        ]);
      }
      return this.pickTemplate('hi:analyst_gen_obs', [
        `यहाँ रन रेट ${crr.toFixed(1)} के आसपास है, दोनों छोर से अनुशासन साफ दिख रहा है।`,
        `${batterRef} अभी जल्दबाज़ी नहीं कर रहे, सही गेंद का इंतज़ार कर रहे हैं।`,
      ]);
    }

    if (ctx.consecutiveDots >= 3) {
      return this.pickTemplate('en:analyst_dot_obs', [
        `${bowlerRef} is refusing to offer any width here, and you can feel ${batterRef} getting a little restless.`,
        `That's ${ctx.consecutiveDots} dots in a row now — subtle squeeze, and the captain doesn't even need to chase wickets.`,
      ]);
    }
    if (outcome.contactResult === 'EDGE' || outcome.contactResult === 'MISS') {
      return this.pickTemplate('en:analyst_beat_obs', [
        `Look at the seam position from ${bowlerRef} — just enough movement off the surface to keep ${batterRef} guessing.`,
        `He's playing slightly away from his body there, and that's the exact window ${bowlerRef} is hunting.`,
      ]);
    }
    if (delivery?.style === 'spin') {
      return this.pickTemplate('en:analyst_spin_obs', [
        `Nice subtle change of pace there — forcing ${batterRef} to manufacture all the power.`,
        `Dragging the length slightly shorter keeps both the sweep and the drive under control.`,
      ]);
    }
    return this.pickTemplate('en:analyst_gen_obs', [
      `Calm game management here — at ${crr.toFixed(1)} an over, neither side wants to blink first.`,
      `Notice how steady the batting base looks, waiting for the ball in their scoring arc rather than forcing it.`,
    ]);
  }

  private buildAnalystReactionToBall(params: {
    outcome: ShotOutcome;
    delivery: DeliverySpec | null;
    ctx: CommentaryMatchContext;
    lang: ActiveSpeechLanguage;
    style: string;
    batterRef: string;
    bowlerRef: string;
    delText: string;
  }): string {
    const { outcome, delivery, ctx, lang, style, batterRef, bowlerRef, delText } = params;

    if (lang === 'hi') {
      if (outcome.dismissal) {
        return this.pickTemplate('hi:analyst_wkt_react', [
          `बिल्कुल सही प्लान काम कर गया — ${bowlerRef} ने अपनी लाइन से बल्लेबाज को गलती करने पर मजबूर किया।`,
          `इसी मौके का इंतज़ार था। लगातार दबाव बनाने का फायदा आखिरकार विकेट के रूप में मिला।`,
        ]);
      }
      if (outcome.isSix || outcome.isFour) {
        return style === 'disagreement'
          ? `हाँ, शॉट शानदार था, लेकिन ${bowlerRef} की लेंथ थोड़ी ज्यादा ऊपर थी और वही चूक भारी पड़ी।`
          : `संतुलन कमाल का था! गेंद की लाइन में आकर बिल्कुल सीधा और साफ प्रहार किया।`;
      }
      return `यहाँ से ${bowlerRef} को थोड़ा और सटीक रहने की ज़रूरत है।`;
    }

    if (outcome.dismissal) {
      if (outcome.dismissal === 'BOWLED') {
        return this.pickTemplate('en:analyst_wkt_bowled', [
          `He set that up brilliantly — kept teasing outside off before tucking this ${delText} back into the stumps.`,
          `There was a slight gap between bat and pad, and ${bowlerRef} exploited it ruthlessly.`,
        ]);
      }
      if (outcome.dismissal === 'LBW') {
        return this.pickTemplate('en:analyst_wkt_lbw', [
          `He got caught deep in the crease there — never quite got forward enough to deal with the straighter line.`,
          `That's smart bowling, attacking the front pad when the batter expects width.`,
        ]);
      }
      return this.pickTemplate('en:analyst_wkt_caught', [
        `That shot was always risky against this line — didn't quite get to the pitch of it.`,
        `Brilliant setup from ${bowlerRef}; built just enough pressure to force the false stroke.`,
      ]);
    }

    if (style === 'disagreement' && (outcome.isSix || outcome.isFour)) {
      return this.pickTemplate('en:analyst_disagree_bnd', [
        `Credit the shot, sure, though I think the bowler actually helped him out by straying right into the arc.`,
        `Fair play for putting it away, Nitin, though from a bowling perspective that length needed another half-meter forward.`,
      ]);
    }

    if (outcome.isSix) {
      return this.pickTemplate('en:analyst_six_react', [
        `What's impressive is how still his head stayed — pure timing, didn't even overhit it.`,
        `Picked the length so early! Once he got his front foot clear, that was always travelling.`,
      ]);
    }

    if (outcome.isFour) {
      return this.pickTemplate('en:analyst_four_react', [
        `He didn't try to hit that too hard — just used the pace and pierced the gap cleanly.`,
        `Smart cricketing awareness, waiting until the ball arrived under his eyes before committing.`,
      ]);
    }

    if (ctx.consecutiveDots >= 3) {
      return this.pickTemplate('en:analyst_pressure_react', [
        `The squeeze is working — ${batterRef} hasn't found a single clean release shot in this mini-spell.`,
        `Look at ${bowlerRef}'s discipline: three straight dots and now the batter has to take a gamble.`,
      ]);
    }

    return delivery?.style === 'spin'
      ? `Good drift and subtle turn — making ${batterRef} earn every single run.`
      : `Solid channel bowling, keeping ${batterRef} honest without giving away width.`;
  }

  private buildLeadPickup(params: {
    ctx: CommentaryMatchContext;
    lang: ActiveSpeechLanguage;
    batterRef: string;
    bowlerRef: string;
  }): string {
    const { ctx, lang, bowlerRef } = params;
    if (lang === 'hi') {
      return `और अब देखना होगा कि ${bowlerRef} अगली गेंद पर क्या बदलाव लाते हैं।`;
    }
    if (ctx.fieldPreset === 'aggressive') {
      return this.pickTemplate('en:lead_pickup_agg', [
        `And with the ring up aggressively, there isn't much margin for error on either side.`,
        `Right, and you can sense the captain backing ${bowlerRef} with an attacking field set.`,
      ]);
    }
    return this.pickTemplate('en:lead_pickup_gen', [
      `And that brings an intriguing tactical battle right back to the next delivery.`,
      `Definitely — every ball feels like it's carrying extra weight in this spell.`,
    ]);
  }

  private buildLeadReplyToDisagreementOrExtension(params: {
    outcome: ShotOutcome;
    ctx: CommentaryMatchContext;
    lang: ActiveSpeechLanguage;
    style: string;
    includeScore: boolean;
  }): string {
    const { outcome, ctx, lang, style, includeScore } = params;
    if (lang === 'hi') {
      return `सही कहा जौसलिन, और यही इस मुकाबले को और दिलचस्प बना रहा है।`;
    }
    if (style === 'disagreement') {
      return this.pickTemplate('en:lead_reply_disagree', [
        `Fair point, Jocelyn — miss your spot by inches here and good batters punish it immediately.`,
        `True enough, though you still need the courage to commit to that stroke under pressure.`,
      ]);
    }
    if (outcome.dismissal && includeScore) {
      return `Huge moment in the context of the innings — ${ctx.battingTeam} now ${ctx.runs} for ${ctx.wickets}.`;
    }
    return this.pickTemplate('en:lead_reply_ext', [
      `And that's why this phase could shape the whole innings from here.`,
      `Spot on — let's see how the batting side responds over the next couple of balls.`,
    ]);
  }

  private buildAnalystSecondObservation(params: {
    ctx: CommentaryMatchContext;
    lang: ActiveSpeechLanguage;
    bowlerRef: string;
  }): string {
    const { ctx, lang, bowlerRef } = params;
    if (lang === 'hi') {
      return `${bowlerRef} अगर इसी लेंथ पर टिके रहे तो अगले ओवर में भी मौके बनेंगे।`;
    }
    if (ctx.runsNeeded !== null && ctx.runsNeeded > 0 && (ctx.ballsRemaining ?? 99) <= 18) {
      return `With ${ctx.runsNeeded} still needed off ${ctx.ballsRemaining} balls, every dot ball doubles the pressure.`;
    }
    return `If ${bowlerRef} holds that exact length, the fielding side stays right on top.`;
  }

  private buildGenericAnalystBackup(
    ctx: CommentaryMatchContext | null,
    lang: ActiveSpeechLanguage
  ): string {
    if (lang === 'hi') {
      return `रणनीतिक लिहाज़ से यह चरण दोनों टीमों के लिए बेहद अहम है।`;
    }
    if (ctx?.fieldPreset === 'defensive') {
      return `With protection pushed back to the rope, singles are there, so timing the big hit matters even more.`;
    }
    return `From a tactical standpoint, this next phase is going to tell us who controls the tempo.`;
  }

  private buildGenericLeadBackup(
    ctx: CommentaryMatchContext | null,
    lang: ActiveSpeechLanguage
  ): string {
    if (lang === 'hi') {
      return `मैच में हर ओवर के साथ रोमांच बढ़ता जा रहा है।`;
    }
    if (ctx && ctx.runsNeeded !== null && ctx.runsNeeded > 0) {
      return `Things are finely poised here with ${ctx.runsNeeded} needed from ${ctx.ballsRemaining ?? 0} balls.`;
    }
    return `Every delivery carries plenty of intrigue right now as both teams look for an opening.`;
  }

  private pickTopicExchange(params: {
    topic: TopicCategory;
    ctx: CommentaryMatchContext | null;
    lang: ActiveSpeechLanguage;
    style: string;
    includeScore: boolean;
    extra?: {
      batterName?: string;
      bowlerName?: string;
      nextBowlerName?: string;
      overNumber?: number;
      overRuns?: number;
      overWickets?: number;
      powerplayLimit?: number;
      winnerTeam?: string | null;
      isTie?: boolean;
      summaryDetail?: string;
      tossDecision?: 'bat' | 'bowl';
    };
  }): string[] {
    const { topic, ctx, lang, style, includeScore, extra } = params;
    const batTeam = ctx
      ? this.langManager.getTeamDisplayName(ctx.battingTeam, lang)
      : '';

    if (lang === 'hi') {
      if (topic === 'over_review' && ctx && extra?.overNumber) {
        const line = this.generateOverComplete(
          extra.overNumber,
          extra.overRuns ?? 0,
          extra.overWickets ?? 0,
          extra.bowlerName ?? ctx.bowlerName,
          extra.nextBowlerName ?? '',
          ctx,
          lang
        ).text;
        return [
          line,
          (extra.overRuns ?? 0) >= 11
            ? `गेंदबाजों को अब लाइन बदलनी होगी, वरना रन गति तेजी से आगे बढ़ जाएगी।`
            : `बेहतरीन नियंत्रण — ऐसे ही कसे हुए ओवर मैच का रुख पलटते हैं।`,
          `बिल्कुल, अगले ओवर की शुरुआत बहुत कुछ तय करेगी।`,
        ];
      }
      if (topic === 'chase_equation' && ctx && ctx.runsNeeded !== null) {
        return [
          `अब ${ctx.ballsRemaining ?? 0} गेंदों में ${ctx.runsNeeded} रन चाहिए और आवश्यक गति ${(ctx.requiredRunRate ?? 0).toFixed(1)} है।`,
          `यहाँ जोखिम और समझदारी के बीच सही संतुलन रखना सबसे बड़ी कुंजी होगी।`,
        ];
      }
      return [
        `${batTeam || 'बल्लेबाजी टीम'} इस समय संभलकर पारी आगे बढ़ा रही है।`,
        `सही कहा, बीच के ओवरों में स्ट्राइक रोटेट करना बेहद ज़रूरी होता है।`,
      ];
    }

    // ENGLISH rich multi-turn conversations
    switch (topic) {
      case 'bowler_spell': {
        if (!ctx) break;
        const fig = `${ctx.bowlerWickets ?? 0} for ${ctx.bowlerRunsConceded ?? 0}`;
        const spellRef = (ctx.bowlerOvers ?? '0.0') !== '0.0' ? ` (${fig} in ${ctx.bowlerOvers})` : '';
        if (style === 'disagreement') {
          return [
            `${ctx.bowlerName} is keeping it tight${spellRef} — looks like the batter may have to manufacture something risky soon.`,
            `I'm not sure he needs to force it yet, Nitin. Wait for one slightly full and ${ctx.strikerName} can still score cleanly.`,
            `True, patience pays off if the bowler strays even a fraction too straight.`,
          ];
        }
        return [
          `Looking closely at ${ctx.bowlerName}'s spell${spellRef} — that consistency on a good length is really asking questions.`,
          `And notice the discipline: varying the ${ctx.bowlerStyle === 'spin' ? 'flight and pace' : 'seam and pace'} just enough so the batter can't pre-meditate.`,
        ];
      }

      case 'batter_form': {
        if (!ctx) break;
        const sr = ctx.strikerStrikeRate ?? (ctx.strikerBalls > 0 ? Math.round((ctx.strikerRuns / ctx.strikerBalls) * 100) : 0);
        return [
          `${ctx.strikerName} is looking very assured out there now — ${ctx.strikerRuns} off ${ctx.strikerBalls} at a strike rate near ${Math.round(sr)}.`,
          `What stands out is how balanced he looks at the crease. He's picking length early and refusing to let ${ctx.bowlerName} settle.`,
          ctx.nonStrikerName
            ? `Plus ${ctx.nonStrikerName} (${ctx.nonStrikerRuns ?? 0}) at the other end is rotating strike smoothly to keep the rhythm alive.`
            : `That kind of clarity really lifts the whole dressing room.`,
        ];
      }

      case 'partnership': {
        if (!ctx) break;
        return [
          `This stand is quietly becoming the backbone of the innings — ${ctx.partnershipRuns} together off ${ctx.partnershipBalls} deliveries.`,
          `What's smart about ${ctx.strikerName} and ${ctx.nonStrikerName} is their strike rotation; they haven't let dot balls stack up.`,
          `Exactly. Once you deny the bowlers a quiet spell, the gaps naturally start opening up.`,
        ];
      }

      case 'chase_equation': {
        if (!ctx || ctx.runsNeeded === null) break;
        const rrr = (ctx.requiredRunRate ?? 0).toFixed(1);
        const balls = ctx.ballsRemaining ?? 0;
        if (style === 'disagreement') {
          return [
            `They need ${ctx.runsNeeded} from ${balls} balls now at ${rrr} an over — feels like it's time to target one boundary every few deliveries.`,
            `Possibly, though with ${Math.max(0, 10 - ctx.wickets)} wickets still in hand, keeping composure for one more over could set up a cleaner launch.`,
            `Fair call — panic turns tough chases into impossible ones.`,
          ];
        }
        return [
          `Let's check the equation: ${batTeam} need ${ctx.runsNeeded} off ${balls} deliveries, asking for ${rrr} an over.`,
          `It's still gettable if they protect wickets through this spell and cash in on anything slightly off line.`,
        ];
      }

      case 'final_overs': {
        if (!ctx) break;
        const balls = ctx.ballsRemaining ?? 0;
        if (ctx.runsNeeded !== null && ctx.runsNeeded > 0) {
          return [
            `Right down to the business end now — ${ctx.runsNeeded} needed from the final ${balls} deliveries!`,
            `This is pure nerve vs execution: yorkers and slower variations against clear-headed hitting.`,
            `Hold your breath — one clean strike or one crisp delivery swings this whole contest.`,
          ];
        }
        return [
          `Into the final stretch with ${balls} balls left in the innings — every boundary here feels like gold dust.`,
          `Expect the bowlers to go fuller and wider, forcing the batters to hit to the longer pockets.`,
        ];
      }

      case 'powerplay_tactics':
      case 'field_restrictions': {
        if (!ctx) break;
        const ppText = ctx.isPowerplay
          ? `Still inside the powerplay with only two out — ${batTeam} have space over the inner ring.`
          : `Now that the field has opened up, clearing the infield isn't automatic anymore.`;
        const analystText =
          ctx.fieldPreset === 'aggressive'
            ? `And with an attacking ring set, hitting straight or finding sharp angles becomes much more rewarding than slogging blindly.`
            : `Smart captaincy placing sweepers on the boundary — forcing the batters to run hard for twos.`;
        return [ppText, analystText];
      }

      case 'over_review': {
        if (!ctx) break;
        const ovNum = extra?.overNumber ?? ctx.overHistory?.[ctx.overHistory.length - 1]?.overNumber ?? Math.floor(ctx.legalBalls / 6);
        const ovRuns = extra?.overRuns ?? ctx.overHistory?.[ctx.overHistory.length - 1]?.runs ?? 0;
        const ovWkts = extra?.overWickets ?? ctx.overHistory?.[ctx.overHistory.length - 1]?.wickets ?? 0;
        const prevBowler = extra?.bowlerName ?? ctx.lastBowlerName ?? ctx.bowlerName;
        const nextBowler = extra?.nextBowlerName ?? '';
        const scorePart = includeScore ? ` ${batTeam} are ${ctx.runs} for ${ctx.wickets}.` : '';

        return [
          `End of over ${ovNum} — ${ovRuns} runs${ovWkts > 0 ? ` and ${ovWkts} ${ovWkts === 1 ? 'wicket' : 'wickets'}` : ''} from ${prevBowler}.${scorePart}${nextBowler ? ` ${nextBowler} is coming into the attack.` : ''}`,
          ovRuns >= 11
            ? `Momentum clearly swung with the bat in that over — ${nextBowler || 'the new bowler'} needs an immediate calm start.`
            : `Really disciplined over that. Didn't give away anything cheap and kept the scoring rate under check.`,
          nextBowler
            ? `Interesting switch too — let's see how quickly the batters adjust to ${nextBowler}.`
            : `And the tactical battle shifts right into the next six deliveries.`,
        ];
      }

      case 'new_batter': {
        if (!ctx) break;
        const name = extra?.batterName ?? ctx.strikerName;
        const scoreNote = includeScore ? ` at ${ctx.runs} for ${ctx.wickets}` : '';
        return [
          `${name} walks out to the middle${scoreNote}, and immediately faces a crucial first few deliveries.`,
          `Key thing early on is footwork — get a quick single to get off the mark and take the pressure out of the over.`,
        ];
      }

      case 'momentum_shift': {
        if (!ctx) break;
        if (ctx.momentum === 'batting_surge') {
          return [
            `You can feel the tempo shifting sharply toward ${batTeam} over the last few deliveries.`,
            `Absolutely — they've started reading the pace off the surface and making the bowlers adjust their lengths.`,
          ];
        }
        if (ctx.momentum === 'bowling_squeeze') {
          return [
            `The bowling unit has quietly wrestled back control of this innings.`,
            `Yes, stringing dots together and building genuine uncertainty — that's textbook pressure cricket.`,
          ];
        }
        const crr = (ctx.currentRunRate ?? safeRate(ctx.runs, ctx.legalBalls)).toFixed(1);
        return [
          `Nicely poised contest at the moment, ${batTeam} ticking along at ${crr} an over.`,
          `Both sides are waiting for the other to blink — one big over either way opens this match wide open.`,
        ];
      }

      case 'drinks_break': {
        if (!ctx) break;
        return [
          `Quick breather out in the middle, giving both camps a chance to catch their breath and reset plans.`,
          `In games like this, those brief tactical chats can completely change how the next three or four overs unfold.`,
        ];
      }

      case 'innings_break': {
        const overs = ctx?.maxOvers ?? 20;
        const runs = ctx?.runs ?? 0;
        const rpo = runs / Math.max(1, overs);
        return [
          `That's the end of the first innings — ${runs} on the board from ${overs} overs.`,
          rpo >= 9.5
            ? `That's a formidable total! The chase is going to demand fearless hitting right from over one.`
            : rpo <= 6.2
              ? `Disciplined bowling kept that total modest, though early wickets in the chase could still make it spicy.`
              : `Very competitive score — there's enough on the board to keep the bowlers interested if they start sharply.`,
          `Let's see how the chasing side approaches the powerplay when play resumes.`,
        ];
      }

      case 'collapse': {
        if (!ctx) break;
        return [
          `Big trouble for ${batTeam} — ${ctx.recentWicketsIn12Balls} wickets in quick succession has flipped this innings upside down!`,
          `When wickets tumble in clusters like this, someone simply has to drop anchor and absorb ten or twelve balls.`,
          `And the fielding side smells blood right now — expect aggressive fields to stay locked in.`,
        ];
      }

      case 'match_conclusion': {
        const detail = extra?.summaryDetail ?? '';
        const winLine = extra?.isTie
          ? `What an extraordinary finish — scores level, this ends in a thrilling tie!`
          : `That wraps up a terrific contest! ${extra?.winnerTeam ? `${extra.winnerTeam} seal victory` : 'Victory sealed'}${detail ? ` — ${detail}` : '.'}`;
        return [
          winLine,
          `In the crucial phases, execution and composure made all the difference today.`,
        ];
      }

      case 'milestone': {
        const msRuns = extra?.overRuns ?? 50;
        const name = extra?.batterName ?? ctx?.strikerName ?? 'The batter';
        return [
          msRuns >= 100
            ? `What a knock! ${name} raises the bat for a memorable hundred!`
            : `Half-century for ${name}! Measured, classy, and vital for the side.`,
          `What's stood out is how cleanly he paced the innings — never looked hurried even when the bowlers pressed.`,
        ];
      }

      default:
        break;
    }

    return [
      this.buildGenericLeadBackup(ctx, lang),
      this.buildGenericAnalystBackup(ctx, lang),
    ];
  }
}
