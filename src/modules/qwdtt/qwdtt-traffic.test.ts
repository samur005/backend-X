import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { qwdttCounterDelta } from './qwdtt-traffic';

describe('qwdttCounterDelta', () => {
    it('counts nothing on first sighting', () => {
        assert.equal(qwdttCounterDelta(undefined, { up: 500n, down: 900n }), 0n);
    });
    it('counts growth since the previous poll of the same node', () => {
        assert.equal(qwdttCounterDelta({ up: 100n, down: 200n }, { up: 150n, down: 260n }), 110n);
    });
    it('counts nothing when the counter did not move (client offline)', () => {
        assert.equal(qwdttCounterDelta({ up: 100n, down: 200n }, { up: 100n, down: 200n }), 0n);
    });
    it('treats a lower value as a node counter reset', () => {
        assert.equal(qwdttCounterDelta({ up: 100n, down: 200n }, { up: 5n, down: 7n }), 12n);
    });
    it('does not re-add traffic when nodes report different totals', () => {
        // regression: one shared baseline flipped between node A and node B
        const base = new Map<string, { up: bigint; down: bigint }>();
        let total = 0n;
        const polls = [
            ['A', { up: 0n, down: 0n }],
            ['B', { up: 171n, down: 501n }],
        ] as const;
        for (let round = 0; round < 5; round++) {
            for (const [node, cur] of polls) {
                total += qwdttCounterDelta(base.get(node), cur);
                base.set(node, cur);
            }
        }
        assert.equal(total, 0n);
    });
});
