import { useState } from 'react';
import { ArrowRight, Crosshair, Shield, Target, X } from 'lucide-react';
import { soundEngine } from '../game/audio';
import { SCENARIOS } from '../game/data';
import type { InningsRole } from '../game/types';
import { fastTap } from '../utils/touchUtils';

export type PracticeFeedFilter = 'mixed' | 'fast' | 'spin';

interface PracticeSetupViewProps {
  scenariosCompletedCount: number;
  onStartPractice: (filter: PracticeFeedFilter, role: InningsRole) => void;
  onBrowseScenarios: () => void;
  onClose: () => void;
}

const FEED_OPTIONS: { id: PracticeFeedFilter; label: string; desc: string }[] = [
  { id: 'mixed', label: 'Mixed', desc: 'Pace & spin' },
  { id: 'fast', label: 'Fast', desc: 'Swing & seam' },
  { id: 'spin', label: 'Spin', desc: 'Turn & flight' },
];

export function PracticeSetupView({
  scenariosCompletedCount,
  onStartPractice,
  onBrowseScenarios,
  onClose,
}: PracticeSetupViewProps) {
  const [feed, setFeed] = useState<PracticeFeedFilter>('mixed');

  return (
    <div
      className="fixed inset-0 z-50 bg-[#040914]/88 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="ng-glass-strong ng-sheet-in w-full max-w-md max-h-[calc(var(--app-height,100dvh)-1.5rem)] flex flex-col rounded-3xl overflow-hidden border border-[#F5C542]/40"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#0F203D] to-[#081226] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-[10px] font-mono-num uppercase tracking-[0.18em] text-[#F5C542]">
              NextGen Academy · Indoor &amp; Outdoor Nets
            </div>
            <h2 className="font-display text-3xl text-white leading-none mt-0.5">
              Practice Mode
            </h2>
          </div>
          <button
            type="button"
            {...fastTap(onClose)}
            aria-label="Close Practice Setup"
            className="w-11 h-11 rounded-xl bg-white/8 border border-white/12 flex items-center justify-center text-slate-200 hover:bg-white/16 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {/* Card 1: Batting Practice */}
          <div className="rounded-2xl border border-[#F5C542]/38 bg-gradient-to-br from-[#122646] via-[#0B1932] to-[#071124] p-4 shadow-[0_12px_28px_rgba(2,8,20,0.45)]">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#F5C542]/15 border border-[#F5C542]/45 flex items-center justify-center shrink-0">
                <Target className="w-5 h-5 text-[#F5C542]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-2xl text-white leading-none">
                    Batting Practice
                  </h3>
                  <span className="text-[10px] font-mono-num uppercase tracking-wider text-[#FDE047]">
                    Unlimited
                  </span>
                </div>
                <p className="text-[11.5px] text-slate-300 mt-1 leading-snug">
                  Work on timing, footwork, and shot placement inside the 3-bay academy nets.
                </p>
              </div>
            </div>

            {/* Bowler Feed Selector */}
            <div className="mt-3.5">
              <div className="text-[10px] font-mono-num uppercase tracking-[0.14em] text-slate-400 mb-1.5">
                Bowler Feed
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {FEED_OPTIONS.map((opt) => {
                  const active = feed === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      {...fastTap(() => {
                        soundEngine.playClick();
                        setFeed(opt.id);
                      })}
                      className={`rounded-xl py-2.5 px-2 min-h-[50px] border text-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                          : 'bg-[#071226] border-white/14 text-slate-200 hover:border-white/30'
                      }`}
                    >
                      <div className="text-xs font-extrabold leading-none">{opt.label}</div>
                      <div
                        className={`text-[9.5px] mt-1 leading-none ${
                          active ? 'text-[#060E1F]/80 font-semibold' : 'text-slate-400'
                        }`}
                      >
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              {...fastTap(() => {
                soundEngine.playClick();
                onStartPractice(feed, 'batting');
              })}
              className="ng-gold-cta mt-3.5 w-full min-h-[46px] rounded-xl font-extrabold text-xs tracking-wider uppercase flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
            >
              Start Batting Nets · {feed}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Card 2: Bowling Practice */}
          <div className="rounded-2xl border border-sky-400/32 bg-gradient-to-br from-[#0F2442] via-[#09182E] to-[#061020] p-4 shadow-[0_12px_28px_rgba(2,8,20,0.45)]">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-sky-400/15 border border-sky-300/40 flex items-center justify-center shrink-0">
                <Crosshair className="w-5 h-5 text-sky-300" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-2xl text-white leading-none">
                    Bowling Practice
                  </h3>
                  <span className="text-[10px] font-mono-num uppercase tracking-wider text-sky-300">
                    All Styles
                  </span>
                </div>
                <p className="text-[11.5px] text-slate-300 mt-1 leading-snug">
                  Dial in line, length, seam, swing, and release timing with live feedback in the nets.
                </p>
              </div>
            </div>

            <button
              type="button"
              {...fastTap(() => {
                soundEngine.playClick();
                onStartPractice('mixed', 'bowling');
              })}
              className="mt-3.5 w-full min-h-[46px] rounded-xl bg-white text-[#060E1F] font-extrabold text-xs tracking-wider uppercase flex items-center justify-center gap-2 cursor-pointer hover:bg-slate-100 active:scale-[0.98] transition-all"
            >
              Start Bowling Nets
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Academy Info Note */}
          <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-[11px] text-slate-300">
            <Shield className="w-4 h-4 text-[#F5C542] shrink-0" />
            <span>
              Dedicated academy net cage · unlimited balls &amp; wickets · exit anytime.
            </span>
          </div>

          {/* Scenarios Shortcut */}
          <button
            type="button"
            {...fastTap(onBrowseScenarios)}
            className="w-full py-3 min-h-[44px] rounded-xl bg-white/[0.06] border border-white/14 text-xs font-bold text-slate-200 hover:border-[#F5C542]/45 cursor-pointer transition-colors"
          >
            Browse Match Scenarios ({scenariosCompletedCount}/{SCENARIOS.length})
          </button>
        </div>
      </div>
    </div>
  );
}
