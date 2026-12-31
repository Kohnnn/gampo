import { describe, expect, it } from 'vitest'
import {
  getFairnessState,
  nextFloat,
  nextInt,
  nextRange,
  nextRoll,
  rotateSeeds,
  shuffle,
  verifyRoll,
  verifyRollAsync,
} from '../rng'

describe('core/rng', () => {
  it('produces deterministic rolls for identical inputs', async () => {
    const serverSeed = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
    const clientSeed = 'client-seed-0001'
    const first = verifyRoll(serverSeed, clientSeed, 7, 'hilo')
    const second = verifyRoll(serverSeed, clientSeed, 7, 'hilo')
    const asyncRoll = await verifyRollAsync(serverSeed, clientSeed, 7, 'hilo')

    expect(first).toBe(second)
    expect(asyncRoll).toBe(first)
    expect(first).toBeGreaterThanOrEqual(0)
    expect(first).toBeLessThan(1)
  })

  it('diverges when scope label or nonce changes', () => {
    const serverSeed = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    const clientSeed = 'fair-client-seed'

    const base = verifyRoll(serverSeed, clientSeed, 1, 'dice')
    const differentNonce = verifyRoll(serverSeed, clientSeed, 2, 'dice')
    const differentScope = verifyRoll(serverSeed, clientSeed, 1, 'hilo')

    expect(differentNonce).not.toBe(base)
    expect(differentScope).not.toBe(base)
  })

  it('auto-increments nonce so consecutive nextRoll/nextInt calls with same label are independent', () => {
    rotateSeeds('monotonic-nonce-test')
    const initialNonce = getFairnessState().nonce
    expect(initialNonce).toBe(0)

    const receiptA = nextRoll('rps:opponent')
    const receiptB = nextRoll('rps:opponent')

    expect(receiptA.nonce).toBe(1)
    expect(receiptB.nonce).toBe(2)
    expect(receiptA.digest).not.toBe(receiptB.digest)
    expect(receiptA.roll).not.toBe(receiptB.roll)

    const samples = Array.from({ length: 40 }, () => nextInt('guess:100:target', 100))
    const uniqueValues = new Set(samples)
    expect(uniqueValues.size).toBeGreaterThan(10)
  })

  it('keeps nextInt strictly within [0, max - 1] bounds', () => {
    for (let max = 1; max <= 20; max += 1) {
      for (let trial = 0; trial < 25; trial += 1) {
        const value = nextInt(`bounds:${max}:${trial}`, max)
        expect(Number.isInteger(value)).toBe(true)
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThan(max)
      }
    }

    expect(nextInt('bounds:zero', 0)).toBe(0)
    expect(nextInt('bounds:neg', -5)).toBe(0)
  })

  it('keeps nextFloat in [0, 1) and nextRange within [min, max)', () => {
    for (let i = 0; i < 30; i += 1) {
      const f = nextFloat('float-bounds')
      expect(f).toBeGreaterThanOrEqual(0)
      expect(f).toBeLessThan(1)

      const r = nextRange('range-bounds', 10, 25)
      expect(r).toBeGreaterThanOrEqual(10)
      expect(r).toBeLessThan(25)
    }
  })

  it('preserves full permutation without mutating input in shuffle', () => {
    const source = Array.from({ length: 52 }, (_, idx) => `card-${idx}`)
    const snapshot = [...source]

    const first = shuffle('deck:test', source)
    const second = shuffle('deck:test', source)

    expect(source).toEqual(snapshot)
    expect(first).toHaveLength(52)
    expect(second).toHaveLength(52)
    expect([...first].sort()).toEqual([...source].sort())
    expect([...second].sort()).toEqual([...source].sort())
    expect(first).not.toEqual(second)
  })

  it('tracks previousServerSeed and resets nonce on rotateSeeds', () => {
    const before = getFairnessState()
    nextRoll('rotate:check')
    expect(getFairnessState().nonce).toBeGreaterThan(0)

    const rotated = rotateSeeds('custom-client-seed')
    expect(rotated.previousServerSeed).toBe(before.serverSeed)
    expect(rotated.serverSeed).not.toBe(before.serverSeed)
    expect(rotated.clientSeed).toBe('custom-client-seed')
    expect(rotated.nonce).toBe(0)
  })
})
