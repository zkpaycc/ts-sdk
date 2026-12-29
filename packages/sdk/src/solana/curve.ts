// Constants of the twisted Edwards curve in RFC 8032, section 5.1.3.
const ED25519_P =
  57896044618658097711785492504343953926634992332820282019728792003956564819949n;
const ED25519_D =
  37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const ED25519_RM1 =
  19681161376707505956807079304988542015446066515923890162744021073123829784752n;

function modP(a: bigint): bigint {
  const r = a % ED25519_P;
  return r >= 0n ? r : r + ED25519_P;
}

function pow2ModP(x: bigint, times: number): bigint {
  let r = x;
  for (let i = 0; i < times; i += 1) {
    r = (r * r) % ED25519_P;
  }
  return r;
}

function powPMinus5Over8(x: bigint): bigint {
  const x2 = (x * x) % ED25519_P;
  const b2 = (x2 * x) % ED25519_P;
  const b4 = (pow2ModP(b2, 2) * b2) % ED25519_P;
  const b5 = (pow2ModP(b4, 1) * x) % ED25519_P;
  const b10 = (pow2ModP(b5, 5) * b5) % ED25519_P;
  const b20 = (pow2ModP(b10, 10) * b10) % ED25519_P;
  const b40 = (pow2ModP(b20, 20) * b20) % ED25519_P;
  const b80 = (pow2ModP(b40, 40) * b40) % ED25519_P;
  const b160 = (pow2ModP(b80, 80) * b80) % ED25519_P;
  const b240 = (pow2ModP(b160, 80) * b80) % ED25519_P;
  const b250 = (pow2ModP(b240, 10) * b10) % ED25519_P;
  return (pow2ModP(b250, 2) * x) % ED25519_P;
}

function uvRatio(u: bigint, v: bigint): bigint | null {
  const v3 = modP(v * v * v);
  const v7 = modP(v3 * v3 * v);
  const pow = powPMinus5Over8(modP(u * v7));
  let x = modP(u * v3 * pow);
  const vx2 = modP(v * x * x);
  const root1 = x;
  const root2 = modP(x * ED25519_RM1);
  const useRoot1 = vx2 === u;
  const useRoot2 = vx2 === modP(-u);
  if (useRoot1) {
    x = root1;
  } else if (useRoot2) {
    x = root2;
  } else {
    return null;
  }
  if ((x & 1n) === 1n) {
    x = modP(-x);
  }
  return x;
}

/** Has to decide like `curve25519-dalek`, which the Solana runtime uses. */
export function isOnEd25519Curve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) {
    return false;
  }
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) {
    const rawByte = bytes[i] ?? 0;
    const masked = i === 31 ? rawByte & 0x7f : rawByte;
    y = (y << 8n) | BigInt(masked);
  }
  const y2 = modP(y * y);
  const u = modP(y2 - 1n);
  const v = modP(ED25519_D * y2 + 1n);
  const x = uvRatio(u, v);
  if (x === null) {
    return false;
  }
  const lastByte = bytes[31] ?? 0;
  if (x === 0n && (lastByte & 0x80) !== 0) {
    return false;
  }
  return true;
}
