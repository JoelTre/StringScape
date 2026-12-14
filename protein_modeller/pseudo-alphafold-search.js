/* Select a template without treating a search or lookup error as no hits. */
(function (root) {
    'use strict';

    function waitForPoll(ms, signal) {
        return new Promise((resolve, reject) => {
            if (signal?.aborted) {reject(signal.reason || new DOMException('Aborted', 'AbortError')); return;}
            const onAbort = () => {clearTimeout(timer); reject(signal.reason || new DOMException('Aborted', 'AbortError'));};
            const timer = setTimeout(() => {signal?.removeEventListener('abort', onAbort); resolve();}, ms);
            signal?.addEventListener('abort', onAbort, {once:true});
        });
    }

    async function searchUniProtBlast(sequence, {email, signal, fetch: request = fetch,
        parseXml = text => new DOMParser().parseFromString(text, 'application/xml'),
        sleep = waitForPoll, maxPolls = Infinity, onPoll = () => {}} = {}) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '')) throw new Error('A contact email is required for UniProt BLAST');
        const base = 'https://www.ebi.ac.uk/Tools/services/rest/ncbiblast';
        const response = await request(`${base}/run`, {method:'POST', signal,
            body:new URLSearchParams({email, program:'blastp', stype:'protein', database:'afdb', sequence, alignments:'50'})});
        if (!response.ok) throw new Error(`BLAST submission failed (HTTP ${response.status})`);
        const job = (await response.text()).trim();
        if (!/^[\w-]+$/.test(job)) throw new Error('Invalid BLAST job ID');
        let done = false;
        for (let i = 0; i < maxPolls; i++) {
            if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
            const statusResponse = await request(`${base}/status/${job}`, {signal});
            if (!statusResponse.ok) throw new Error(`BLAST status failed (HTTP ${statusResponse.status})`);
            const status = (await statusResponse.text()).trim().toUpperCase();
            onPoll(status);
            if (status === 'FINISHED') {done = true; break;}
            if (status !== 'RUNNING' && status !== 'PENDING' && status !== 'QUEUED') throw new Error(`BLAST job ${status}`);
            await sleep(3000, signal);
        }
        if (!done) throw new Error('BLAST search timed out');
        const results = await request(`${base}/result/${job}/xml`, {signal});
        if (!results.ok) throw new Error(`BLAST results failed (HTTP ${results.status})`);
        const xml = parseXml(await results.text());
        if (xml.querySelector('parsererror')) throw new Error('Invalid BLAST results');
        const accessions = [];
        for (const hit of xml.querySelectorAll('hit, Hit')) {
            const value = hit.getAttribute('ac') || hit.querySelector('Hit_accession')?.textContent || '';
            const match = value.match(/(?:^|\||AF-)((?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})(?:-\d+)?)(?:\||-F\d+|$)/i);
            if (match && !accessions.includes(match[1].toUpperCase())) accessions.push(match[1].toUpperCase());
            if (accessions.length === 50) break;
        }
        return accessions;
    }

    function crc64(sequence) {
        let crc = 0n;
        for (const char of sequence) {
            crc ^= BigInt(char.charCodeAt(0));
            for (let i = 0; i < 8; i++) crc = (crc >> 1n) ^ ((crc & 1n) ? 0xD800000000000000n : 0n);
        }
        return crc.toString(16).toUpperCase().padStart(16, '0');
    }

    async function searchExactUniProt(sequence, {signal, fetch: request = fetch} = {}) {
        const url = new URL('https://rest.uniprot.org/uniparc/search');
        url.search = new URLSearchParams({query:`checksum:${crc64(sequence)}`, format:'json', size:'500'});
        const response = await request(url.toString(), {signal});
        if (!response.ok) throw new Error(`UniParc HTTP ${response.status}`);
        const data = await response.json();
        if (!Array.isArray(data.results)) throw new Error('Invalid UniParc results');
        return [...new Set(data.results.filter(entry => entry.sequence?.value === sequence)
            .flatMap(entry => entry.uniProtKBAccessions || []).map(id => id.replace(/\.\d+$/, '').toUpperCase()))];
    }

    async function findTemplate({sequence, targetAccession, exactSearch, search, referenceAccessions = [],
        getSequence, align, isSuitable, getModel, signal, allowBelowThreshold = false, onProgress = () => {}, onTiming = () => {}}) {
        const warnings = [], attempted = new Set();
        let belowThreshold = null;
        const timed=async (label,metadata,fn)=>{const started=performance.now();let status='Done';try{return await fn();}catch(error){status=signal?.aborted?'Cancelled':'Failed';throw error;}finally{onTiming(label,performance.now()-started,{...metadata,status});}};
        const aborted = () => { if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError'); };
        const check = async (accession, source, exactOnly = false) => {
            aborted();
            accession = String(accession || '').trim().toUpperCase();
            if (!accession || accession === targetAccession?.toUpperCase() || attempted.has(accession)) return null;
            onProgress({stage:'checking', accession, source});
            try {
                return await timed('Check template candidate',{accession,source},async()=>{
                const candidateSequence = await getSequence(accession, signal);
                aborted();
                if (exactOnly && sequence !== candidateSequence) return null;
                attempted.add(accession);
                const alignment = align(sequence, candidateSequence);
                const suitable = isSuitable(alignment, sequence, candidateSequence);
                if (!suitable && !allowBelowThreshold) return null;
                const model = await getModel(accession, signal);
                aborted();
                if (!model) return null;
                const candidate = {accession, source, sequence:candidateSequence, alignment, model,
                    identical:sequence === candidateSequence};
                if (!suitable) {
                    if (!belowThreshold || alignment.identity > belowThreshold.alignment.identity) belowThreshold = candidate;
                    return null;
                }
                return candidate;
                });
            } catch (error) {
                aborted();
                warnings.push(`Could not check ${accession}: ${error.message}`);
                return null;
            }
        };
        if (exactSearch) {
            try {
                onProgress({stage:'exact'});
                const matches = await timed('Exact UniProt sequence lookup',{},()=>exactSearch(sequence, signal));
                if (!Array.isArray(matches)) throw new Error('Unexpected exact search results');
                for (const accession of matches) {
                    const template = await check(accession, 'exact sequence search', true);
                    if (template) return {template, warnings};
                }
            } catch (error) {
                aborted();
                warnings.push(`UniProt exact sequence search failed: ${error.message}`);
            }
        }
        let hits = [];
        if (search) try {
            onProgress({stage:'searching'});
            hits = await search(sequence, signal);
            if (!Array.isArray(hits)) throw new Error('Unexpected sequence search results');
        } catch (error) {
            aborted();
            warnings.push(`UniProt sequence search failed: ${error.message}`);
        }
        for (const hit of hits.slice(0, 50)) {
            const template = await check(typeof hit === 'string' ? hit : hit.accession, 'sequence search');
            if (template) return {template, warnings};
        }
        for (const accession of referenceAccessions) {
            const template = await check(accession, 'reference structure');
            if (template) return {template, warnings};
        }
        return {template:belowThreshold, warnings};
    }
    const api = {findTemplate, searchUniProtBlast, searchExactUniProt, crc64};
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.PseudoAlphaFoldSearch = api;
})(globalThis);
