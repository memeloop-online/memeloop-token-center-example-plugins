import { describe, expect, it } from 'vitest';
import { normalizeFrontierPhysics } from '../src/server/frontierPhysics.js';
import { InvalidPayloadError } from '../src/server/normalizers.js';
import { fixtureText } from './testUtils.js';

const html = fixtureText('frontierphysics.html');

describe('FrontierPhysics audited board', () => {
  it('preserves all 33 configurations, explicit percent units and scheduled sample counts', () => {
    const { sourceUpdatedAt, rows } = normalizeFrontierPhysics(html);
    expect(sourceUpdatedAt).toBe('2026-09-07T00:00:00.000Z');
    expect(rows).toHaveLength(33);
    expect(rows[0]).toMatchObject({ model: 'Synthetic model 32', harness: 'Mock harness & tools',
      confidenceHalfWidth: 2.3 / 100, scheduledRuns: 168, taskCount: 56 });
    expect(rows[0]?.passRate).toBeCloseTo(0.323);
    expect(rows.at(-2)?.passRate).toBe(0.006);
    expect(rows.at(-1)?.passRate).toBe(0);
  });

  it.each([
    ['partial board', html.replace('33 configurations', '34 configurations')],
    ['duplicate configuration', html.replace('Synthetic model 01', 'Synthetic model 00')],
    ['changed unit', html.replace('pass rates in percent', 'pass rates')],
    ['leading zero in audit day', html.replace('7 September', '07 September')],
    ['misplaced interval', html.replace('± <!-- -->2.3', '2.3')],
    ['invalid date', html.replace('7 September', '31 September')],
    ['nonleaderboard HTML', '<html><body>Log in</body></html>'],
  ])('fails closed on %s', (_, payload) => {
    expect(() => normalizeFrontierPhysics(payload)).toThrow(InvalidPayloadError);
  });
});
