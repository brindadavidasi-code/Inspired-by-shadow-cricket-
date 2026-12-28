import type { DeliverySpec, ShotOutcome } from '../types';
import {
  CommentaryLanguageManager,
  type ActiveSpeechLanguage,
} from './commentaryLanguageManager';
import type { CommentaryPriority, CommentaryTone } from './commentaryQueue';

export interface CommentaryMatchContext {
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
}
