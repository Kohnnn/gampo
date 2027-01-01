import { createHash, createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  createSeededStream,
  deriveCursorBytes,
  deriveCursorFloat,
  generateSeedHex,
  getFairnessState,
  hmacSha256Bytes,
  hmacSha256Hex,
  nextFloat,
  nextInt,
  nextRange,
  nextRoll,
  rotateSeeds,
  sha256Hex,
  shuffle,
  verifyHmacRoll,
  verifyHmacRollAsync,
  verifyRoll,
  verifyRollAsync,
} from '../core/rng'

const FIXED_SERVER_SEED = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'
const FIXED_CLIENT_SEED = 'gampo-qa-client-seed-2027'

describe('Provable Fairness: SHA-256 & RFC 2104 HMAC-SHA256 primitives', () => {
  it('matches NIST FIPS 180-4 SHA-256 test vectors and Node crypto across block boundaries', () => {
    const vectors: Array<[string, string]> = [
      ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
      ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
      ['a'.repeat(55), createHash('sha256').update('a'.repeat(55)).digest('hex')],
      ['a'.repeat(56), createHash('sha256').update('a'.repeat(56)).digest('hex')],
      ['a'.repeat(64), createHash('sha256').update('a'.repeat(64)).digest('hex')],
      ['a'.repeat(129), createHash('sha256').update('a'.repeat(129)).digest('hex')],
      ['gampo-utf8-♠♥♦♣-🎰', createHash('sha256').update('gampo-utf8-♠♥♦♣-🎰').digest('hex')],
    ]

    for (const [input, expected] of vectors) {
      expect(sha256Hex(input)).toBe(expected)
    }
  })

  it('matches RFC 4231 HMAC-SHA256 official test vectors including keys longer than block size (64 bytes)', () => {
    // RFC 4231 Test Case 1: 20 bytes of 0x0b, data = "Hi There"
    const tc1Key = new Uint8Array(20).fill(0x0b)
    const tc1Data = new TextEncoder().encode('Hi There')
    expect(Buffer.from(hmacSha256Bytes(tc1Key, tc1Data)).toString('hex')).toBe(
      'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
    )

    // RFC 4231 Test Case 2: key = "Jefe", data = "what do ya want for nothing?"
    expect(hmacSha256Hex('Jefe', 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    )

    // RFC 4231 Test Case 6: 131 bytes of 0xaa (exceeds 64-byte SHA-256 block size!)
    const tc6Key = new Uint8Array(131).fill(0xaa)
    const tc6Data = new TextEncoder().encode('Test Using Larger Than Block-Size Key - Hash Key First')
    expect(Buffer.from(hmacSha256Bytes(tc6Key, tc6Data)).toString('hex')).toBe(
      '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54',
    )

    // Cross-check arbitrary long seed strings against Node crypto.createHmac
    const longKey = 'k'.repeat(96)
    const msg = `${FIXED_CLIENT_SEED}:42:0:roulette`
    const nodeHex = createHmac('sha256', longKey).update(msg).digest('hex')
    expect(hmacSha256Hex(longKey, msg)).toBe(nodeHex)
  })

  it('matches WebCrypto verifyRollAsync and verifyHmacRollAsync bit-for-bit across nonces, cursors, and scopes', async () => {
    const scopes = ['', 'dice', 'roulette', 'plinko', 'blackjack', 'slots']
    for (let nonce = 0; nonce < 15; nonce += 1) {
      const scope = scopes[nonce % scopes.length]
      const syncSha = verifyRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, nonce, scope)
      const asyncSha = await verifyRollAsync(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, nonce, scope)
      expect(syncSha).toBe(asyncSha)
      expect(syncSha).toBeGreaterThanOrEqual(0)
      expect(syncSha).toBeLessThan(1)

      for (const cursor of [0, 1, 7, 8, 9, 15, 16, 31]) {
        const syncHmac = verifyHmacRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, nonce, scope, cursor)
        const asyncHmac = await verifyHmacRollAsync(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, nonce, scope, cursor)
        expect(syncHmac).toBe(asyncHmac)
        expect(syncHmac).toBeGreaterThanOrEqual(0)
        expect(syncHmac).toBeLessThan(1)
      }
    }
  })
})

describe('Provable Fairness: Seed -> Cursor -> Outcome Reproducibility & Nonce Monotonicity', () => {
  it('derives 32 independent deterministic cursor floats across 4 HMAC-SHA256 blocks without collisions', () => {
    const floatsA = Array.from({ length: 32 }, (_, cursor) =>
      deriveCursorFloat(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 1, cursor, 'plinko'),
    )
    const floatsB = Array.from({ length: 32 }, (_, cursor) =>
      deriveCursorFloat(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 1, cursor, 'plinko'),
    )
    expect(floatsA).toEqual(floatsB)
    expect(new Set(floatsA).size).toBe(32)

    // Verify block boundary: cursors 0..7 come from round 0, cursors 8..15 from round 1
    const block0 = deriveCursorBytes(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 1, 0, 'plinko')
    const block1 = deriveCursorBytes(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 1, 1, 'plinko')
    expect(block0).toHaveLength(32)
    expect(block1).toHaveLength(32)
    expect(Buffer.from(block0).equals(Buffer.from(block1))).toBe(false)

    // Changing any single parameter (serverSeed, clientSeed, nonce, cursor, scope) diverges
    const base = deriveCursorFloat(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 5, 3, 'mines')
    expect(deriveCursorFloat(`${FIXED_SERVER_SEED}0`, FIXED_CLIENT_SEED, 5, 3, 'mines')).not.toBe(base)
    expect(deriveCursorFloat(FIXED_SERVER_SEED, `${FIXED_CLIENT_SEED}!`, 5, 3, 'mines')).not.toBe(base)
    expect(deriveCursorFloat(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 6, 3, 'mines')).not.toBe(base)
    expect(deriveCursorFloat(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 5, 4, 'mines')).not.toBe(base)
    expect(deriveCursorFloat(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 5, 3, 'tower')).not.toBe(base)
  })

  it('enforces strict +1 nonce monotonicity and retroactive serverSeedHash verification across seed rotations', () => {
    const initial = rotateSeeds('qa-rotation-seed-1')
    expect(initial.nonce).toBe(0)
    const committedHash = sha256Hex(initial.serverSeed)

    const receipts = Array.from({ length: 25 }, (_, i) => nextRoll(`game-${i % 5}`))
    receipts.forEach((receipt, idx) => {
      expect(receipt.nonce).toBe(idx + 1)
      expect(receipt.serverSeedHash).toBe(committedHash)
      expect(receipt.clientSeed).toBe('qa-rotation-seed-1')
      expect(receipt.roll).toBe(verifyRoll(initial.serverSeed, initial.clientSeed, receipt.nonce, String(receipt.game)))
    })

    expect(getFairnessState().nonce).toBe(25)

    // Rotate seeds -> reveals previousServerSeed so every past receipt can be audited
    const afterRotate = rotateSeeds('qa-rotation-seed-2')
    expect(afterRotate.nonce).toBe(0)
    expect(afterRotate.previousServerSeed).toBe(initial.serverSeed)
    expect(sha256Hex(afterRotate.previousServerSeed!)).toBe(committedHash)
    for (const receipt of receipts) {
      expect(
        verifyRoll(afterRotate.previousServerSeed!, receipt.clientSeed, receipt.nonce, String(receipt.game)),
      ).toBe(receipt.roll)
    }
  })

  it('keeps createSeededStream 100% reproducible, isolated from global state, and monotonically nonced', () => {
    const globalBefore = getFairnessState()
    const streamA = createSeededStream(FIXED_SERVER_SEED, FIXED_CLIENT_SEED)
    const streamB = createSeededStream(FIXED_SERVER_SEED, FIXED_CLIENT_SEED)

    const seqA = Array.from({ length: 20 }, (_, i) => streamA.nextRoll(`scope:${i}`))
    const seqB = Array.from({ length: 20 }, (_, i) => streamB.nextRoll(`scope:${i}`))

    expect(seqA).toEqual(seqB)
    expect(streamA.getNonce()).toBe(20)
    expect(streamA.serverSeedHash).toBe(sha256Hex(FIXED_SERVER_SEED))
    expect(getFairnessState()).toEqual(globalBefore)

    // Verify deck shuffle determinism on isolated streams
    const deck = Array.from({ length: 52 }, (_, i) => i)
    expect(streamA.shuffle('deck', deck)).toEqual(streamB.shuffle('deck', deck))
  })

  it('sanitizes NaN, Infinity, negative, and reversed inputs without ever producing NaN or out-of-range outputs', () => {
    expect(Number.isFinite(verifyRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, Number.NaN, 'dice'))).toBe(true)
    expect(Number.isFinite(verifyRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, Number.POSITIVE_INFINITY, 'dice'))).toBe(true)
    expect(verifyRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, -99, 'dice')).toBe(
      verifyRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 0, 'dice'),
    )
    expect(Number.isFinite(verifyHmacRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, Number.NaN, 'dice', Number.NaN))).toBe(true)
    expect(verifyHmacRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, -5, 'dice', -3)).toBe(
      verifyHmacRoll(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, 0, 'dice', 0),
    )

    expect(nextInt('edge:nan', Number.NaN)).toBe(0)
    expect(nextInt('edge:inf', Number.POSITIVE_INFINITY)).toBe(0)
    expect(nextInt('edge:neg', -42)).toBe(0)
    expect(nextInt('edge:zero', 0)).toBe(0)

    expect(nextRange('edge:nan', Number.NaN, 10)).toBe(0)
    expect(nextRange('edge:inf', 0, Number.POSITIVE_INFINITY)).toBe(0)
    const swapped = nextRange('edge:swapped', 50, 10)
    expect(swapped).toBeGreaterThanOrEqual(10)
    expect(swapped).toBeLessThan(50)

    expect(generateSeedHex(Number.NaN)).toHaveLength(64)
    expect(generateSeedHex(0)).toHaveLength(2)
    expect(nextFloat('edge:float')).toBeGreaterThanOrEqual(0)
  })

  it('passes deterministic chi-square uniformity and autocorrelation tests on 10,000 HMAC cursor floats and 6,000 shuffles', () => {
    const N = 10_000
    const K = 20
    const bins = new Array<number>(K).fill(0)
    let sum = 0
    let sumPrevCur = 0
    let prev = 0

    for (let i = 0; i < N; i += 1) {
      const u = deriveCursorFloat(FIXED_SERVER_SEED, FIXED_CLIENT_SEED, Math.floor(i / 8), i % 8, 'uniform')
      const bucket = Math.min(K - 1, Math.floor(u * K))
      bins[bucket] += 1
      sum += u
      if (i > 0) sumPrevCur += (u - 0.5) * (prev - 0.5)
      prev = u
    }

    const expected = N / K
    const chiSquare = bins.reduce((acc, count) => acc + ((count - expected) ** 2) / expected, 0)
    // df = 19, critical value at alpha = 0.001 is 43.82 (alpha = 0.01 is 36.19)
    expect(chiSquare).toBeLessThan(36.19)

    const mean = sum / N
    const zMean = Math.abs(mean - 0.5) / Math.sqrt(1 / (12 * N))
    expect(zMean).toBeLessThan(3.5)

    // Lag-1 autocorrelation should be near 0
    const lag1 = (sumPrevCur / (N - 1)) / (1 / 12)
    expect(Math.abs(lag1)).toBeLessThan(0.05)

    // Fisher-Yates shuffle positional uniformity (6 elements -> 6x6 position matrix)
    const stream = createSeededStream(FIXED_SERVER_SEED, 'shuffle-chi2')
    const M = 6_000
    const posCounts = Array.from({ length: 6 }, () => new Array<number>(6).fill(0))
    const baseItems = [0, 1, 2, 3, 4, 5]
    for (let trial = 0; trial < M; trial += 1) {
      const perm = stream.shuffle('perm', baseItems)
      perm.forEach((item, pos) => {
        posCounts[item][pos] += 1
      })
    }
    const expPos = M / 6
    for (let item = 0; item < 6; item += 1) {
      const itemChi2 = posCounts[item].reduce((acc, c) => acc + ((c - expPos) ** 2) / expPos, 0)
      // df = 5, alpha = 0.01 critical value = 15.09
      expect(itemChi2).toBeLessThan(15.09)
    }

    // Verify global shuffle preserves bijection without mutating input
    const frozen = [1, 2, 3, 4, 5, 6]
    const out = shuffle('global:perm', frozen)
    expect(frozen).toEqual([1, 2, 3, 4, 5, 6])
    expect([...out].sort((a, b) => a - b)).toEqual(frozen)
  })
})
