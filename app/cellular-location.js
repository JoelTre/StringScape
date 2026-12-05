/* Choose the most specific GO cellular-component location without claiming a primary location. */
(function (root) {
    'use strict';
    function create(data) {
        const aliases = new Map();
        for (const [id, entry] of Object.entries(data)) {
            aliases.set(id, id);
            for (const alt of entry[2] || []) aliases.set(alt, id);
        }
        const ancestorCache = new Map();
        function ancestors(id, includePartOf) {
            const key = `${id}:${includePartOf}`;
            if (ancestorCache.has(key)) return ancestorCache.get(key);
            const found = new Set();
            const pending = [id];
            while (pending.length) {
                const current = pending.pop();
                const entry = data[current];
                if (!entry) continue;
                for (const parent of includePartOf ? [...entry[0], ...entry[1]] : entry[0]) {
                    if (!found.has(parent)) { found.add(parent); pending.push(parent); }
                }
            }
            ancestorCache.set(key, found);
            return found;
        }
        // These display rules deliberately use GO IDs, not descriptions. They do not
        // assert that the discarded annotation is false or less well supported.
        const genericMembrane = new Set(['GO:0016020', 'GO:0016021', 'GO:0031224']);
        const namedOrganelles = new Set(['GO:0005739', 'GO:0009507',
            'GO:0005783', 'GO:0005794', 'GO:0005773', 'GO:0005777']);
        function isNamedOrganelle(id) {
            const parents = ancestors(id, true);
            return [...namedOrganelles].some(root => id === root || parents.has(root));
        }
        function explain(records, options = {}) {
            const terms = new Map();
            const rejected = [];
            const steps = [];
            const bacterial = ['562', '511145'].includes(String(options.taxonId || ''));
            for (const row of records) {
                const id = aliases.get(String(row.term || '').trim());
                if (!id) continue;
                const parents = ancestors(id, false);
                if (bacterial && (id === 'GO:0005634' || parents.has('GO:0005634'))) {
                    rejected.push(id);
                    continue;
                }
                if (id === 'GO:0005575' || id === 'GO:0032991' || parents.has('GO:0032991')) continue;
                if (!terms.has(id)) terms.set(id, String(row.description || '').trim());
            }
            if (rejected.length) {
                // The export does not say whether these broad terms were added only
                // through the rejected nucleus annotation. Exclude them cautiously
                // and report the ambiguity rather than claim they are unsupported.
                const broad = ['GO:0043226', 'GO:0043227', 'GO:0043229', 'GO:0043231'];
                for (const id of broad) if (rejected.some(term => ancestors(term, true).has(id))) terms.delete(id);
                steps.push('Excluded nuclear terms for E. coli and their broad organelle ancestors; the ancestors may also have independent support.');
            }
            const ids = [...terms.keys()];
            let specific = ids.filter(id => !ids.some(other => other !== id && ancestors(other, true).has(id)));
            const inputTerms = specific.map(id => ({ id, description: terms.get(id) || id }));
            if (specific.includes('GO:0022626')) {
                specific = specific.filter(id => id !== 'GO:0022626');
                if (!specific.includes('GO:0005829')) specific.push('GO:0005829');
                terms.set('GO:0005829', 'Cytosol');
                steps.push('Mapped cytosolic ribosome to cytosol for display.');
            }
            function suppress(idsToRemove, reason) {
                const before = specific.length;
                specific = specific.filter(id => !idsToRemove.includes(id));
                if (specific.length !== before) steps.push(reason);
            }
            const has = id => specific.includes(id);
            if (specific.some(isNamedOrganelle)) suppress([...genericMembrane], 'Preferred a named organelle over a generic membrane term.');
            if (has('GO:0009279')) suppress(['GO:0071944'], 'Preferred cell outer membrane over cell periphery.');
            if (has('GO:0009535') || has('GO:0009543')) suppress(['GO:0031984'], 'Preferred the specific chloroplast thylakoid term over organelle subcompartment.');
            if (specific.some(id => id !== 'GO:0005622' && ancestors(id, true).has('GO:0110165')))
                suppress(['GO:0005622'], 'Preferred a more informative cellular component over intracellular anatomical structure.');
            if (has('GO:0005634') && has('GO:0000785')) suppress(['GO:0000785'], 'Displayed chromatin and nucleus as nucleus.');
            if (bacterial && has('GO:0098567')) suppress(['GO:0030288', 'GO:0042597'], 'Preferred the explicitly annotated periplasmic side of the plasma membrane.');
            if (bacterial && has('GO:0009898')) suppress(['GO:0005829'], 'Preferred the explicitly annotated cytoplasmic side of the plasma membrane.');
            // Use COMPARTMENTS only to break the specified adjacent-compartment pairs.
            // GOCC IDs refer to GO terms; normalize them before consulting the ontology.
            if (bacterial && specific.length === 2) {
                const branch = id => {
                    if (id === 'GO:0005829') return 'cytosol';
                    if (id === 'GO:0030288' || id === 'GO:0042597') return 'periplasm';
                    if (id === 'GO:0005886') return 'plasma membrane';
                    if (genericMembrane.has(id)) return 'membrane';
                    return null;
                };
                const pair = specific.map(branch);
                const allowed = pair.includes('plasma membrane') && pair.includes('periplasm') ||
                    pair.includes('cytosol') && (pair.includes('membrane') || pair.includes('plasma membrane'));
                if (allowed) {
                    const sourceIds = (options.compartments || []).map(row => aliases.get(String(row.term || '').trim().replace(/^GOCC:/i, 'GO:'))).filter(Boolean);
                    const supported = specific.map(id => sourceIds.some(source => {
                        const target = branch(id);
                        if (target === 'periplasm') return source === 'GO:0042597' || source === 'GO:0030288' || ancestors(source, true).has('GO:0042597');
                        if (target === 'membrane') return genericMembrane.has(source);
                        return source === id || ancestors(source, true).has(id);
                    }));
                    if (supported.filter(Boolean).length === 1) {
                        const chosen = specific[supported.indexOf(true)];
                        const chosenBranch = branch(chosen);
                        const missingBranch = pair[supported.indexOf(false)];
                        specific = [chosen];
                        steps.push(`COMPARTMENTS includes ${chosenBranch} and not ${missingBranch}; used as a display tie-breaker.`);
                    }
                }
            }
            const locations = [...new Set(specific.map(id => terms.get(id) || id))];
            const label = locations.length ? locations.join('; ') : 'N/A';
            if (locations.length > 1) steps.push('These locations come from the protein’s Cellular Component (Gene Ontology) annotations, after applying the specificity and display rules.');
            else if (!steps.length) steps.push(specific.length ? 'Selected the most specific eligible GO term.' : 'No eligible GO location term was found.');
            return { label, locations, terms: inputTerms, rules: steps };
        }
        function choose(records, options) { return explain(records, options).label; }
        // Only directly assigned locations vote; suggestions never feed back into this calculation.
        function suggest(values, links) {
            const neighbours = new Map();
            const endpoint = value => typeof value === 'object' && value !== null ? value.id : value;
            for (const link of links) {
                const a = endpoint(link.source), b = endpoint(link.target);
                if (a == null || b == null || a === b) continue;
                if (!neighbours.has(a)) neighbours.set(a, new Set());
                if (!neighbours.has(b)) neighbours.set(b, new Set());
                neighbours.get(a).add(b); neighbours.get(b).add(a);
            }
            const result = new Map();
            for (const [id, adjacent] of neighbours) {
                const own = String(values.get(id) || '').trim();
                if (own && own !== 'N/A') continue;
                const counts = new Map(); let total = 0;
                for (const other of adjacent) {
                    const raw = String(values.get(other) || '').trim();
                    if (!raw || raw === 'N/A') continue;
                    const locations = new Set(raw.split('; ').filter(Boolean));
                    if (!locations.size) continue;
                    total++;
                    for (const location of locations) counts.set(location, (counts.get(location) || 0) + 1);
                }
                const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
                const winner = ranked.length && ranked[0][1] > total / 2 && (ranked.length === 1 || ranked[0][1] > ranked[1][1]);
                result.set(id, { location: winner ? ranked[0][0] : null, count: winner ? ranked[0][1] : 0, total, counts: ranked });
            }
            return result;
        }
        return { choose, explain, suggest };
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = { create };
    else root.CellularLocation = create(root.GO_CELLULAR_COMPONENT_DATA);
})(typeof window !== 'undefined' ? window : globalThis);
