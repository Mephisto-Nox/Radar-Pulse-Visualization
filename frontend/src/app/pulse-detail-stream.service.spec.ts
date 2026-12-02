import { describe, expect, it } from 'vitest';
import { DetailPulse, PulseDetailRing, encodePulseArrowBlock } from './pulse-detail-stream.service';

const pulse = (toaNs: bigint, emitterRef = 7): DetailPulse => ({ receiverId: 'RX-01', toaNs, frequencyKHz: 9_410_000,
  pulseWidthNs: 350, powerTenthDbm: -423, aoaHundredthDegree: 14_321, emitterRef });

describe('PulseDetailRing Arrow delta ingestion', () => {
  it('preserves the receiver, common TOA precision and all SoA columns', () => {
    const ring = new PulseDetailRing();
    const result = ring.applyDelta(encodePulseArrowBlock('RX-01', [pulse(9_007_199_254_740_993n)], true));
    expect(result).toEqual({ receiverId: 'RX-01', snapshot: true });
    expect(ring.snapshot('RX-01')).toEqual([pulse(9_007_199_254_740_993n)]);
  });

  it('appends deltas and clears the ring on a resnapshot', () => {
    const ring = new PulseDetailRing();
    ring.applyDelta(encodePulseArrowBlock('RX-01', [pulse(100n), pulse(200n)], true));
    ring.applyDelta(encodePulseArrowBlock('RX-01', [pulse(300n)], false));
    expect(ring.snapshot('RX-01').map(value => value.toaNs)).toEqual([100n, 200n, 300n]);
    ring.applyDelta(encodePulseArrowBlock('RX-02', [pulse(10n)], true));
    expect(ring.snapshot('RX-02').map(value => value.toaNs)).toEqual([10n]);
    expect(ring.size).toBe(1);
  });

  it('rejects malformed Arrow messages', () => {
    const ring = new PulseDetailRing();
    expect(() => ring.applyDelta(new ArrayBuffer(12))).toThrow();
  });
});
