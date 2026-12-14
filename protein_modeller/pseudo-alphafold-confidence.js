/* Confidence transfer for a target-to-template sequence alignment. */
(function (root) {
    'use strict';

    // Each entry is the zero-based template position, or null for an insertion.
    function transferPlddt(mapping, templatePlddt) {
        if (!Array.isArray(mapping) || !Array.isArray(templatePlddt)) throw new Error('Invalid template confidence data.');
        return mapping.map(value => {
            if (value === null) return 0;
            if (!Number.isInteger(value) || value < 0 || value >= templatePlddt.length) return null;
            return Number.isFinite(templatePlddt[value]) ? templatePlddt[value] : null;
        });
    }

    // Preserve PAE direction: interpolation is performed independently on both axes.
    function transferConfidence(mapping, templatePlddt, templatePae) {
        if (!Array.isArray(mapping) || !Array.isArray(templatePlddt) || !Array.isArray(templatePae)) {
            throw new Error('Invalid template confidence data.');
        }
        const size = templatePae.length;
        if (templatePae.some(row => !Array.isArray(row) || row.length !== size)) throw new Error('Invalid template confidence data.');
        const anchors = mapping.map(value => Number.isInteger(value) && value >= 0 && value < size ? value : null);
        const weights = anchors.map((value, index) => {
            if (value !== null) return [[value, 1]];
            let left = index - 1, right = index + 1;
            while (left >= 0 && anchors[left] === null) left--;
            while (right < anchors.length && anchors[right] === null) right++;
            if (left < 0 && right === anchors.length) return [];
            if (left < 0) return [[anchors[right], 1]];
            if (right === anchors.length) return [[anchors[left], 1]];
            const fraction = (index - left) / (right - left);
            return [[anchors[left], 1 - fraction], [anchors[right], fraction]];
        });
        const plddt = transferPlddt(mapping, templatePlddt);
        const pae = weights.map(row => weights.map(column => {
            if (!row.length || !column.length) return null;
            let result = 0;
            for (const [i, wi] of row) for (const [j, wj] of column) {
                const value = templatePae[i]?.[j];
                if (!Number.isFinite(value)) return null;
                result += wi * wj * value;
            }
            return result;
        }));
        return {plddt, pae};
    }
    const api = {transferConfidence, transferPlddt};
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.PseudoAlphaFoldConfidence = api;
})(globalThis);
