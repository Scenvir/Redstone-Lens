// Keep legacy transport sequences unchanged for recordings without a seed.
export const defaultSeed = 0x52f06d
export function validSeed(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 0xffffffff
}

// Java LegacyRandomSource for TNT. Split the 48-bit state into two 24-bit
// words so all intermediate products and carries fit exactly in a double.
export class BlastRandom {
  private high: number
  private low: number
  constructor(seed: number) {
    if (!validSeed(seed)) throw RangeError('模拟种子必须是 0 到 4294967295 的整数')
    this.high = (seed >>> 24) ^ 0x05de
    this.low = (seed & 0xffffff) ^ 0xece66d
  }
  private bits(n: number) {
    const product = this.low * 0xece66d + 11
    this.high =
      (this.high * 0xece66d + this.low * 0x05de + Math.floor(product / 0x1000000)) & 0xffffff
    this.low = product & 0xffffff
    return n <= 24 ? this.high >>> (24 - n) : this.high * 2 ** (n - 24) + (this.low >>> (48 - n))
  }
  float() {
    return this.bits(24) / 0x1000000
  }
  double() {
    return (this.bits(26) * 0x8000000 + this.bits(27)) / 0x20000000000000
  }
  int(bound: number) {
    if ((bound & (bound - 1)) === 0) return Math.floor((bound * this.bits(31)) / 0x80000000)
    for (;;) {
      const r = this.bits(31),
        v = r % bound
      if (r - v + bound - 1 < 0x80000000) return v
    }
  }
}
