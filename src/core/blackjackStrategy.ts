export type BlackjackStrategyAction = 'HIT' | 'STAND' | 'DOUBLE' | 'SPLIT'
export type BlackjackHandType = 'pair' | 'soft' | 'hard'
export type BlackjackRuleVariant = 'S17' | 'H17'

export interface BlackjackHintInput {
  playerRanks: readonly string[]
  dealerUpRank: string
  canDouble?: boolean
  canSplit?: boolean
  rule?: BlackjackRuleVariant
}

export interface BlackjackStrategyHint {
  action: BlackjackStrategyAction
  handType: BlackjackHandType
  total: number
  rationale: string
  evHint: string
}

function rankToValue(raw: string): number {
  const normalized = String(raw).trim().toUpperCase()
  if (normalized === 'A' || normalized === 'ACE') return 11
  if (normalized === 'K' || normalized === 'Q' || normalized === 'J' || normalized === 'T' || normalized === '10') {
    return 10
  }
  const parsed = Number(normalized)
  if (Number.isFinite(parsed) && parsed >= 2 && parsed <= 10) return parsed
  return 10
}

function formatDealerUpcard(value: number): string {
  return value === 11 ? 'A' : String(value)
}

function evaluateRanks(ranks: readonly string[]): { total: number; isSoft: boolean; isPair: boolean; pairValue: number | null } {
  const values = ranks.map(rankToValue)
  let total = values.reduce((acc, v) => acc + v, 0)
  let aces = values.filter((v) => v === 11).length

  while (total > 21 && aces > 0) {
    total -= 10
    aces -= 1
  }

  const isSoft = aces > 0 && total <= 21
  const isPair = values.length === 2 && values[0] === values[1]
  return {
    total,
    isSoft,
    isPair,
    pairValue: isPair ? values[0] : null,
  }
}

/**
 * Pure, deterministic 6-deck Basic Strategy Coach supporting both S17 (Dealer Stands on all 17s,
 * default) and H17 (Dealer Hits Soft 17), assuming standard 6-deck Double After Split (DAS).
 */
export function getBlackjackHint({
  playerRanks,
  dealerUpRank,
  canDouble = false,
  canSplit = false,
  rule = 'S17',
}: BlackjackHintInput): BlackjackStrategyHint {
  const d = rankToValue(dealerUpRank)
  const dLabel = formatDealerUpcard(d)
  const { total, isSoft, isPair, pairValue } = evaluateRanks(playerRanks)

  if (playerRanks.length === 0) {
    return {
      action: 'HIT',
      handType: 'hard',
      total: 0,
      rationale: 'Deal a hand to activate 6-deck Basic Strategy guidance.',
      evHint: '6D S17 baseline house edge ~0.43%',
    }
  }

  if (total >= 21) {
    return {
      action: 'STAND',
      handType: isPair ? 'pair' : isSoft ? 'soft' : 'hard',
      total,
      rationale: total === 21 ? 'You hold 21 — standing locks in the maximum total.' : 'Hand already exceeds 21.',
      evHint: total === 21 ? 'Optimal · Maximum hand strength' : 'Bust hand',
    }
  }

  // 1. Pair Strategy (2-card equal-value hands)
  if (isPair && pairValue !== null) {
    // Never split 10s (20 is a powerhouse)
    if (pairValue === 10) {
      return {
        action: 'STAND',
        handType: 'pair',
        total: 20,
        rationale: `Never split 10-value pairs — standing on 20 dominates dealer ${dLabel}.`,
        evHint: 'Best EV · Standing on 20 outperforms splitting vs every upcard',
      }
    }

    // Never split 5s — treat as Hard 10
    if (pairValue === 5) {
      if (d <= 9) {
        return canDouble
          ? {
              action: 'DOUBLE',
              handType: 'pair',
              total: 10,
              rationale: `Never split 5s — play as Hard 10 and double against dealer ${dLabel}.`,
              evHint: 'Best EV · Hard 10 double captures strong positive expectation',
            }
          : {
              action: 'HIT',
              handType: 'pair',
              total: 10,
              rationale: `Never split 5s — hit Hard 10 against dealer ${dLabel} when doubling is unavailable.`,
              evHint: 'Optimal fallback · Avoid breaking a strong 10 total',
            }
      }
      return {
        action: 'HIT',
        handType: 'pair',
        total: 10,
        rationale: `Never split 5s — hit Hard 10 against strong dealer ${dLabel}.`,
        evHint: 'Optimal · Drawing to 20 beats risking a double vs 10/A',
      }
    }

    if (canSplit) {
      if (pairValue === 11) {
        return {
          action: 'SPLIT',
          handType: 'pair',
          total: 12,
          rationale: `Always split Aces — two fresh Ace starts yield far higher EV vs dealer ${dLabel}.`,
          evHint: 'Best EV · Highest-value split in 6-deck Blackjack',
        }
      }
      if (pairValue === 8) {
        return {
          action: 'SPLIT',
          handType: 'pair',
          total: 16,
          rationale: `Always split 8s — escaping hard 16 into two 8-starts cuts losses vs dealer ${dLabel}.`,
          evHint: 'Best EV · Converts worst hard total (16) into two live hands',
        }
      }
      if (pairValue === 9) {
        if ((d >= 2 && d <= 6) || d === 8 || d === 9) {
          return {
            action: 'SPLIT',
            handType: 'pair',
            total: 18,
            rationale: `Split 9s against dealer ${dLabel} to press your edge and build two 19+ hands.`,
            evHint: 'Best EV · Outperforms standing on 18 vs 2–6, 8, and 9',
          }
        }
        return {
          action: 'STAND',
          handType: 'pair',
          total: 18,
          rationale:
            d === 7
              ? 'Stand with 9-9 vs dealer 7 — 18 already beats the likely dealer 17.'
              : `Stand with 9-9 vs strong dealer ${dLabel} — keep 18 rather than risking two hands.`,
          evHint: d === 7 ? 'Best EV · Pat 18 beats dealer 17' : 'Lower variance · Protects pat 18 vs 10/A',
        }
      }
      if (pairValue === 7 && d >= 2 && d <= 7) {
        return {
          action: 'SPLIT',
          handType: 'pair',
          total: 14,
          rationale: `Split 7s against dealer ${dLabel} — two 7-starts beat holding stiff 14.`,
          evHint: 'Best EV · Escapes weak stiff 14 vs 2–7',
        }
      }
      if (pairValue === 6 && d >= 2 && d <= 6) {
        return {
          action: 'SPLIT',
          handType: 'pair',
          total: 12,
          rationale: `Split 6s against weak dealer ${dLabel} (6-deck DAS) to punish a high bust card.`,
          evHint: 'Best EV · Capitalizes on dealer bust frequency (2–6)',
        }
      }
      if (pairValue === 4 && (d === 5 || d === 6)) {
        return {
          action: 'SPLIT',
          handType: 'pair',
          total: 8,
          rationale: `Split 4s vs dealer ${dLabel} (6-deck DAS) — dealer 5/6 busts over 41% of the time.`,
          evHint: 'Best EV · DAS makes splitting 4s profitable vs 5–6',
        }
      }
      if ((pairValue === 3 || pairValue === 2) && d >= 2 && d <= 7) {
        return {
          action: 'SPLIT',
          handType: 'pair',
          total: pairValue * 2,
          rationale: `Split ${pairValue}s against dealer ${dLabel} (6-deck DAS) to build two favorable draws.`,
          evHint: 'Best EV · Positive split edge against dealer 2–7',
        }
      }
    }
    // Otherwise fall through to Soft/Hard logic while preserving handType = 'pair'
  }

  const effectiveHandType: BlackjackHandType = isPair ? 'pair' : isSoft ? 'soft' : 'hard'

  // 2. Soft Totals (hand contains an Ace counted as 11)
  if (isSoft) {
    if (total >= 20) {
      return {
        action: 'STAND',
        handType: effectiveHandType,
        total,
        rationale: `Stand on Soft ${total} — pat 20 wins heavily against dealer ${dLabel}.`,
        evHint: 'Best EV · Pat 20 should never be risked',
      }
    }

    if (total === 19) {
      if (rule === 'H17' && d === 6) {
        return canDouble
          ? {
              action: 'DOUBLE',
              handType: effectiveHandType,
              total,
              rationale: 'Under H17 rules, double Soft 19 vs dealer 6 to maximize edge.',
              evHint: 'Best EV (H17) · Slight edge over standing vs 6',
            }
          : {
              action: 'STAND',
              handType: effectiveHandType,
              total,
              rationale: 'Stand on Soft 19 vs dealer 6 when doubling is unavailable.',
              evHint: 'Best EV · Pat 19 is strong vs dealer 6',
            }
      }
      return {
        action: 'STAND',
        handType: effectiveHandType,
        total,
        rationale: `Always stand on Soft 19 (${rule}) against dealer ${dLabel}.`,
        evHint: 'Best EV · High win probability without bust risk',
      }
    }

    if (total === 18) {
      const doubleMin = rule === 'H17' ? 2 : 3
      if (d >= doubleMin && d <= 6) {
        return canDouble
          ? {
              action: 'DOUBLE',
              handType: effectiveHandType,
              total,
              rationale: `Double Soft 18 against vulnerable dealer ${dLabel} — you cannot bust on one card.`,
              evHint: 'Best EV · Presses advantage vs weak dealer upcards',
            }
          : {
              action: 'STAND',
              handType: effectiveHandType,
              total,
              rationale: `Stand on Soft 18 vs dealer ${dLabel} when doubling is not available.`,
              evHint: 'Optimal fallback · Standing beats hitting Soft 18 vs 2–6',
            }
      }
      if (d === 2 || d === 7 || d === 8) {
        return {
          action: 'STAND',
          handType: effectiveHandType,
          total,
          rationale: `Stand on Soft 18 against dealer ${dLabel} — 18 plays well against ${dLabel}.`,
          evHint: 'Best EV · Protects solid 18 total',
        }
      }
      return {
        action: 'HIT',
        handType: effectiveHandType,
        total,
        rationale: `Hit Soft 18 against strong dealer ${dLabel} — 18 is an underdog vs 9, 10, or Ace.`,
        evHint: 'Best EV · Free-roll improvement with zero bust risk',
      }
    }

    if (total === 17) {
      if (d >= 3 && d <= 6 && canDouble) {
        return {
          action: 'DOUBLE',
          handType: effectiveHandType,
          total,
          rationale: `Double Soft 17 vs dealer ${dLabel} — strong improvement outs plus high dealer bust rate.`,
          evHint: 'Best EV · Positive double edge vs 3–6',
        }
      }
      return {
        action: 'HIT',
        handType: effectiveHandType,
        total,
        rationale: `Hit Soft 17 vs dealer ${dLabel} — standing on 17 is too weak when you can draw freely.`,
        evHint: 'Best EV · Zero bust risk with 18–21 upgrade outs',
      }
    }

    if (total === 16 || total === 15) {
      if (d >= 4 && d <= 6 && canDouble) {
        return {
          action: 'DOUBLE',
          handType: effectiveHandType,
          total,
          rationale: `Double Soft ${total} vs dealer ${dLabel} — dealer ${dLabel} is a prime bust card.`,
          evHint: 'Best EV · Maximizes value vs 4–6',
        }
      }
      return {
        action: 'HIT',
        handType: effectiveHandType,
        total,
        rationale: `Hit Soft ${total} vs dealer ${dLabel} to build a pat 18+ hand safely.`,
        evHint: 'Best EV · Cannot bust on next draw',
      }
    }

    if (total === 14 || total === 13) {
      if ((d === 5 || d === 6) && canDouble) {
        return {
          action: 'DOUBLE',
          handType: effectiveHandType,
          total,
          rationale: `Double Soft ${total} against dealer ${dLabel} — dealer 5/6 busts over 41% of rounds.`,
          evHint: 'Best EV · Exploits peak dealer bust upcards',
        }
      }
      return {
        action: 'HIT',
        handType: effectiveHandType,
        total,
        rationale: `Hit Soft ${total} vs dealer ${dLabel} — improve your total with zero bust risk.`,
        evHint: 'Best EV · Safe draw toward 18–21',
      }
    }

    // Soft 12 (e.g. A-A when split is unavailable)
    return {
      action: 'HIT',
      handType: effectiveHandType,
      total,
      rationale: `Hit Soft ${total} vs dealer ${dLabel} — Ace flexibility prevents busting.`,
      evHint: 'Best EV · Free draw toward strong total',
    }
  }

  // 3. Hard Totals (5..20)
  if (total >= 17) {
    return {
      action: 'STAND',
      handType: effectiveHandType,
      total,
      rationale: `Always stand on Hard ${total} — hitting risks an overwhelming bust rate.`,
      evHint: 'Best EV · Pat 17+ minimizes loss vs every upcard',
    }
  }

  if (total >= 13 && total <= 16) {
    if (d >= 2 && d <= 6) {
      return {
        action: 'STAND',
        handType: effectiveHandType,
        total,
        rationale: `Stand on Hard ${total} vs weak dealer ${dLabel} — let the dealer risk busting.`,
        evHint: 'Best EV · Dealer bust probability (35–42%) favors standing',
      }
    }
    return {
      action: 'HIT',
      handType: effectiveHandType,
      total,
      rationale: `Hit Hard ${total} against strong dealer ${dLabel} — standing loses too often to pat 17–21.`,
      evHint: 'Minimizes house edge · Hitting saves EV vs 7–A',
    }
  }

  if (total === 12) {
    if (d >= 4 && d <= 6) {
      return {
        action: 'STAND',
        handType: effectiveHandType,
        total,
        rationale: `Stand on Hard 12 vs dealer ${dLabel} — 4, 5, and 6 are peak dealer bust cards.`,
        evHint: 'Best EV · Avoids 30.8% ten-card bust vs dealer 4–6',
      }
    }
    return {
      action: 'HIT',
      handType: effectiveHandType,
      total,
      rationale:
        d <= 3
          ? `Hit Hard 12 vs dealer ${dLabel} — dealer 2 and 3 bust less often than 4–6.`
          : `Hit Hard 12 vs strong dealer ${dLabel} — only 10-values bust you.`,
      evHint: 'Best EV · 69.2% safe draw rate beats standing vs 2, 3, and 7–A',
    }
  }

  if (total === 11) {
    const doubleVsAce = rule === 'H17'
    if (d <= 10 || doubleVsAce) {
      return canDouble
        ? {
            action: 'DOUBLE',
            handType: effectiveHandType,
            total,
            rationale: `Double Hard 11 against dealer ${dLabel} — 30.8% of the shoe draws straight to 21.`,
            evHint: 'Best EV · Strongest double-down spot in Blackjack',
          }
        : {
            action: 'HIT',
            handType: effectiveHandType,
            total,
            rationale: `Hit Hard 11 against dealer ${dLabel} (doubling unavailable) with zero bust risk.`,
            evHint: 'Optimal fallback · High probability of 19–21',
          }
    }
    return {
      action: 'HIT',
      handType: effectiveHandType,
      total,
      rationale: 'Under 6-deck S17 rules, hit Hard 11 vs dealer Ace rather than doubling.',
      evHint: 'Best EV (6D S17) · Narrowly outperforms doubling vs Ace',
    }
  }

  if (total === 10) {
    if (d <= 9) {
      return canDouble
        ? {
            action: 'DOUBLE',
            handType: effectiveHandType,
            total,
            rationale: `Double Hard 10 vs dealer ${dLabel} — strong chance to land 20 against a weaker upcard.`,
            evHint: 'Best EV · High-margin double vs 2–9',
          }
        : {
            action: 'HIT',
            handType: effectiveHandType,
            total,
            rationale: `Hit Hard 10 vs dealer ${dLabel} when doubling is unavailable.`,
            evHint: 'Optimal · Zero bust risk with strong 20 outs',
          }
    }
    return {
      action: 'HIT',
      handType: effectiveHandType,
      total,
      rationale: `Hit Hard 10 against dealer ${dLabel} — dealer 10/Ace matches your starting strength.`,
      evHint: 'Best EV · Keeps flexibility without doubling into 10/A',
    }
  }

  if (total === 9) {
    if (d >= 3 && d <= 6 && canDouble) {
      return {
        action: 'DOUBLE',
        handType: effectiveHandType,
        total,
        rationale: `Double Hard 9 vs dealer ${dLabel} — capitalize on dealer weakness with 19 outs.`,
        evHint: 'Best EV · Profitable double against dealer 3–6',
      }
    }
    return {
      action: 'HIT',
      handType: effectiveHandType,
      total,
      rationale: `Hit Hard 9 vs dealer ${dLabel} — cannot bust and needs improvement.`,
      evHint: 'Best EV · Safe draw toward 17–20',
    }
  }

  // Hard 5..8
  return {
    action: 'HIT',
    handType: effectiveHandType,
    total,
    rationale: `Always hit Hard ${total} vs dealer ${dLabel} — zero bust risk on the next card.`,
    evHint: 'Best EV · Free draw to build hand total',
  }
}
