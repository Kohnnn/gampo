// Backwards-compatible Blackjack wrapper over the shared `gameLedger.js`
// authority bridge (`gampo_authority` IndexedDB database).

import {
    readAuthoritySnapshot,
    recordGameAuthorityFinal,
    resetGameAuthorityHandleForTests,
} from './gameLedger.js'

export const readBlackjackAuthoritySnapshot = readAuthoritySnapshot

export async function recordBlackjackAuthorityFinal({
    roundId,
    stake,
    payout,
    balanceBeforeRound,
    selected,
    exitKind,
}) {
    return recordGameAuthorityFinal({
        gameId: 'blackjack',
        roundId,
        label: 'Blackjack',
        stake,
        payout,
        balanceBeforeRound,
        selected,
        exitKind,
    })
}

export const resetBlackjackAuthorityHandleForTests = resetGameAuthorityHandleForTests
