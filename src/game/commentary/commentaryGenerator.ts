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

  private pickTemplate(
    bucket: string,
    templates: string[],
    recentStems?: ReadonlyArray<string>
  ): string {
    if (templates.length === 0) return '';
    if (templates.length === 1) return templates[0];
    const recent = this.recentIndices.get(bucket) ?? [];
    const available: number[] = [];
    for (let i = 0; i < templates.length; i += 1) {
      if (!recent.includes(i)) available.push(i);
    }
    let pool = available.length > 0 ? available : templates.map((_, i) => i);

    // For Hindi, also avoid repeating opening 2-word stems that were recently spoken across buckets
    if (bucket.startsWith('hi:') && recentStems && recentStems.length > 0 && pool.length > 1) {
      const stemSet = new Set(recentStems.slice(-10).map((s) => s.trim().toLowerCase()));
      const freshStemPool = pool.filter((idx) => {
        const stem = templates[idx]
          .replace(/[!,।—.?]/g, ' ')
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .join(' ')
          .toLowerCase();
        return !stem || !stemSet.has(stem);
      });
      if (freshStemPool.length > 0) {
        pool = freshStemPool;
      }
    }

    const chosenIdx = pool[Math.floor(this.rng() * pool.length) % pool.length];
    const windowSize = bucket.startsWith('hi:')
      ? Math.min(templates.length - 1, 10)
      : Math.min(6, templates.length - 1);
    const nextRecent = [...recent, chosenIdx].slice(-windowSize);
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
    lang: ActiveSpeechLanguage,
    recentStems?: ReadonlyArray<string>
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
          ? this.pickTemplate(
              'hi:win_shot',
              [
                outcome.isSix
                  ? `छक्का! ${batter} ने यादगार अंदाज़ में मैच खत्म किया! ${batTeam} की जीत!`
                  : outcome.isFour
                    ? `चौका! और इसी के साथ ${batTeam} ने मुकाबला अपने नाम कर लिया!`
                    : `${batTeam} ने लक्ष्य पा लिया! ${batter} के विजयी रन के साथ पूरा मैदान झूम उठा।`,
                outcome.isSix || outcome.isFour
                  ? `गजब का अंत! ${shotText} के साथ ${batTeam} ने जीत पर मुहर लगाई।`
                  : `मुकाबला समाप्त! ${batTeam} ने शांत दिमाग़ से यह लक्ष्य पूरा किया।`,
                outcome.isSix
                  ? `सीधे स्टैंड्स में और मैच भी वहीं खत्म! ${batter} ने कमाल कर दिखाया।`
                  : `जीत के रन आ गए! ${batTeam} ने दबाव के बावजूद बाज़ी मार ली।`,
                `पूरे मैच की मेहनत रंग लाई! ${batTeam} के खेमे में जश्न का माहौल।`,
              ],
              recentStems
            )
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
            ? this.pickTemplate(
                'hi:wicket_bowled',
                [
                  `बोल्ड! ${bowler} की सटीक ${delText} सीधे डंडों पर जा लगी। ${batter} को लौटना होगा।`,
                  `स्टंप्स बिखर गए! ${bowler} को अहम विकेट, ${batter} के पास इस ${delText} का जवाब नहीं था।`,
                  `क्लीन बोल्ड! गिल्ली हवा में उड़ी, ${bowler} की कमाल की गेंद। अब स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
                  `बैट और पैड के बीच से निकल गई गेंद! ${batter} बिल्कुल चूक गए और ${bowler} ने जश्न मनाया।`,
                  `क्या सधी हुई ${delText}! स्टंप्स की बत्तियाँ जल उठीं, ${batter} मायूस होकर वापस।`,
                  `सीधे जड़ में! ${bowler} ने रफ़्तार और लाइन दोनों से ${batter} को पस्त कर दिया।`,
                  `बचाव में हल्की सी चूक और भारी कीमत! ${bowler} ने ${batter} का स्टंप उड़ा दिया।`,
                  `ओह, क्या गेंद थी! पिच होकर अंदर आई और ${batter} को कुछ समझने का मौका ही नहीं मिला।`,
                ],
                recentStems
              )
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
            ? this.pickTemplate(
                'hi:wicket_caught',
                [
                  `आउट! हवा में गई गेंद और ${fielder} ने कोई गलती नहीं की। ${batter} की पारी यहीं थमी।`,
                  `बढ़िया कैच ${fielder} का! ${bowler} को ज़रूरी विकेट मिला, ${batter} वापस पवेलियन।`,
                  isEdge
                    ? `बल्ले का किनारा लगा और ${fielder} ने आसान कैच लपक लिया। ${bowler} की चालाक ${delText}!`
                    : `ऊँचा शॉट सीधा ${fielder} के हाथों में। ${batter} आउट, स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
                  `कैच पकड़ा गया! टाइमिंग गड़बड़ाई और ${fielder} ने तेज़ नज़र से काम पूरा किया।`,
                  `गेंद को नीचे नहीं रख पाए ${batter}! ${fielder} के सुरक्षित हाथों ने काम तमाम कर दिया।`,
                  `विकेट गिर गया! ${bowler} की जाल बिछाने वाली रणनीति आखिरकार काम कर गई।`,
                  `शॉट में ताकत कम पड़ी और ${fielder} के पास सीधा मौका! ${batter} को बाहर जाना होगा।`,
                  `अरे वाह, ${fielder} ने गजब की फुर्ती दिखाई! ${bowler} के चेहरे पर बड़ी मुस्कान।`,
                ],
                recentStems
              )
            : this.pickTemplate('en:wicket_caught', [
                `In the air and taken! ${fielder} makes no mistake and ${batter} has to go.`,
                `Big wicket for ${bowler}! Safe hands from ${fielder} to end ${batter}'s stay.`,
                isEdge
                  ? `Edged and gone! ${bowler} draws the false stroke with a smart ${delText}, caught by ${fielder}.`
                  : `Skied straight to ${fielder}! Huge breakthrough as ${batTeam} slip to ${ctx.runs} for ${ctx.wickets}.`,
              ]);
        const suffix = isCollapse
          ? lang === 'hi'
            ? ' यह पारी के लिए बहुत बड़ा झटका है।'
            : ' That puts real pressure on the batting order.'
          : '';
        return this.makeLine(lang, 'wicket', `${text}${suffix}`, 1, 'climactic');
      }

      // LBW
      const text =
        lang === 'hi'
          ? this.pickTemplate(
              'hi:wicket_lbw',
              [
                `अंपायर की उंगली उठ गई! ${batter} पगबाधा आउट। ${bowler} की सटीक ${delText} ने काम कर दिया।`,
                `पैड पर सीधे लगी गेंद और आउट! ${bowler} ने ${batter} को लाइन में फँसा लिया।`,
                `क्रीज़ में फँस गए ${batter}! सीधी गेंद पैड से टकराई और अंपायर को फैसले में देर नहीं लगी।`,
                `एकदम सामने! ${bowler} की ${delText} ने बल्ला घुमाने का मौका ही नहीं दिया।`,
                `आउट करार! पैर आगे निकालने में चूक हुई और गेंद सीधे स्टंप्स की सीध में लग गई।`,
                `दबाव का इनाम मिला ${bowler} को! ${batter} को पगबाधा होकर वापस लौटना पड़ा।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:noball',
              [
                `नो बॉल! ${bowler} का पैर रेखा के बाहर निकला${bonusPart} अगली गेंद फ्री हिट होगी।`,
                `फ्री हिट का मौका! नो बॉल का इशारा मिला${bonusPart} अब ${batter} खुलकर खेल सकते हैं।`,
                `ओवरस्टेप कर गए ${bowler}!${bonusPart} इसका फायदा अगली गेंद पर मिल सकता है।`,
                `महँगी चूक! अंपायर ने नो बॉल दी${bonusPart} गेंदबाजी टीम की परेशानी थोड़ी बढ़ी।`,
                `पैर थोड़ा आगे फिसल गया${bonusPart} अगली गेंद पर बड़े शॉट की तैयारी होगी।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:wide',
              [
                `वाइड गेंद, एक अतिरिक्त रन ${batTeam} के खाते में।`,
                `दोनों हाथ फैलाए अंपायर ने — वाइड। ${bowler} को दोबारा डालनी होगी।`,
                isCloseFinish
                  ? `इस नाज़ुक मोड़ पर वाइड! ${bowler} को लाइन संभालनी होगी।`
                  : `ऑफ स्टंप के काफी बाहर थी गेंद, आसान वाइड का इशारा।`,
                `दिशा थोड़ी भटकी यहाँ ${bowler} की, अतिरिक्त रन मुफ्त में चला गया।`,
                `बाहर से निकली गेंद, लेग साइड या ऑफ के काफी बाहर — वाइड।`,
                `बल्ले की पहुँच से दूर थी यह गेंद, एक और गेंद फेंकनी पड़ेगी।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:six',
              [
                `गेंद हवा में और सीधी दर्शकों के बीच! ${batter} ने ${dist} मीटर दूर छक्का जड़ दिया।`,
                `क्या ज़बरदस्त ${shotText}! बल्ला घूमते ही गेंद सीमा रेखा के पार जा गिरी।`,
                `छह रन! साफ संपर्क, ${dist} मीटर लंबा — पूरा स्टेडियम गूँज उठा।`,
                ctx.previousBallWasBoundary
                  ? `लगातार दूसरी बाउंड्री! ${batter} रुकने का नाम नहीं ले रहे, इस बार ${shotText} पर छह।`
                  : `ऊँचा और बेहद लंबा! ${bowler} की ${delText} पर ${batter} का करारा जवाब।`,
                `ओह हो! बिल्कुल बल्ले के बीचों-बीच लगी गेंद, सीधा छह रन के लिए।`,
                `दर्शक सिर्फ़ देखते रह गए! ${batter} ने ताकत और टाइमिंग दोनों दिखा दी।`,
                `कमाल की बल्लेबाज़ी! ${bowler} थोड़ी छोटी गेंद डाल गए और सीधी स्टैंड्स में।`,
                `उठाकर मारा और दूरी भी भरपूर! ${dist} मीटर का यह छक्का मन खुश कर देने वाला।`,
                `लय पूरी तरह ${batter} के साथ! इस ${shotText} की आवाज़ ही बता गई थी कि छह है।`,
                `फील्डर तो सिर्फ़ दर्शक बने रह गए — गेंद हवा में तैरती हुई बाउंड्री से काफी बाहर।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:four',
              [
                `चौका! ${batter} का सधा हुआ ${shotText}, गेंद गोली की तरह बाउंड्री पार।`,
                isPowerful
                  ? `करारा प्रहार! ${shotText} में गजब की टाइमिंग, किसी के पास रोकने का मौका नहीं।`
                  : `गैप ढूँढ निकाला! खूबसूरती से खेला गया ${shotText}, चार रन खाते में।`,
                isEdge
                  ? `किस्मत मेहरबान! बल्ले का किनारा लेकर गेंद स्लिप से दूर चार के लिए चली गई।`
                  : `नज़ाकत भरा ${shotText}! ${bowler} की ${delText} पर चार रन निकाल लिए।`,
                ctx.previousBallWasBoundary
                  ? `एक और बाउंड्री! ${batter} इस ओवर में पूरी तरह हावी हो चुके हैं।`
                  : `तेज़ आउटफील्ड ने बाकी काम कर दिया, गेंद सीधा सीमा रेखा के पार।`,
                `वाह, देखने लायक शॉट! पूरी लाइन में आकर ${shotText} खेला और चार रन पाए।`,
                `रफ़्तार का पूरा इस्तेमाल किया ${batter} ने, खाली कोना ढूँढा और चौका।`,
                `फील्डर दौड़ते ही रह गए, लेकिन गेंद ने बाउंड्री को पहले छू लिया।`,
                `हल्की सी जगह मिली और ${batter} ने उसे तुरंत सज़ा दी — चार रन।`,
                `संतुलन कमाल का रहा! नीचे से गेंद को निकाला और चार रन बटोर लिए।`,
                `लेंथ थोड़ी ऊपर थी, ${batter} ने आगे कदम बढ़ाकर चार रन ले लिए।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:fielding_save',
              [
                `बाउंड्री के करीब फुर्तीला बचाव! सिर्फ ${outcome.runs} रन मिले।`,
                `गेंद चौके की तरफ़ जा रही थी, डीप में डाइव लगाकर ${outcome.runs === 3 ? 'एक' : outcome.runs === 2 ? 'दो' : 'तीन'} रन बचा लिए।`,
                `कमाल की फील्डिंग! अंतिम पल में गेंद को रेखा से अंदर खींच लिया।`,
                `तेज़ दौड़ और सटीक रोक — टीम के लिए बेशकीमती रन बचाए।`,
                `रस्सी के बिल्कुल पास हाथ लगाया और चौका टाल दिया।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:three',
              [
                `तेज़ दौड़ विकेटों के बीच, आसानी से तीन रन चुरा लिए।`,
                `गैप में दूर तक गया यह ${shotText} — तीन रन जुड़े।`,
                `बढ़िया तालमेल दोनों बल्लेबाजों का, तीन पूरे कर लिए।`,
                `खाली मैदान का अच्छा फायदा उठाया, तीन रन आराम से।`,
                `डीप से थ्रो आने तक तीसरा रन भी पूरा हो गया।`,
                `थकाने वाली रनिंग और टीम के खाते में तीन रन।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:two',
              [
                `दो रन आराम से! ${shotText} को खाली जगह में धकेला और पलटकर दूसरा ले लिया।`,
                `अच्छी रनिंग, ${bowler} की ${delText} पर जोड़ी ने दो पूरे किए।`,
                isEarly || isLate
                  ? `टाइमिंग थोड़ी ${isEarly ? 'जल्दी' : 'देर से'} थी, फिर भी दो रन निकल आए।`
                  : `तेज़ दौड़ से स्कोर आगे बढ़ा, दो रन जुड़े।`,
                `फील्डर को थोड़ा छकाया और फुर्ती से दो रन बना लिए।`,
                `कलाई का अच्छा इस्तेमाल — दो रन बिना किसी जोखिम के।`,
                `हल्के हाथों से खेला और तुरंत दूसरे के लिए दौड़ पड़े।`,
                `दो रन! विकेटों के बीच चुस्ती साफ नज़र आ रही है।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:one',
              [
                `${timingTagHi}एक रन से स्ट्राइक घूम गई।`,
                `सिंगल — ${delText} को आराम से दिशा दी।`,
                isCloseFinish && req
                  ? `एक रन आया, अब ${req.ballsLeft} गेंदों में ${req.runsNeeded} रन बाकी।`
                  : `नर्म हाथों से खेला और छोर बदल लिया।`,
                `छोटा सा पुश और आसान सिंगल।`,
                `बिना किसी जल्दबाज़ी के एक रन पूरा।`,
                `स्कोर चलता रहे, बस यही सोच — एक रन।`,
                `कलाई मोड़कर खाली जगह में खेला, स्ट्राइक रोटेट हुई।`,
                `एक-एक रन से लय बन रही है यहाँ।`,
                `${batter} ने सिंगल लेकर पारी को गति में रखा।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:beaten',
              [
                `बीट हुए! ${bowler} की ${delText} बल्ले के करीब से निकल गई।`,
                isEarly
                  ? `जल्दी बल्ला घुमा बैठे ${batter}, गेंद सीधी कीपर के पास।`
                  : isLate
                    ? `थोड़ा देर से आया बल्ला, तब तक ${delText} निकल चुकी थी।`
                    : `बाहरी किनारा बच गया! ${bowler} बढ़िया टप्पे पर डाल रहे हैं।`,
                ctx.consecutiveDots >= 2
                  ? `लगातार खाली गेंदें — ${batter} पर अब दबाव बढ़ता दिख रहा है।`
                  : `चूक गए बल्लेबाज, ${bowler} की कसी हुई गेंद।`,
                `बड़ा करीब से निकली यह गेंद, विकेटकीपर ने सफाई से लपका।`,
                `गेंद ने हल्की सी हरकत दिखाई और ${batter} को छका दिया।`,
                `सही जवाब नहीं मिला इस गेंद पर — कोई रन नहीं।`,
                `ओह, बिल्कुल सही लेंथ! बल्ला खाली चला।`,
                `लगातार सटीक ठिकाने पर गेंदबाजी कर रहे हैं ${bowler}।`,
              ],
              recentStems
            )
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
          ? this.pickTemplate(
              'hi:defense',
              [
                `ठोस बचाव! ${delText} को पूरा सम्मान दिया।`,
                `सीधे बल्ले से रोका, कोई रन नहीं।`,
                ctx.maxOvers >= 45
                  ? `लंबी पारी का धैर्य, गेंद को आराम से नीचे दबाया।`
                  : `सही टप्पे की गेंद थी, सुरक्षित तरीके से खेली।`,
                `कोई जोखिम नहीं लिया, पैर निकालकर रोका।`,
                `शांत मन से डिफेंड किया — अच्छी गेंद का सही जवाब।`,
                `क्रीज़ पर डटे रहने का इरादा साफ दिख रहा है।`,
                `शरीर के करीब आकर गेंद को रोका।`,
              ],
              recentStems
            )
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
        ? this.pickTemplate(
            'hi:dot',
            [
              `कोई रन नहीं, रिंग के अंदर ही रोक ली गई गेंद।`,
              ctx.consecutiveDots >= 3
                ? `लगातार ${ctx.consecutiveDots} खाली गेंदें! ${bowler} ने बिल्कुल जकड़ रखा है, रन रेट ${crr.toFixed(1)} पर।`
                : ctx.consecutiveDots >= 2
                  ? `एक और डॉट गेंद — रन निकालना अब मुश्किल हो रहा है।`
                  : `${bowler} की सटीक ${delText}, सीधी फील्डर तक।`,
              isEdge
                ? `हल्का किनारा लगा पर सुरक्षित रही गेंद, कोई रन नहीं।`
                : `डॉट गेंद, फील्डिंग टीम की तरफ़ से अच्छा नियंत्रण।`,
              `गैप नहीं मिला यहाँ, सीधा हाथ में मार बैठे।`,
              `रन बनने का कोई रास्ता नहीं दिया इस बार।`,
              `सीधा कवर की दिशा में, लेकिन फील्डर मुस्तैद थे।`,
              `संभलकर खेली गई गेंद, रन बोर्ड वहीं का वहीं।`,
              `अच्छा ठिकाना बनाए रखा है ${bowler} ने।`,
              ctx.isPowerplay
                ? `पावरप्ले में ऐसी खाली गेंदें गेंदबाज को बहुत राहत देती हैं।`
                : `बीच के ओवरों में यही अनुशासन मैच बनाता है।`,
            ],
            recentStems
          )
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
          ? this.pickTemplate('hi:over_tail_wkt', [
              `इस ओवर में ${overRuns} रन आए और ${overWickets} विकेट भी गिरे।`,
              `${bowlerName} ने ${overRuns} रन देकर ${overWickets} झटका दिया।`,
              `कुल ${overRuns} रन बने, पर ${overWickets} अहम विकेट भी चले गए।`,
            ])
          : overRuns >= 12
            ? this.pickTemplate('hi:over_tail_big', [
                `महँगा ओवर रहा, कुल ${overRuns} रन बटोर लिए।`,
                `इस ओवर ने लय बदल दी — ${overRuns} रन आए।`,
              ])
            : overRuns <= 4
              ? this.pickTemplate('hi:over_tail_tight', [
                  `बेहद कसा हुआ ओवर, सिर्फ ${overRuns} रन दिए।`,
                  `${bowlerName} का कमाल का नियंत्रण, महज़ ${overRuns} रन।`,
                ])
              : this.pickTemplate('hi:over_tail_std', [
                  `इस ओवर से कुल ${overRuns} रन आए।`,
                  `${bowlerName} के ओवर में ${overRuns} रन जुड़े।`,
                ]);
      const chaseTail =
        req && req.runsNeeded > 0
          ? ` अब ${req.ballsLeft} गेंदों में ${req.runsNeeded} रन चाहिए।`
          : ` रन गति ${crr.toFixed(1)} चल रही है।`;
      const nextTail = nextBowlerName
        ? this.pickTemplate('hi:next_bowler', [
            ` अब ${nextBowlerName} गेंद संभालेंगे।`,
            ` अगले ओवर की ज़िम्मेदारी ${nextBowlerName} को।`,
            ` छोर बदला, सामने अब ${nextBowlerName}।`,
          ])
        : '';
      text = `${this.pickTemplate('hi:over_lead', [
        `${overNumber} ओवर पूरे, ${batTeam} ${ctx.runs} पर ${ctx.wickets}।`,
        `${overNumber}वां ओवर खत्म — स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
        `${overNumber} ओवर का खेल हो चुका, ${batTeam} का कुल स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
      ])} ${overTail}${chaseTail}${nextTail}`;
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
        ? this.pickTemplate('hi:new_batter', [
            `नए बल्लेबाज ${batterName} क्रीज़ पर उतर आए हैं। ${formatOverShort(ctx.legalBalls)} ओवर में स्कोर ${ctx.runs} पर ${ctx.wickets}।`,
            `अब ${batterName} को पारी संभालनी होगी। ${formatOverShort(ctx.legalBalls)} ओवर हो चुके हैं।`,
            `विकेट गिरने के बाद ${batterName} मैदान में आए हैं — शुरुआत में संभलकर खेलना चाहेंगे।`,
            `ज़िम्मेदारी अब ${batterName} के कंधों पर, देखते हैं शुरुआती कुछ गेंदें कैसे खेलते हैं।`,
          ])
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
      recentStems,
    } = params;

    const baseLine = this.generateBallCommentary(outcome, delivery, ctx, lang, recentStems);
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
        delayMs: i > 0 ? (lang === 'hi' ? 480 : 330) : 0,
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
    return text
      .replace(/[,।]?\s*(?:अब\s+)?(?:[^\s।,]+\s+का\s+)?स्कोर\s+\d+\s+पर\s+\d+\s*।?/g, '।')
      .replace(/।\s*।+/g, '।')
      .replace(/^\s*।+\s*/, '')
      .trim();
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
          `${bowlerRef} लगातार एक ही टप्पे पर टिके हैं, अब ${batterRef} की बेचैनी साफ दिख रही है।`,
          `लगातार ${ctx.consecutiveDots} खाली गेंदें — अब कोई बड़ा शॉट या जोखिम भरा प्रयास देखने को मिल सकता है।`,
          `गेंदबाजी टीम ने बढ़िया जाल बिछाया है, बिना चौका-छक्का दिए ही दबाव बन रहा है।`,
          `ऐसे कसे हुए ओवर अक्सर विकेट दिला जाते हैं, ${batterRef} को शांत रहना होगा।`,
        ]);
      }
      if (outcome.contactResult === 'EDGE' || outcome.contactResult === 'MISS') {
        return this.pickTemplate('hi:analyst_beat_obs', [
          `गेंद की हल्की हरकत ही ${batterRef} को परेशान करने के लिए काफी है।`,
          `थोड़ा शरीर से दूर खेल रहे हैं, और ${bowlerRef} इसी मौके की ताक में हैं।`,
          `सही लाइन से ज़रा भी भटके नहीं — बल्लेबाज को पढ़ने में दिक्कत हो रही है।`,
        ]);
      }
      if (delivery?.style === 'spin') {
        return this.pickTemplate('hi:analyst_spin_obs', [
          `रफ़्तार में हल्का फर्क करके ${bowlerRef} ने बल्लेबाज को बांधे रखा है।`,
          `फ्लाइट देकर पैर आगे निकलवाना अच्छी सोच है, शॉट आसानी से नहीं मिल रहा।`,
          `टर्न बहुत बड़ा नहीं पर सही जगह टप्पा पड़ने से रन रोक पा रहे हैं।`,
        ]);
      }
      return this.pickTemplate('hi:analyst_gen_obs', [
        `रन गति ${crr.toFixed(1)} के करीब है, अभी दोनों टीमें तौलकर खेल रही हैं।`,
        `${batterRef} बिल्कुल जल्दबाज़ी में नहीं हैं, सही गेंद चुनकर खेल रहे हैं।`,
        `फील्ड की सजावट स्मार्ट है, सिंगल तो मिल रहा पर बड़ी बाउंड्री पर पहरा है।`,
        `लड़ाई अब धैर्य की है — जो पहले चूक करेगा वही दबाव में आएगा।`,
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
        if (outcome.dismissal === 'BOWLED') {
          return this.pickTemplate('hi:analyst_wkt_bowled', [
            `लगातार बाहर रखकर अचानक अंदर लाने की योजना पूरी तरह सफल रही।`,
            `बल्ला और पैड साथ नहीं रहे, और ${bowlerRef} ने उसी जगह से वार कर दिया।`,
            `सीधी जड़ पर आई इस ${delText} से बचना बेहद मुश्किल था।`,
          ]);
        }
        if (outcome.dismissal === 'LBW') {
          return this.pickTemplate('hi:analyst_wkt_lbw', [
            `क्रीज़ में पीछे फँस गए, आगे कदम नहीं निकल पाया और वहीं बात बिगड़ गई।`,
            `सीधी लाइन पर लगातार गेंद डालने का फायदा तुरंत मिला।`,
          ]);
        }
        return this.pickTemplate('hi:analyst_wkt_react', [
          `सही योजना काम कर गई — ${bowlerRef} ने गलती करने पर मजबूर कर दिया।`,
          `दबाव धीरे-धीरे बनाया और आखिरकार विकेट के रूप में इनाम मिल गया।`,
          `इस लाइन पर हवाई शॉट खेलना पहले से ही जोखिम भरा था।`,
        ]);
      }
      if (outcome.isSix || outcome.isFour) {
        if (style === 'disagreement') {
          return this.pickTemplate('hi:analyst_disagree_bnd', [
            `शॉट बढ़िया था, पर सच कहूँ तो ${bowlerRef} ने लेंथ थोड़ी ज़्यादा दे दी थी।`,
            `तारीफ तो बनती है, लेकिन ऐसी छोटी गलती पर अच्छे बल्लेबाज माफ़ नहीं करते।`,
          ]);
        }
        return outcome.isSix
          ? this.pickTemplate('hi:analyst_six_react', [
              `सिर बिल्कुल स्थिर रखा — ज़्यादा ज़ोर नहीं लगाया, बस साफ टाइमिंग।`,
              `लेंथ को जल्दी पहचान लिया और पूरा बल्ला घुमा दिया।`,
              `पाँव खुलकर आगे आए और गेंद सीधा स्टैंड्स तक पहुँच गई।`,
            ])
          : this.pickTemplate('hi:analyst_four_react', [
              `ताकत से ज़्यादा सटीक गैप चुनने की कला दिखाई है।`,
              `गेंद की रफ़्तार का पूरा उपयोग किया और आसानी से चार मिल गए।`,
              `संतुलन इतना साफ़ था कि फील्डर को हिलने का वक्त नहीं मिला।`,
            ]);
      }
      if (ctx.consecutiveDots >= 3) {
        return this.pickTemplate('hi:analyst_dot_react', [
          `एक के बाद एक खाली गेंदें — अब रन के लिए हाथ-पाँव मारने ही पड़ेंगे।`,
          `${bowlerRef} बिल्कुल छूट नहीं दे रहे, यहीं से मैच की पकड़ बनती है।`,
        ]);
      }
      return delivery?.style === 'spin'
        ? this.pickTemplate('hi:analyst_spin_react', [
            `हवा में अच्छा बदलाव है, हर रन के लिए मेहनत करवा रहे हैं।`,
            `टप्पा अच्छा रखा है, इसलिए स्वीप और ड्राइव दोनों आसान नहीं।`,
          ])
        : this.pickTemplate('hi:analyst_gen_react', [
            `इस समय ${bowlerRef} को बस यही ठिकाना पकड़े रखना है।`,
            `बढ़िया अनुशासन है, फालतू चौड़ाई बिल्कुल नहीं दे रहे।`,
            `एक-एक गेंद का गणित साफ दिख रहा है दोनों छोर से।`,
          ]);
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
      if (ctx.fieldPreset === 'aggressive') {
        return this.pickTemplate('hi:lead_pickup_agg', [
          `रिंग बिल्कुल आगे लगी है — अब किसी एक को झुकना ही पड़ेगा।`,
          `कप्तान ने ${bowlerRef} को आक्रामक फील्ड दी है, अगला ओवर बेहद रोचक होगा।`,
          `ऐसी फील्ड में एक चूक या एक चौका दोनों कहानी बदल सकते हैं।`,
        ]);
      }
      return this.pickTemplate('hi:lead_pickup_gen', [
        `देखते हैं अगली गेंद पर ${bowlerRef} क्या अलग करते हैं।`,
        `बिल्कुल, अगले दो-तीन ओवर इस पारी का मिज़ाज तय करेंगे।`,
        `अब पूरा ध्यान इस बात पर कि कौन पहले बाज़ी पलटता है।`,
        `यही छोटे-छोटे मोड़ बड़े मुकाबले तय करते हैं।`,
        `सही बात है, दोनों ही टीमें अपनी चाल संभालकर चल रही हैं।`,
      ]);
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
      if (style === 'disagreement') {
        return this.pickTemplate('hi:lead_reply_disagree', [
          `बात तो सही है, पर दबाव में भी उस शॉट पर भरोसा दिखाना आसान नहीं होता।`,
          `मानता हूँ कि लाइन चूक गई थी, फिर भी गेंद को सही जगह भेजने का श्रेय तो बनता है।`,
          `हाँ, इसी बारीकी से तो खेल का मज़ा दोगुना होता है।`,
        ]);
      }
      if (outcome.dismissal && includeScore) {
        return `पारी का बड़ा मोड़ — अब स्कोर ${ctx.runs} पर ${ctx.wickets}।`;
      }
      return this.pickTemplate('hi:lead_reply_ext', [
        `बिल्कुल सही कहा, अब अगली कुछ गेंदें बेहद अहम होंगी।`,
        `यही वजह है कि यह चरण दोनों टीमों के लिए मायने रखता है।`,
        `देखते हैं बल्लेबाज अब अपनी रणनीति बदलते हैं या धैर्य रखते हैं।`,
      ]);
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
      if (ctx.runsNeeded !== null && ctx.runsNeeded > 0 && (ctx.ballsRemaining ?? 99) <= 18) {
        return this.pickTemplate('hi:analyst_sec_chase', [
          `अब ${ctx.ballsRemaining} गेंदों में ${ctx.runsNeeded} रन बाकी हैं — हर डॉट गेंद दोगुना दबाव बनाती है।`,
          `इस मोड़ पर शांत रहकर गैप ढूँढना ही सबसे समझदारी भरा रास्ता है।`,
        ]);
      }
      return this.pickTemplate('hi:analyst_sec_gen', [
        `${bowlerRef} इसी लेंथ पर टिके रहे तो मौके फिर से बनेंगे।`,
        `बल्लेबाज़ को पहले सेट होकर जोखिम लेना चाहिए, जल्दबाज़ी भारी पड़ सकती है।`,
        `कप्तान को फील्ड में हल्का सा बदलाव भी फायदा दिला सकता है।`,
        `पिच का मिज़ाज अब समझ आने लगा है, आगे और दिलचस्प लड़ाई दिखेगी।`,
      ]);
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
      if (ctx?.fieldPreset === 'defensive') {
        return this.pickTemplate('hi:gen_analyst_def', [
          `फील्ड पीछे फैली हुई है, इसलिए सिंगल आराम से हैं पर बाउंड्री के लिए सही टाइमिंग ज़रूरी होगी।`,
          `रस्सी पर फील्डर होने से दो रन चुराने के मौके बढ़ जाते हैं।`,
        ]);
      }
      return this.pickTemplate('hi:gen_analyst', [
        `यह दौर बताएगा कि मैच की रफ़्तार किसके हाथ में रहने वाली है।`,
        `छोटी-छोटी साझेदारियाँ ही यहाँ से बड़ा अंतर पैदा करती हैं।`,
        `गेंदबाजी में संयम और बल्लेबाजी में समझदारी — यही असली कुंजी है।`,
        `अब आगे के कुछ ओवर पूरी तस्वीर साफ कर देंगे।`,
      ]);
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
      if (ctx && ctx.runsNeeded !== null && ctx.runsNeeded > 0) {
        return `अभी ${ctx.ballsRemaining ?? 0} गेंदों में ${ctx.runsNeeded} रन चाहिए — मुकाबला बराबरी पर खड़ा है।`;
      }
      return this.pickTemplate('hi:gen_lead', [
        `हर ओवर के साथ मैदान का माहौल और गर्म होता जा रहा है।`,
        `दोनों टीमें पूरा ज़ोर लगा रही हैं, किसी ने भी हार नहीं मानी।`,
        `दर्शकों को इस समय काफ़ी दिलचस्प मुकाबला देखने को मिल रहा है।`,
        `हर गेंद पर नज़रें टिकी हुई हैं, कभी भी पलड़ा झुक सकता है।`,
      ]);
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
      const pickPair = (bucket: string, pairs: string[][]): string[] => {
        const idxStr = this.pickTemplate(
          bucket,
          pairs.map((_, i) => String(i))
        );
        return pairs[Number(idxStr) || 0] ?? pairs[0];
      };

      switch (topic) {
        case 'bowler_spell': {
          if (!ctx) break;
          const fig = `${ctx.bowlerRunsConceded ?? 0} रन देकर ${ctx.bowlerWickets ?? 0} विकेट`;
          const paceDesc = ctx.bowlerStyle === 'spin' ? 'फ्लाइट और गति' : 'लाइन और रफ़्तार';
          return pickPair('hi:topic_bowler_spell', [
            [
              `${ctx.bowlerName} अपनी ${paceDesc} में अच्छा बदलाव कर रहे हैं — अब तक ${fig}।`,
              `हाँ, और ${ctx.strikerName} के लिए इसे पढ़ना आसान नहीं लग रहा।`,
            ],
            [
              `गेंदबाज़ ${ctx.bowlerName} लगातार एक ही सही टप्पे पर टिके हुए हैं।`,
              `बिल्कुल, यही अनुशासन बल्लेबाज को गलत शॉट खेलने पर मजबूर करता है।`,
            ],
            [
              `क्या लगता है, ${ctx.bowlerName} को इसी अंदाज़ में एक और ओवर देना चाहिए?`,
              `ज़रूर, जब गेंदबाज़ इतनी अच्छी लय में हो तो दबाव टूटने नहीं देना चाहिए।`,
            ],
          ]);
        }
        case 'batter_form': {
          if (!ctx) break;
          const sr =
            ctx.strikerStrikeRate ??
            (ctx.strikerBalls > 0 ? Math.round((ctx.strikerRuns / ctx.strikerBalls) * 100) : 0);
          return pickPair('hi:topic_batter_form', [
            [
              `${ctx.strikerName} काफ़ी संतुलित दिख रहे हैं — ${ctx.strikerBalls} गेंदों में ${ctx.strikerRuns} रन, स्ट्राइक रेट लगभग ${Math.round(sr)}।`,
              `सबसे अच्छी बात यह है कि गेंद को देर से और बिना जल्दबाज़ी के खेल रहे हैं।`,
            ],
            [
              `आपको क्या लगता है, अब ${ctx.strikerName} बड़ा शॉट खेलने की कोशिश करेंगे?`,
              `मुझे लगता है कि वे पहले एक-दो सिंगल से स्ट्राइक रोटेट करके सही गेंद का इंतज़ार करेंगे।`,
            ],
            [
              `इस बल्लेबाज को अब थोड़ा संभलकर खेलना होगा, खासकर नई लाइन के सामने।`,
              `सही बात है, एक बार नज़र पूरी तरह जम जाए तो रन खुद-ब-खुद तेज़ हो जाएँगे।`,
            ],
          ]);
        }
        case 'partnership': {
          if (!ctx) break;
          return pickPair('hi:topic_partnership', [
            [
              `${ctx.strikerName} और ${ctx.nonStrikerName} के बीच ${ctx.partnershipBalls} गेंदों में ${ctx.partnershipRuns} रन की उपयोगी साझेदारी।`,
              `सिंगल और डबल से इन्होंने दबाव अपने ऊपर नहीं आने दिया।`,
            ],
            [
              `दोनों के बीच तालमेल अच्छा दिख रहा है — रन बोर्ड चुपचाप आगे बढ़ रहा है।`,
              `हाँ, और यही छोटी-छोटी साझेदारियाँ आगे चलकर बड़े ओवर का आधार बनती हैं।`,
            ],
            [
              `क्या यह जोड़ी अब पारी की रफ़्तार बढ़ाने का समय आ गया समझेगी?`,
              `थोड़ा और संभलना बेहतर होगा — एक विकेट यहाँ फिर से गेंदबाजी टीम को मौका दे देगा।`,
            ],
          ]);
        }
        case 'chase_equation': {
          if (!ctx || ctx.runsNeeded === null) break;
          const rrr = (ctx.requiredRunRate ?? 0).toFixed(1);
          const balls = ctx.ballsRemaining ?? 0;
          return style === 'disagreement'
            ? pickPair('hi:topic_chase_disagree', [
                [
                  `अब ${balls} गेंदों में ${ctx.runsNeeded} रन चाहिए और ज़रूरी गति ${rrr} है — शायद अब एक बाउंड्री की तलाश होगी।`,
                  `जल्दबाज़ी महँगी पड़ सकती है, हाथ में विकेट हैं तो एक ओवर शांत खेलकर भी हमला हो सकता है।`,
                  `सही कहा, घबराहट अच्छे लक्ष्य को भी मुश्किल बना देती है।`,
                ],
                [
                  `ज़रूरी रन गति ${rrr} तक पहुँच चुकी है, अब जोखिम लेना ही पड़ेगा।`,
                  `हर गेंद पर नहीं — बस कमजोर गेंद चुनकर एक बड़ा ओवर निकाल लिया जाए तो काम आसान होगा।`,
                  `तजुर्बा यही सिखाता है कि चेज़ में धैर्य सबसे बड़ा हथियार है।`,
                ],
              ])
            : pickPair('hi:topic_chase_std', [
                [
                  `लक्ष्य का गणित साफ़ है — ${batTeam} को ${balls} गेंदों में ${ctx.runsNeeded} रन चाहिए।`,
                  `विकेट बचाकर एक-दो अच्छे ओवर मिल जाएँ तो मुकाबला हाथ में आ सकता है।`,
                ],
                [
                  `${batTeam} के लिए समीकरण थोड़ा कड़ा है, ${balls} गेंदों में ${ctx.runsNeeded} रन बाकी।`,
                  `हाँ, लेकिन अगर यह जोड़ी अंत तक टिकी रही तो कुछ भी संभव है।`,
                ],
              ]);
        }
        case 'final_overs': {
          if (!ctx) break;
          const balls = ctx.ballsRemaining ?? 0;
          return ctx.runsNeeded !== null && ctx.runsNeeded > 0
            ? pickPair('hi:topic_final_chase', [
                [
                  `अंतिम दौर आ गया है — ${balls} गेंदों में ${ctx.runsNeeded} रन का रोमांच!`,
                  `अब असली परीक्षा सटीक यॉर्कर और शांत दिमाग़ के बीच है।`,
                  `एक अच्छा ओवर या एक सटीक गेंद पूरा नतीजा तय कर सकती है।`,
                ],
                [
                  `अब हर गेंद की कीमत बहुत बढ़ गई है, ${balls} गेंदों में ${ctx.runsNeeded} रन।`,
                  `गेंदबाज़ यहाँ गति बदलकर बल्लेबाज को सीधे शॉट से रोकने की कोशिश करेंगे।`,
                ],
              ])
            : pickPair('hi:topic_final_set', [
                [
                  `पारी की आखिरी ${balls} गेंदें बाकी हैं, हर रन अब सोने जैसा है।`,
                  `गेंदबाज पूरी कोशिश करेंगे कि गेंद बल्लेबाज की पहुँच से थोड़ी दूर रखी जाए।`,
                ],
                [
                  `अंतिम ओवरों में बड़े शॉट की उम्मीद रहती है।`,
                  `बिलकुल, बस बल्लेबाज़ को सही लेंथ पहचानने की ज़रूरत है।`,
                ],
              ]);
        }
        case 'powerplay_tactics':
        case 'field_restrictions': {
          if (!ctx) break;
          return pickPair('hi:topic_field_tactics', [
            [
              ctx.isPowerplay
                ? `पावरप्ले जारी है, बाहर सिर्फ दो फील्डर — ${batTeam} के पास गैप निकालने का अच्छा मौका है।`
                : `मैदान पर फील्डिंग में थोड़ा बदलाव दिखाई दे रहा है।`,
              ctx.fieldPreset === 'aggressive'
                ? `आक्रामक फील्ड लगी है, सीधा खेलना और सही एंगल ढूँढना ज़्यादा फायदेमंद होगा।`
                : `शायद बल्लेबाज़ के शॉट खेलने के तरीके को ध्यान में रखकर यह सजावट की गई है।`,
            ],
            [
              ctx.isPowerplay
                ? `सर्कल के भीतर फील्डर हैं, क्या ${ctx.strikerName} ऊपर से शॉट खेलेंगे?`
                : `बाउंड्री पर सुरक्षा बढ़ गई है, अब खाली जगह से दो रन निकालने की कला काम आएगी।`,
              `ज़्यादा ताक़त से बेहतर है कि सही दिशा में गेंद धकेलकर फील्डरों को दौड़ाया जाए।`,
            ],
          ]);
        }
        case 'over_review': {
          if (!ctx || !extra?.overNumber) break;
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
              ? `अब गेंदबाजी टीम को लाइन में तुरंत बदलाव करना होगा, वरना स्कोर हाथ से निकल जाएगा।`
              : `काफ़ी अनुशासित ओवर — ऐसे ही कसे हुए ओवर दबाव बनाते हैं।`,
            `अब देखते हैं अगली छह गेंदों में कौन बाज़ी मारता है।`,
          ];
        }
        case 'new_batter': {
          if (!ctx) break;
          const name = extra?.batterName ?? ctx.strikerName;
          return [
            `नए बल्लेबाज ${name} क्रीज़ पर आ गए हैं, पहली कुछ गेंदें अहम होंगी।`,
            `एक आसान सिंगल से खाता खुलते ही मन का दबाव काफी कम हो जाता है।`,
          ];
        }
        case 'momentum_shift': {
          if (!ctx) break;
          if (ctx.momentum === 'batting_surge') {
            return pickPair('hi:topic_mom_bat', [
              [
                `पिछली कुछ गेंदों में लय साफ़ तौर पर ${batTeam} के पक्ष में झुकती दिखी है।`,
                `बिल्कुल, अब गेंद की गति पढ़कर खुलकर शॉट खेल रहे हैं।`,
              ],
              [
                `बल्लेबाज़ी टीम ने दबाव वापस गेंदबाज़ों पर डाल दिया है।`,
                `हाँ, अब कप्तान को कुछ अलग सोचना होगा।`,
              ],
            ]);
          }
          if (ctx.momentum === 'bowling_squeeze') {
            return pickPair('hi:topic_mom_bowl', [
              [
                `गेंदबाजी इकाई ने फिर से मुकाबले की कमान अपने हाथ में ली है।`,
                `डॉट गेंदें जोड़कर बल्लेबाजों को सोचने पर मजबूर कर दिया है।`,
              ],
              [
                `रन गति थोड़ी थम सी गई है, गेंदबाज़ पूरी लय में दिख रहे हैं।`,
                `बिल्कुल, ऐसे दौर में धैर्य रखना ही सबसे मुश्किल परीक्षा होती है।`,
              ],
            ]);
          }
          const crr = (ctx.currentRunRate ?? safeRate(ctx.runs, ctx.legalBalls)).toFixed(1);
          return pickPair('hi:topic_mom_even', [
            [
              `मुकाबला अभी बराबरी पर है, ${batTeam} का रन रेट ${crr} चल रहा है।`,
              `बस एक बड़ा ओवर चाहिए और खेल की दिशा पूरी तरह खुल जाएगी।`,
            ],
            [
              `इस समय दोनों टीमें एक-दूसरे की चूक का इंतज़ार कर रही हैं।`,
              `हाँ, जो भी शांत रहकर अपनी योजना निभाएगा, पलड़ा उसी का भारी रहेगा।`,
            ],
          ]);
        }
        case 'drinks_break':
          return [
            `थोड़ा विराम मिला है दोनों टीमों को, रणनीति दोबारा तय करने का सही समय।`,
            `ऐसी छोटी बातचीत कई बार अगले तीन-चार ओवरों का रुख बदल देती है।`,
          ];
        case 'innings_break': {
          const overs = ctx?.maxOvers ?? 20;
          const runs = ctx?.runs ?? 0;
          const rpo = runs / Math.max(1, overs);
          return [
            `पहली पारी समाप्त — ${overs} ओवरों में ${runs} रन बोर्ड पर लगे हैं।`,
            rpo >= 9.5
              ? `काफ़ी मज़बूत स्कोर है, पीछा करने वाली टीम को शुरुआत से तेज़ खेलना होगा।`
              : rpo <= 6.2
                ? `सधी हुई गेंदबाजी ने स्कोर रोक रखा है, पर शुरुआती विकेट चेज़ को दिलचस्प बना सकते हैं।`
                : `बढ़िया प्रतिस्पर्धी स्कोर है — मुकाबला अंत तक रोचक रहने की उम्मीद है।`,
            `देखते हैं दूसरी पारी में पावरप्ले की शुरुआत कैसी होती है।`,
          ];
        }
        case 'collapse': {
          if (!ctx) break;
          return [
            `${batTeam} के लिए मुश्किल घड़ी — कुछ ही गेंदों में ${ctx.recentWicketsIn12Balls} विकेट गिर चुके हैं।`,
            `ऐसे हालात में किसी एक को टिककर दस-बारह गेंदें संभालनी पड़ती हैं।`,
            `और दूसरी तरफ़ फील्डिंग टीम पूरा दबाव बनाए रखेगी।`,
          ];
        }
        case 'match_conclusion': {
          return [
            extra?.isTie
              ? `क्या अद्भुत अंत! दोनों टीमों का स्कोर बराबर, मैच टाई हो गया।`
              : `मैच समाप्त! ${extra?.winnerTeam ? `${extra.winnerTeam} ने` : 'विजेता टीम ने'} अहम पलों में बेहतरीन खेल दिखाकर जीत पाई।`,
            `आखिरी चरण में शांत दिमाग़ और सटीक निष्पादन ही फ़र्क़ बना गया।`,
          ];
        }
        case 'milestone': {
          const msRuns = extra?.overRuns ?? 50;
          const name = extra?.batterName ?? ctx?.strikerName ?? 'बल्लेबाज';
          return [
            msRuns >= 100
              ? `अद्भुत शतक! ${name} ने बल्ला उठाकर दर्शकों का अभिवादन किया।`
              : `${name} का सधा हुआ अर्धशतक! टीम के लिए बेहद ज़रूरी पारी।`,
            `पूरी पारी में धैर्य और आक्रामकता का बढ़िया संतुलन दिखा।`,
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

  /**
   * Generates concise, realistic 2-turn broadcast introductions for pre-match
   * cutscenes so commentary flows from stadium opening through first ball.
   */
  public generatePreMatchCutsceneDialogue(params: {
    cueId:
      | 'stadium_opening'
      | 'pitch_report'
      | 'squad_intro'
      | 'team_walkout'
      | 'batsman_walkout'
      | 'practice_intro';
    stadiumName: string;
    city: string;
    pitchLabel: string;
    conditions: string;
    battingTeam: string;
    bowlingTeam: string;
    overs: number;
    strikerName?: string;
    nonStrikerName?: string;
    bowlerName?: string;
    lang: ActiveSpeechLanguage;
  }): GeneratedDialogueTurn[] {
    const {
      cueId,
      stadiumName,
      city,
      pitchLabel,
      conditions,
      battingTeam,
      bowlingTeam,
      overs,
      strikerName,
      nonStrikerName,
      bowlerName,
      lang,
    } = params;
    const batTeam = this.langManager.getTeamDisplayName(battingTeam, lang);
    const bowlTeam = this.langManager.getTeamDisplayName(bowlingTeam, lang);
    const formatLbl = this.langManager.getFormatLabel(overs, lang);
    const venue = city ? `${stadiumName}, ${city}` : stadiumName;

    if (lang === 'hi') {
      switch (cueId) {
        case 'stadium_opening':
          return [
            {
              speaker: 'lead',
              text: `${venue} से सीधा प्रसारण! आज ${batTeam} और ${bowlTeam} के बीच एक शानदार ${formatLbl} मुकाबला होने जा रहा है।`,
              emotion: 'excited',
              delayMs: 0,
            },
            {
              speaker: 'analyst',
              text: `वातावरण गजब का है और दर्शक पूरी तरह तैयार हैं — आज दोनों टीमों की रणनीति पर सबकी नज़र रहेगी।`,
              emotion: 'focused',
              delayMs: 260,
            },
          ];
        case 'pitch_report':
          return [
            {
              speaker: 'lead',
              text: `नज़र डालते हैं पिच रिपोर्ट पर — आज की सतह ${pitchLabel} दिख रही है और मौसम ${conditions} है।`,
              emotion: 'focused',
              delayMs: 0,
            },
            {
              speaker: 'analyst',
              text: `नई गेंद से शुरुआत में हल्की मदद मिल सकती है, लेकिन अगर बल्लेबाज टिक गए तो बड़ा स्कोर बन सकता है।`,
              emotion: 'focused',
              delayMs: 260,
            },
          ];
        case 'squad_intro':
          return [
            {
              speaker: 'lead',
              text: `${batTeam} और ${bowlTeam} दोनों ही संतुलित प्लेइंग इलेवन के साथ मैदान में उतर रही हैं।`,
              emotion: 'focused',
              delayMs: 0,
            },
            {
              speaker: 'analyst',
              text: `शुरुआती पावरप्ले और बीच के ओवरों में गेंदबाजी बदलाव इस मैच का रुख तय करेंगे।`,
              emotion: 'calm',
              delayMs: 260,
            },
          ];
        case 'team_walkout':
          return [
            {
              speaker: 'lead',
              text: `दोनों टीमें मैदान पर आ रही हैं और ${stadiumName} में उत्साह अपने चरम पर है।`,
              emotion: 'excited',
              delayMs: 0,
            },
            {
              speaker: 'analyst',
              text: `पहली ही गेंद से आक्रामक इरादे दिखने वाले हैं — दोनों कप्तान जीत से कम कुछ नहीं चाहेंगे।`,
              emotion: 'focused',
              delayMs: 260,
            },
          ];
        case 'batsman_walkout':
          return [
            {
              speaker: 'lead',
              text: `${strikerName || 'सलामी बल्लेबाज'} और ${nonStrikerName || 'उनके जोड़ीदार'} क्रीज़ पर आ चुके हैं, सामने ${bowlerName || 'गेंदबाज'} तैयार हैं।`,
              emotion: 'focused',
              delayMs: 0,
            },
            {
              speaker: 'analyst',
              text: `नई गेंद चमक रही है — पहले ओवर में सही लाइन और अच्छे फुटवर्क की असली परीक्षा होगी।`,
              emotion: 'focused',
              delayMs: 260,
            },
          ];
        case 'practice_intro':
          return [
            {
              speaker: 'lead',
              text: `${stadiumName} के नेट्स सत्र में स्वागत है — टाइमिंग और फुटवर्क को परखने का शानदार मौका।`,
              emotion: 'calm',
              delayMs: 0,
            },
          ];
      }
    }

    // ENGLISH broadcast cutscene intros
    switch (cueId) {
      case 'stadium_opening':
        return [
          {
            speaker: 'lead',
            text: `Welcome to ${venue}! It is ${batTeam} taking on ${bowlTeam} in this ${formatLbl} clash.`,
            emotion: 'excited',
            delayMs: 0,
          },
          {
            speaker: 'analyst',
            text: `What an atmosphere out here — both sides have plenty on the line, and the early exchanges should set the tone.`,
            emotion: 'focused',
            delayMs: 240,
          },
        ];
      case 'pitch_report':
        return [
          {
            speaker: 'lead',
            text: `Checking the surface down in the middle: it's a ${pitchLabel} deck under ${conditions} conditions.`,
            emotion: 'focused',
            delayMs: 0,
          },
          {
            speaker: 'analyst',
            text: `Expect a bit of zip early on with the new ball, though batters who get through the first spell will love the true bounce.`,
            emotion: 'focused',
            delayMs: 240,
          },
        ];
      case 'squad_intro':
        return [
          {
            speaker: 'lead',
            text: `Strong lineups named by both ${batTeam} and ${bowlTeam} ahead of the opening ball.`,
            emotion: 'focused',
            delayMs: 0,
          },
          {
            speaker: 'analyst',
            text: `Depth in both camps means the middle-over matchups could decide where this contest swings.`,
            emotion: 'calm',
            delayMs: 240,
          },
        ];
      case 'team_walkout':
        return [
          {
            speaker: 'lead',
            text: `The players are walking out onto the turf at ${stadiumName} to a tremendous roar from the crowd!`,
            emotion: 'excited',
            delayMs: 0,
          },
          {
            speaker: 'analyst',
            text: `Fielders are already buzzing into their positions — not long now before we get underway.`,
            emotion: 'focused',
            delayMs: 240,
          },
        ];
      case 'batsman_walkout':
        return [
          {
            speaker: 'lead',
            text: `${strikerName || 'The opener'} and ${nonStrikerName || 'his partner'} stride out to the crease, with ${bowlerName || 'the opening bowler'} marking his run-up.`,
            emotion: 'focused',
            delayMs: 0,
          },
          {
            speaker: 'analyst',
            text: `Sharp focus right from ball one — let's see whether the new ball swings or the batters punch early.`,
            emotion: 'focused',
            delayMs: 240,
          },
        ];
      case 'practice_intro':
        return [
          {
            speaker: 'lead',
            text: `Welcome to the nets at ${stadiumName} — ideal conditions to dial in your timing and watch the ball onto the bat.`,
            emotion: 'calm',
            delayMs: 0,
          },
        ];
    }
  }
}
