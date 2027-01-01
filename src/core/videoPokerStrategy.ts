export type VideoPokerSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export type VideoPokerRank =
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | 'J'
  | 'Q'
  | 'K'
  | 'A'

export interface VideoPokerCard {
  rank: VideoPokerRank
  suit: VideoPokerSuit
  value: number
}

export interface VideoPokerOptimalHold {
  holdIndices: number[]
  handCategory: string
  rationale: string
  expectedReturnHint: string
}

const RANK_VALUES: Record<VideoPokerRank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
}

const ROYAL_VALUES = new Set([10, 11, 12, 13, 14])
const HIGH_CARD_MIN = 11 // Jack or higher

interface IndexedCard {
  index: number
  rank: VideoPokerRank
  suit: VideoPokerSuit
  value: number
}

function normalizeCards(
  cards: ReadonlyArray<Pick<VideoPokerCard, 'rank' | 'suit'> & { value?: number }>,
): IndexedCard[] {
  return cards.map((card, index) => ({
    index,
    rank: card.rank,
    suit: card.suit,
    value: card.value ?? RANK_VALUES[card.rank],
  }))
}

function isFiveCardStraight(uniqueSortedValues: readonly number[]): boolean {
  if (uniqueSortedValues.length !== 5) return false
  const isRegular = uniqueSortedValues[4] - uniqueSortedValues[0] === 4
  const isWheel =
    uniqueSortedValues[0] === 2 &&
    uniqueSortedValues[1] === 3 &&
    uniqueSortedValues[2] === 4 &&
    uniqueSortedValues[3] === 5 &&
    uniqueSortedValues[4] === 14
  return isRegular || isWheel
}

/**
 * Checks whether a set of distinct card values can fit inside at least one
 * 5-card straight window (A-2-3-4-5 through 10-J-Q-K-A).
 * Returns the minimum gap count (span - length) or null if impossible.
 */
function straightWindowSpan(values: readonly number[]): number | null {
  const unique = Array.from(new Set(values))
  if (unique.length !== values.length || unique.length === 0) return null

  let bestSpan: number | null = null

  // High-ace ordering (2..14)
  const highSorted = [...unique].sort((a, b) => a - b)
  const highSpan = highSorted[highSorted.length - 1] - highSorted[0]
  if (highSpan <= 4) {
    bestSpan = highSpan
  }

  // Low-ace ordering (A as 1, 2..13)
  if (unique.includes(14)) {
    const lowSorted = unique.map((v) => (v === 14 ? 1 : v)).sort((a, b) => a - b)
    const lowSpan = lowSorted[lowSorted.length - 1] - lowSorted[0]
    if (lowSpan <= 4 && (bestSpan === null || lowSpan < bestSpan)) {
      bestSpan = lowSpan
    }
  }

  return bestSpan
}

function combinationsOf<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = []
  const current: T[] = []

  function backtrack(start: number) {
    if (current.length === k) {
      out.push([...current])
      return
    }
    for (let i = start; i <= items.length - (k - current.length); i += 1) {
      current.push(items[i])
      backtrack(i + 1)
      current.pop()
    }
  }

  backtrack(0)
  return out
}

function findSuitedRoyalDraw(cards: readonly IndexedCard[], targetCount: number): number[] | null {
  const bySuit = new Map<VideoPokerSuit, IndexedCard[]>()
  for (const card of cards) {
    if (!ROYAL_VALUES.has(card.value)) continue
    const list = bySuit.get(card.suit) ?? []
    list.push(card)
    bySuit.set(card.suit, list)
  }

  let best: IndexedCard[] | null = null
  for (const group of bySuit.values()) {
    if (group.length < targetCount) continue
    // If more than targetCount exist, pick highest-ranked cards first
    const candidate = [...group].sort((a, b) => b.value - a.value).slice(0, targetCount)
    if (!best) {
      best = candidate
    } else {
      const score = candidate.reduce((sum, c) => sum + c.value, 0)
      const bestScore = best.reduce((sum, c) => sum + c.value, 0)
      if (score > bestScore) best = candidate
    }
  }

  return best ? best.map((c) => c.index).sort((a, b) => a - b) : null
}

function findSuitedStraightFlushDraw(cards: readonly IndexedCard[], targetCount: number): number[] | null {
  const bySuit = new Map<VideoPokerSuit, IndexedCard[]>()
  for (const card of cards) {
    const list = bySuit.get(card.suit) ?? []
    list.push(card)
    bySuit.set(card.suit, list)
  }

  let bestIndices: number[] | null = null
  let bestScore = -Infinity

  for (const group of bySuit.values()) {
    if (group.length < targetCount) continue
    for (const subset of combinationsOf(group, targetCount)) {
      const span = straightWindowSpan(subset.map((c) => c.value))
      if (span === null) continue
      const highCards = subset.filter((c) => c.value >= HIGH_CARD_MIN).length
      const gaps = span - (targetCount - 1)
      const rankSum = subset.reduce((sum, c) => sum + c.value, 0)
      // Prefer more high cards, fewer internal gaps, and higher overall rank
      const score = highCards * 100 - gaps * 25 + rankSum
      if (score > bestScore) {
        bestScore = score
        bestIndices = subset.map((c) => c.index).sort((a, b) => a - b)
      }
    }
  }

  return bestIndices
}

function findFourToAFlush(cards: readonly IndexedCard[]): number[] | null {
  const bySuit = new Map<VideoPokerSuit, IndexedCard[]>()
  for (const card of cards) {
    const list = bySuit.get(card.suit) ?? []
    list.push(card)
    bySuit.set(card.suit, list)
  }

  for (const group of bySuit.values()) {
    if (group.length === 4) {
      return group.map((c) => c.index).sort((a, b) => a - b)
    }
  }
  return null
}

function findFourToOutsideStraight(cards: readonly IndexedCard[]): number[] | null {
  let bestIndices: number[] | null = null
  let bestHighScore = -Infinity

  for (const subset of combinationsOf(cards, 4)) {
    const sorted = [...subset].sort((a, b) => a.value - b.value)
    const isConsecutive =
      sorted[1].value === sorted[0].value + 1 &&
      sorted[2].value === sorted[1].value + 1 &&
      sorted[3].value === sorted[2].value + 1

    // Open-ended (8 outs) requires 4 consecutive ranks strictly between 2 and K (no Ace on either end)
    if (isConsecutive && sorted[0].value >= 2 && sorted[3].value <= 13) {
      const highCount = sorted.filter((c) => c.value >= HIGH_CARD_MIN).length
      const score = highCount * 20 + sorted[3].value
      if (score > bestHighScore) {
        bestHighScore = score
        bestIndices = subset.map((c) => c.index).sort((a, b) => a - b)
      }
    }
  }

  return bestIndices
}

function findTwoSuitedHighCards(cards: readonly IndexedCard[]): number[] | null {
  const highCards = cards.filter((c) => c.value >= HIGH_CARD_MIN)
  const bySuit = new Map<VideoPokerSuit, IndexedCard[]>()
  for (const card of highCards) {
    const list = bySuit.get(card.suit) ?? []
    list.push(card)
    bySuit.set(card.suit, list)
  }

  let best: IndexedCard[] | null = null
  for (const group of bySuit.values()) {
    if (group.length < 2) continue
    // In 9/6 JoB, suited Q-J / K-J / K-Q have strongest straight-flush equity; pick 2 lowest high cards if 3+ existed
    const candidate = [...group].sort((a, b) => a.value - b.value).slice(0, 2)
    if (!best) {
      best = candidate
    } else {
      const score = candidate[0].value + candidate[1].value
      const bestScore = best[0].value + best[1].value
      if (score > bestScore) best = candidate
    }
  }

  return best ? best.map((c) => c.index).sort((a, b) => a - b) : null
}

function findUnsuitedHighCards(cards: readonly IndexedCard[]): IndexedCard[] {
  const highCards = cards.filter((c) => c.value >= HIGH_CARD_MIN)
  if (highCards.length < 2) return highCards
  // Standard 9/6 JoB rule: with 3+ unsuited high cards (e.g. A-K-Q or K-Q-J),
  // hold the lowest 2 high cards (e.g. J-Q or Q-K) to maximize straight equity.
  return [...highCards].sort((a, b) => a.value - b.value).slice(0, 2)
}

function formatHoldRanks(cards: readonly IndexedCard[], indices: readonly number[]): string {
  return indices.map((idx) => cards[idx]?.rank ?? '').join('-')
}

/**
 * Pure deterministic 9/6 Jacks-or-Better Optimal Hold Coach.
 * Evaluates a 5-card dealt hand against the full canonical 9/6 JoB strategy hierarchy.
 */
export function getVideoPokerOptimalHold(
  rawCards: ReadonlyArray<Pick<VideoPokerCard, 'rank' | 'suit'> & { value?: number }>,
): VideoPokerOptimalHold {
  if (rawCards.length !== 5) {
    return {
      holdIndices: [],
      handCategory: 'Draw 5',
      rationale: 'Deal a complete 5-card hand to compute optimal Jacks-or-Better holds.',
      expectedReturnHint: '0.36× baseline',
    }
  }

  const cards = normalizeCards(rawCards)
  const allIndices = [0, 1, 2, 3, 4]

  const valueGroups = new Map<number, IndexedCard[]>()
  for (const card of cards) {
    const group = valueGroups.get(card.value) ?? []
    group.push(card)
    valueGroups.set(card.value, group)
  }

  const groupsByCount = Array.from(valueGroups.entries()).sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length
    return b[0] - a[0]
  })

  const uniqueSortedValues = Array.from(valueGroups.keys()).sort((a, b) => a - b)
  const isFlush = cards.every((c) => c.suit === cards[0].suit)
  const isStraight = isFiveCardStraight(uniqueSortedValues)

  // 1. Royal Flush
  if (isFlush && isStraight && uniqueSortedValues[0] === 10 && uniqueSortedValues[4] === 14) {
    return {
      holdIndices: allIndices,
      handCategory: 'Royal Flush',
      rationale: 'Pat Royal Flush! Hold all 5 cards to lock in the top 250× jackpot payout.',
      expectedReturnHint: '250.0× locked',
    }
  }

  // 2. Straight Flush
  if (isFlush && isStraight) {
    return {
      holdIndices: allIndices,
      handCategory: 'Straight Flush',
      rationale: 'Pat Straight Flush! Hold all 5 cards to secure the 50× payout.',
      expectedReturnHint: '50.0× locked',
    }
  }

  // 3. Four of a Kind
  if (groupsByCount[0][1].length === 4) {
    const holdIndices = groupsByCount[0][1].map((c) => c.index).sort((a, b) => a - b)
    const quadRank = groupsByCount[0][1][0].rank
    return {
      holdIndices,
      handCategory: '4-of-a-Kind',
      rationale: `Made Four ${quadRank}s! Hold all four matching cards to lock in 25×.`,
      expectedReturnHint: '25.0× locked',
    }
  }

  // 4. 4 to a Royal Flush (beats made Flush, Straight, and Full House in 9/6 JoB strategy)
  const fourRoyal = findSuitedRoyalDraw(cards, 4)
  if (fourRoyal) {
    return {
      holdIndices: fourRoyal,
      handCategory: '4-to-a-Royal',
      rationale: `Hold ${formatHoldRanks(cards, fourRoyal)} suited — chasing the Royal Flush outranks every lower pat hand.`,
      expectedReturnHint: '~18.4× EV (5-coin scale)',
    }
  }

  // 5. Full House
  if (groupsByCount[0][1].length === 3 && groupsByCount[1]?.[1].length === 2) {
    return {
      holdIndices: allIndices,
      handCategory: 'Full House',
      rationale: 'Pat Full House! Hold all 5 cards to lock in the 9× return.',
      expectedReturnHint: '9.0× locked',
    }
  }

  // 6. Flush
  if (isFlush) {
    return {
      holdIndices: allIndices,
      handCategory: 'Flush',
      rationale: 'Pat Flush! Hold all 5 suited cards to lock in the 6× payout.',
      expectedReturnHint: '6.0× locked',
    }
  }

  // 7. Three of a Kind
  if (groupsByCount[0][1].length === 3) {
    const holdIndices = groupsByCount[0][1].map((c) => c.index).sort((a, b) => a - b)
    const tripRank = groupsByCount[0][1][0].rank
    return {
      holdIndices,
      handCategory: '3-of-a-Kind',
      rationale: `Hold trip ${tripRank}s and draw 2 fresh cards for Full House (9×) or Quads (25×) outs.`,
      expectedReturnHint: '~4.30× EV',
    }
  }

  // 8. Straight
  if (isStraight) {
    return {
      holdIndices: allIndices,
      handCategory: 'Straight',
      rationale: 'Pat Straight! Hold all 5 connected cards to secure the 4× payout.',
      expectedReturnHint: '4.0× locked',
    }
  }

  // 9. 4 to a Straight Flush
  const fourStraightFlush = findSuitedStraightFlushDraw(cards, 4)
  if (fourStraightFlush) {
    return {
      holdIndices: fourStraightFlush,
      handCategory: '4-to-a-Straight-Flush',
      rationale: `Hold ${formatHoldRanks(cards, fourStraightFlush)} suited — 1–2 Straight Flush outs plus Flush, Straight, and High Pair equity.`,
      expectedReturnHint: '~3.53× EV',
    }
  }

  // 10. Two Pair
  if (groupsByCount[0][1].length === 2 && groupsByCount[1]?.[1].length === 2) {
    const holdIndices = [...groupsByCount[0][1], ...groupsByCount[1][1]]
      .map((c) => c.index)
      .sort((a, b) => a - b)
    return {
      holdIndices,
      handCategory: 'Two Pair',
      rationale: 'Hold both pairs and draw 1 card to try filling up into a 9× Full House.',
      expectedReturnHint: '~2.60× EV',
    }
  }

  // 11. High Pair (Jacks through Aces)
  if (groupsByCount[0][1].length === 2 && groupsByCount[0][0] >= HIGH_CARD_MIN) {
    const holdIndices = groupsByCount[0][1].map((c) => c.index).sort((a, b) => a - b)
    const pairRank = groupsByCount[0][1][0].rank
    return {
      holdIndices,
      handCategory: 'High Pair (J–A)',
      rationale: `Hold pair of ${pairRank}s — guarantees at least 1× back while drawing 3 for Trips, Two Pair, or Quads.`,
      expectedReturnHint: '~1.54× EV',
    }
  }

  // 12. 3 to a Royal Flush
  const threeRoyal = findSuitedRoyalDraw(cards, 3)
  if (threeRoyal) {
    return {
      holdIndices: threeRoyal,
      handCategory: '3-to-a-Royal',
      rationale: `Hold ${formatHoldRanks(cards, threeRoyal)} suited — Royal, Flush, Straight, and High Pair draws beat 4-to-a-Flush and Low Pairs.`,
      expectedReturnHint: '~1.29× EV',
    }
  }

  // 13. 4 to a Flush
  const fourFlush = findFourToAFlush(cards)
  if (fourFlush) {
    return {
      holdIndices: fourFlush,
      handCategory: '4-to-a-Flush',
      rationale: 'Hold 4 suited cards — 9 flush outs (19.1%) for a 6× payout plus high-card pair backup.',
      expectedReturnHint: '~1.28× EV',
    }
  }

  // 14. Low Pair (2s through 10s)
  if (groupsByCount[0][1].length === 2 && groupsByCount[0][0] < HIGH_CARD_MIN) {
    const holdIndices = groupsByCount[0][1].map((c) => c.index).sort((a, b) => a - b)
    const pairRank = groupsByCount[0][1][0].rank
    return {
      holdIndices,
      handCategory: 'Low Pair',
      rationale: `Hold pair of ${pairRank}s — drawing 3 gives solid Two Pair, Trips, Full House, and Quads equity.`,
      expectedReturnHint: '~0.82× EV',
    }
  }

  // 15. 4 to an Outside Straight
  const fourOutsideStraight = findFourToOutsideStraight(cards)
  if (fourOutsideStraight) {
    return {
      holdIndices: fourOutsideStraight,
      handCategory: '4-to-an-Outside-Straight',
      rationale: `Hold ${formatHoldRanks(cards, fourOutsideStraight)} — open-ended 8-out straight draw (17.0% hit rate for 4×).`,
      expectedReturnHint: '~0.68× EV',
    }
  }

  // 16. 2 Suited High Cards
  const twoSuitedHigh = findTwoSuitedHighCards(cards)
  if (twoSuitedHigh) {
    return {
      holdIndices: twoSuitedHigh,
      handCategory: '2 Suited High Cards',
      rationale: `Hold ${formatHoldRanks(cards, twoSuitedHigh)} suited — combines Jacks-or-Better pair equity with Royal and Flush backdoors.`,
      expectedReturnHint: '~0.60× EV',
    }
  }

  // 17. 3 to a Straight Flush
  const threeStraightFlush = findSuitedStraightFlushDraw(cards, 3)
  if (threeStraightFlush) {
    return {
      holdIndices: threeStraightFlush,
      handCategory: '3-to-a-Straight-Flush',
      rationale: `Hold ${formatHoldRanks(cards, threeStraightFlush)} suited — live Straight Flush, Flush, and Straight combination outs.`,
      expectedReturnHint: '~0.54× EV',
    }
  }

  // 18. 2 Unsuited High Cards
  const unsuitedHigh = findUnsuitedHighCards(cards)
  if (unsuitedHigh.length >= 2) {
    const holdIndices = unsuitedHigh.map((c) => c.index).sort((a, b) => a - b)
    return {
      holdIndices,
      handCategory: '2 Unsuited High Cards',
      rationale: `Hold ${formatHoldRanks(cards, holdIndices)} — two high cards maximize Jacks-or-Better pair and straight draws.`,
      expectedReturnHint: '~0.48× EV',
    }
  }

  // 19. Single High Card
  if (unsuitedHigh.length === 1) {
    const holdIndices = [unsuitedHigh[0].index]
    return {
      holdIndices,
      handCategory: 'Single High Card',
      rationale: `Hold lone ${unsuitedHigh[0].rank} — drawing 4 preserves Jacks-or-Better pair outs over a full redraw.`,
      expectedReturnHint: '~0.46× EV',
    }
  }

  // 20. Draw 5
  return {
    holdIndices: [],
    handCategory: 'Draw 5',
    rationale: 'No pairs, high cards, or live flush/straight draws — discard all 5 for a fresh hand.',
    expectedReturnHint: '~0.36× EV',
  }
}
