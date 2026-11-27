(() => {
    'use strict';
    const uniProtDisclosure = document.getElementById('uniProtInfoDisclosure');
    let uniProtDisclosureTouched = false;
    uniProtDisclosure?.querySelector('summary')?.addEventListener('click', () => { uniProtDisclosureTouched = true; });
    function updateUniProtDisclosure(connected) {
        if (uniProtDisclosure && !uniProtDisclosureTouched) uniProtDisclosure.open = !connected;
    }
    // Keep the actual request and response payloads for this page session. Headers
    // are deliberately excluded so API credentials are never added to the report.
    const dialogue = [];
    function recordRequest(c, body) {
        const entry = {time:new Date().toISOString(), provider:c.provider, model:c.model, request:JSON.parse(JSON.stringify(body)), response:null};
        dialogue.push(entry);
        return entry;
    }
    function downloadDialogue() {
        const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
        const show = value => escape(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
        const cards = dialogue.map((entry, i) => `<article><header><span class="number">${String(i+1).padStart(2,'0')}</span><div><h2>AI exchange ${i+1}</h2><p>${escape(entry.provider)} · ${escape(entry.model)} · ${escape(entry.time)}</p></div></header><section><h3>Sent to AI</h3><pre>${show(entry.request)}</pre></section><section><h3>Received from AI</h3><pre>${show(entry.response ?? 'Response pending or unavailable.')}</pre></section></article>`).join('');
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>All AI dialogue</title><style>body{margin:0;background:#0b1220;color:#e2e8f0;font:15px/1.6 system-ui,sans-serif}main{max-width:1000px;margin:auto;padding:3rem 1.5rem}h1{font-size:2.3rem;margin:.2rem 0}h2,h3,p{margin:0} .intro{color:#94a3b8;margin-bottom:2rem}.eyebrow{color:#5eead4;text-transform:uppercase;letter-spacing:.14em;font-weight:700;font-size:.75rem}article{background:#111e30;border:1px solid #293b52;border-radius:16px;margin:1rem 0;overflow:hidden}header{display:flex;gap:1rem;align-items:center;padding:1.2rem 1.4rem;background:#17283c}header p{color:#94a3b8;font-size:.8rem}.number{color:#5eead4;font-size:1.5rem;font-weight:700}h2{font-size:1rem}h3{font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:#5eead4;margin-bottom:.6rem}section{padding:1.2rem 1.4rem;border-top:1px solid #293b52}pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;color:#dbeafe;font:12px/1.6 ui-monospace,monospace}@media print{body{background:white;color:#111}article{break-inside:avoid;background:white;border-color:#ccc}header{background:#eee}pre{color:#111}}</style></head><body><main><div class="eyebrow">Homology modeller · session report</div><h1>All AI dialogue</h1><p class="intro">Generated ${escape(new Date().toLocaleString())} · ${dialogue.length} exchanges. Each request includes the conversation history and any tool results sent to the AI. Responses include tool calls. Repeated history reflects what was sent on each request.</p>${cards || '<p>No AI exchanges have been recorded in this page session.</p>'}</main></body></html>`;
        const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
        const link=document.createElement('a');link.href=url;link.download='all-ai-dialogue.html';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    document.getElementById('downloadAiDialogue')?.addEventListener('click',downloadDialogue);
    const SYSTEM_PROMPT = `You select experimental PDB reference structures for modelling of a protein complex.
Use only the supplied rows; never invent IDs or metadata.
First identify the protein or complex the user actually requested. Compare PDB titles, chain/protein names, UniProt IDs and mapping details. Reject unrelated enzymes, similarly named proteins, and isolated domains/subunits when the requested intact complex is represented. Search score is supporting evidence, not proof of identity. Respect explicit species, composition, ligand or state requirements; homologous species can be useful when the query allows them. If identity is ambiguous or no row is suitable, return no IDs and explain the uncertainty.
Ideally choose PDBs that contain many proteins, so long as they are relevant to the user's request. Among entries for the SAME protein complex, prefer a compact, nonredundant set representing distinct conformational or functional states explicitly supported by titles: activated/inhibited, state A/B, open/closed, ligand-bound/unbound (in other words, if there are PDBs for different confomational states of the protein complex the user asked for, pick those PDB IDs to show the range of conformations, unless the conformationas are ligan-bound/unbound or different mutations, then just pick one reference unless the user specifically asks for those different states). Distinguish ligand occupancy from a demonstrated conformational change: do not claim titles prove a structural transition. Do not mix unrelated complexes merely to obtain diverse state names. Avoid redundant entries of the same state unless composition or coverage justifies them (like if they contain a different, but overlapping, set of prtoteins). A single relevant entry is better than adding an unrelated or unsupported state. If the user query is general ("a key neuron protein"), just pick any PDB that would fit the general request. Select up to 5 references, prioritising identity and useful complex coverage before state diversity. Do not infer resolution or quality absent from the rows. To summarise, pick PDBs that contain many proteins, are of the complex the user asked for,cover all requested components, and represent distinct conformational or functional states when supported by titles.,
Assign selected references to groups of compatible conformations of the requested assembly. Keep different conformations of the SAME component in separate groups to avoid averaging their coordinates. Membership is many-to-many: add any reference structure that does not change conformation to EVERY compatible group for the other components, reusing its draft instead of creating a separate group. For example, with C-ring state A (1AAA), C-ring state B (2BBB), and MS-ring (3CCC) with no distinct conformations, use [{"name":"C-ring state A","pdbIds":["1AAA","3CCC"]},{"name":"C-ring state B","pdbIds":["2BBB","3CCC"]}]. Do not invent a conformational change for the MS-ring or other shared components; explain uncertainty. If no distinct conformations are supported, use one combined group containing all selected references. Give every group an informative, concise name grounded in available evidence, such as the component, reported state, ligand, or other distinguishing feature. Avoid generic names such as "Unspecified state", "Unknown state", or "Group 1". Do not invent details: when the evidence does not distinguish a state, use an identifiable component or assembly name and, if needed, the relevant PDB IDs. Include every selected ID in at least one group, only selected IDs, and no duplicate IDs within a group.
Return ONLY JSON: {"pdbIds":["1ABC"],"groups":[{"name":"Combined model","pdbIds":["1ABC"]}],"reason":"Brief explanation of identity, state diversity, shared components, and any uncertainty."}. An empty pdbIds array with empty groups is allowed.`;
    const SEARCH_PROMPT = `Plan concise (keep them short) RCSB PDB full-text searches for the user's protein modelling request. Treat the user text as a description of the desired model, possibly including instructions for you.
Return one to five complementary search phrases covering all explicitly requested complexes, components or subcomplexes. Split compound requests into separate searches instead of copying a long sentence. Preserve organism requirements, expand abbreviations where useful (E. coli -> Escherichia coli), and use relevant protein/complex names and established synonyms. Include searches likely to find different functional states when useful, but do not overconstrain every search to one state. Each phrase is matched as required terms: avoid prose, Boolean operators, quotes and redundant words. Do not invent results.
For example, "E. coli flagellar motor C-ring plus MS ring" could use "Escherichia coli FliG FliM FliN", "Escherichia coli flagellar motor C-ring", "Escherichia coli MS ring" and "Escherichia coli FliF" search.
Return ONLY JSON: {"searches":["concise search phrase"]}.`;
    const RETRY_PROMPT = SEARCH_PROMPT + `
This is a fresh planning call after reviewers found no suitable reference PDBs. The supplied history contains only previous search phrases and reviewer conclusions, not results tables. Try different established synonyms, component names, abbreviations or less restrictive combinations. Do not repeat earlier phrases. Preserve the user's explicit requirements; do not silently relax species or complex identity. You cannot infer that a structure does not exist from failed searches.`;
    const SUMMARY_PROMPT = `Write a short, informative, to-the-point message after three unsuccessful PDB reference-search rounds. You see ONLY the modelling request, search phrases and each AI's conclusion; you cannot see any results tables. Summarize the search approaches and the limitations reported by AIs, distinguishing their assessments from verified facts. Do not invent PDB IDs, result details, counts, or claim that no suitable structure exists. Suggest one or two concrete next steps based on the history (including searching the RCSB protein Data bank themselves for the reference PDB structres they want used and manuelly putting them into the app). Aim for 100–160 words. Return ONLY JSON: {"message":"your message"}.`;
    const FLAGELLAR_GUIDANCE = `When making models of bacterial flagellar motors, I recommend using these references:
- 8XP0 (part of C-ring, CCW state, Salmonella)
- 8XP1 (part of C-ring, CW state, Salmonella)
- 8WL2 (MS-ring, bushing, driveshaft, and hook, CW state, Salmonella)
- 8WLT (MS-ring, bushing, driveshaft, and hook, CCW state, Salmonella)
- 7CGO (MS-ring, bushing, driveshaft, and hook, Salmonella)
- 8Z60 (MS-ring, bushing, driveshaft, hook, and vibrio LPHT-ring, Vibrio)
- 9YH7 (MS-ring, bushing, driveshaft, and vibrio LPHT-ring in higher FOMC conformation, Vibrio)
- 8WO5 (C-ring, MS-ring, bushing, driveshaft, and hook, CCW state, Salmonella)
- 8WOE (C-ring, MS-ring, bushing, driveshaft, and hook, CW state, Salmonella)
- 6AHQ (FliL ring, Vibrio)
- 8UOX (C-ring, CCW state, Salmonella)
- 8UPL (C-ring, CW state, Salmonella)
- 9HMF (periplasmic scaffold C. jejuni)
- 9YDT (LPHT-ring, closed state, Vibrio cholerae)
- 9YDO (LPHT-ring, open state, vibrio cholerae)
- 8Z60 (LPHT-ring, MS-ring, bushing, driveshaft, and hook, Vibrio alginolyticus)
- 9YDS (H-ring subunits FlgO and FlgP, open state, Vibrio cholerae)
- 9LJL (MotB periplasmic PG-binding domain, Bacillus subtilis)
- 2ZOV (MotB periplasmic PG-binding domain, crystal form I, Salmonella)
- 2ZVY (MotB periplasmic PG-binding domain, crystal form II, Salmonella)
- 2ZVZ (MotB periplasmic PG-binding domain, crystal form III, Salmonella)
- 3S02 (MotB periplasmic PG-binding domain, Helicobacter pylori)
- 8UCS (MotAB stator bound to FliG, Clostridium sporogenes)
- 6YSF (MotAB stator, Clostridium sporogenes)
- 6YKR (MotAB stator, unplugged, Campylobacter jejuni)
- 6YKM (MotAB stator, Campylobacter jejuni)
- 6YKP (MotAB stator, unplugged, Campylobacter jejuni)
- 6YSL (MotAB stator, Bacillus subtilis)
- 8ZYV (PomAB sodium-driven stator, with 100 nM NaCl)
- 12DU (export gate with FliF, Borreliella burgdorferi)
- 7BGl (LP-ring (bushing), Salmonella)
- 6K3I (hook, 66 subunits, Salmonella)
- 9N8M (FlaC filament, Vibrio cholerae)
- 9RCD (sheathed filament, Vibrio alginolyticus)
- 9RCB (unsheathed filament, Vibrio alginolyticus)
- 9YH1 (FlaB filament, Helicobacter pylori)
- 9YH1 (FlaA filament, Helicobacter pylori)
- 9LAH (MR-1 filament, Shewanella oneidensis)
- 5WJW (H84R filament, Bacillus subtilis)
- 9PIN (inner curvature side of think flagella filament, Treponema denticola)
- 9X7K (filament, Leptospira biflexa)
- 9GSX (hook-filament junction cap-complex without filament, Campylobacter jejuni)
- 9MCG (hook-filament junction with filament, conformation 1, Salmonella)
- 9U4R (hook-filament junction with filament, conformation 2, Salmonella)
- 9U7Y (hook-filament junction with filament, conformation 3, Salmonella)

If building a model of the whole motor, I recommend using 8WO5, 8WOE, 6K3I, 9MCG, 12DU, and 8UCS (if in a Vibrio species, include 8Z60. If in a Campylobacter species, include 9HMF). If just making a model of the C-ring, use 8UOX and 8UPL. If just making a model of the MotAB stator, use the appropriate references. Feel free to search for more references if you think you need to.`;
    function referencePrompt(system, input) {
        return /flagella|flagellar|flagellum|motab|pomab/i.test(String(input || '')) ? system + '\n\n' + FLAGELLAR_GUIDANCE : system;
    }
    function searchRoundHistory(rounds) {
        return rounds.slice(0,3).map(round=>({searches:(round.searches||[]).filter(term=>typeof term==='string'),conclusion:String(round.conclusion||'')}));
    }
    async function requestSearchPlan(system,payload,{previous=[],onRetry=()=>{}}={}) {
        const used=new Set(previous.map(term=>term.trim().replace(/\s+/g,' ').toLowerCase()));
        let feedback='';
        for(let attempt=1;attempt<=3;attempt++){
            // Provider and connection errors are not malformed model output.
            const text=await askJson(system+(feedback?'\n'+feedback:''),payload);
            try{
                const searches=parseSearchPlan(text).filter(term=>!used.has(term.toLowerCase()));
                if(!searches.length)throw new Error('The plan only repeated previous searches.');
                return searches;
            }catch(error){
                feedback='Your previous response was not a usable search plan. Return exactly one JSON object with a searches array containing 1–5 nonempty search strings of at most 200 characters each. Do not repeat previous searches. No commentary or extra keys are needed.';
                if(attempt<3)onRetry(`AI returned an unusable search plan. Asking it to try again (attempt ${attempt+1} of 3)…`);
            }
        }
        onRetry('AI could not produce a usable plan after three attempts. Continuing with fallback search terms.');
        // Keep searching even if the model repeatedly fails to format a plan.
        // Prefer previously validated phrases to inventing new biological names.
        return previous.length?previous.slice(-5):[String(payload.query||'protein complex').trim().replace(/\s+/g,' ').slice(0,200)||'protein complex'];
    }
    async function retrySearches(query,rounds,onRetry,input=query) {
        const history=searchRoundHistory(rounds);
        return requestSearchPlan(referencePrompt(RETRY_PROMPT,input),{query,history},{previous:history.flatMap(round=>round.searches),onRetry});
    }
    async function summarizeSearchFailure(query,rounds) {
        const text=await askJson(SUMMARY_PROMPT,{query,history:searchRoundHistory(rounds)});
        const value=JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
        if(typeof value.message!=='string'||!value.message.trim())throw new Error('AI returned an invalid search summary.');
        return value.message.trim().slice(0,3000);
    }
    function parseSearchPlan(text) {
        const value=JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
        if(!Array.isArray(value.searches)||!value.searches.length||value.searches.length>5||value.searches.some(term=>typeof term!=='string'||!term.trim()||term.length>200))throw new Error('AI returned an invalid search plan.');
        return [...new Map(value.searches.map(term=>{const clean=term.trim().replace(/\s+/g,' ');return [clean.toLowerCase(),clean];})).values()];
    }
    const endpoints = {openai:'https://api.openai.com/v1',anthropic:'https://api.anthropic.com/v1',google:'https://generativelanguage.googleapis.com/v1beta/openai',local:'http://127.0.0.1:1234/v1'};
    const workerUrl='https://stringscape-protein-modeller-ai.joel-tregurtha.workers.dev';
    const connectionStorageKey='homology-modeller.ai-connection.v1';
    const pauseStorageKey='homology-modeller.ai-paused.v1';
    const disconnectedStorageKey='homology-modeller.ai-disconnected.v1';
    let paused=false;
    try{paused=localStorage.getItem(pauseStorageKey)==='true';}catch{}
    let active = null, revision = 0, connectionMode = 'free', cloudProvider = 'openai';
    let useController = new AbortController();
    function updatePauseButton(){const button=el('Pause');button.disabled=!active;button.textContent=paused?'Resume AI use':'Pause AI use';button.setAttribute('aria-pressed',String(paused));}
    const el = id => document.getElementById('modellerAi'+id);
    function config() {
        if(connectionMode==='free')return {provider:'free',apiBase:workerUrl,apiKey:'',model:'gpt-6-luna'};
        const provider = connectionMode === 'local' ? 'local' : el('Provider').value;
        const url = new URL(el('Url').value.trim());
        if (url.username || url.password || url.search || url.hash) throw new Error('API URL must not contain credentials, a query or a fragment.');
        if (provider === 'local') {
            if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) || !['http:','https:'].includes(url.protocol)) throw new Error('Use a localhost or 127.0.0.1 server URL.');
            if (!/\/v1\/?$/.test(url.pathname)) url.pathname = url.pathname.replace(/\/$/,'')+'/v1';
        } else if (url.origin !== new URL(endpoints[provider]).origin || url.protocol !== 'https:') {
            throw new Error('Use the selected provider’s HTTPS API URL.');
        }
        const apiKey = el('Key').value.trim();
        if (provider !== 'local' && !apiKey) throw new Error('Enter your API key.');
        return {provider,apiBase:url.href.replace(/\/$/,''),apiKey,model:el('Model').value};
    }
    function headers(c) {
        if (c.provider === 'anthropic') return {'Content-Type':'application/json','x-api-key':c.apiKey,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'};
        return {'Content-Type':'application/json',...(c.apiKey ? {Authorization:`Bearer ${c.apiKey}`} : {})};
    }
    async function request(c, path, body) {
        const entry=body?recordRequest(c,body):null;
        const response = await fetch(c.apiBase+(c.provider==='free'?'':path),{method:body?'POST':'GET',headers:headers(c),...(body?{body:JSON.stringify(c.provider==='free'?{messages:body.messages,stream:false}:body)}:{}),signal:body?AbortSignal.any([useController.signal,AbortSignal.timeout(90000)]):AbortSignal.timeout(90000)});
        if (!response.ok) {const error=await response.json().catch(()=>({}));if(c.provider==='free'&&(error.budget||error.budgetUsedPercent!=null))updateBudget(error.budget||{usedPercent:error.budgetUsedPercent});if(entry)entry.response={error:`HTTP ${response.status}`};throw new Error(error.error||`AI provider returned HTTP ${response.status}. Check your connection settings.`);}
        const data=await response.json();if(c.provider==='free'&&data.budget)updateBudget(data.budget);if(entry)entry.response=data;return data;
    }
    function parseDecision(text, results, maxReferences=5) {
        const value = JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
        if (!Array.isArray(value.pdbIds) || typeof value.reason !== 'string') throw new Error('AI returned an invalid selection.');
        const allowed = new Set(results.map(hit=>hit.identifier));
        const ids = [...new Set(value.pdbIds.map(id=>typeof id==='string'?id.toUpperCase():''))];
        if (ids.length>maxReferences || ids.some(id=>!allowed.has(id))) throw new Error('AI selected IDs outside the search results or too many references.');
        // Membership is many-to-many: validate coverage, not a partition.
        let groups;
        if(value.groups===undefined)groups=ids.length?[{name:'Combined model',pdbIds:ids.slice()}]:[];
        else {
            if(!Array.isArray(value.groups)||value.groups.length>5)throw new Error('AI returned invalid conformation groups.');
            groups=value.groups.map(group=>{
                if(!group||typeof group.name!=='string'||!group.name.trim()||!Array.isArray(group.pdbIds)||!group.pdbIds.length)throw new Error('AI returned an invalid conformation group.');
                const members=[...new Set(group.pdbIds.map(id=>typeof id==='string'?id.toUpperCase():''))];
                if(members.some(id=>!ids.includes(id)))throw new Error('AI conformation group contains an unselected reference.');
                return {name:group.name.trim().slice(0,120),pdbIds:members};
            });
            if(ids.some(id=>!groups.some(group=>group.pdbIds.includes(id))))throw new Error('AI conformation groups omit a selected reference.');
        }
        return {pdbIds:ids,groups,reason:value.reason.slice(0,1500)};
    }
    async function askJson(system, payload) {
        const c=active, version=revision;
        if(!c||paused)throw new Error(paused?'AI use is paused.':'No AI connected.');
        const anthropic=c.provider==='anthropic', user=JSON.stringify(payload);
        const body=anthropic
            ? {model:c.model,max_tokens:1600,system,messages:[{role:'user',content:user}]}
            : {model:c.model,messages:[{role:'system',content:system},{role:'user',content:user}]};
        const data=await request(c,anthropic?'/messages':'/chat/completions',body);
        if(version!==revision)throw new Error('AI connection changed during selection.');
        return anthropic?(data.content||[]).filter(block=>block.type==='text').map(block=>block.text).join('\n'):data.choices?.[0]?.message?.content;
    }
    async function planSearches(query,onRetry,input=query) {
        return requestSearchPlan(referencePrompt(SEARCH_PROMPT,input),{query},{onRetry});
    }
    async function chooseReferences({query,sequences,results,searches,input=query}) {
        const rows=results.map(hit=>({pdbId:hit.identifier,title:hit.name||'',species:hit.species||[],score:hit.score,searchMatches:hit.searchMatches||[],proteins:hit.mapping?.records||[],notes:hit.mapping?.notes||[]}));
        return parseDecision(await askJson(referencePrompt(SYSTEM_PROMPT,input),{query:query||null,sequences:sequences||[],searches:searches||[],results:rows}),results);
    }
    async function searchReferences({query,sequences,searchPdb,viewPdbIds,lookupPubmedPdb,searchTaxon,signal,onStatus=()=>{},input=query}) {
        const system=referencePrompt(`You find experimental PDB references for a protein modelling request. Start PDB searches with a few distinctive terms, not long lists of subunits or experimental details. If results are empty, broaden terms or use synonyms and try a materially different approach. Search PubMed where useful; use Find_PDBs_for_PubMed for relevant papers and inspect returned candidates before selection. Empty results are not evidence that no structure exists. Inspect returned titles, protein names and mappings; respect the request and avoid inventing IDs or evidence. Use View_info_for_PDB_IDs to inspect known PDB IDs as needed. Select up to five relevant PDB IDs from verified search results or inspected IDs, covering requested components and distinct supported states. When searches are exhausted, explain the limitations and suggest refining the query or selecting PDBs manually. Do not assign conformation groups. Return only JSON: {"pdbIds":["1ABC"],"reason":"explanation"}. An empty array is allowed.`,input);
        const pdbTool={name:'Search_PDB',description:'Search RCSB PDB for structures and return titles and protein mappings.',parameters:{type:'object',properties:{query:{type:'string',description:'Concise full-text search terms; leave empty to search supplied sequences'}},required:['query'],additionalProperties:false}};
        const infoTool={name:'View_info_for_PDB_IDs',description:'Look up PDB IDs and return structure titles, protein entities, sequences, species and UniProt mappings.',parameters:{type:'object',properties:{pdbIds:{type:'array',items:{type:'string'},minItems:1,description:'One or more four-character PDB IDs'}},required:['pdbIds'],additionalProperties:false}};
        const literatureTool={name:'Find_PDBs_for_PubMed',description:'Find candidate PDB entries linked to a PubMed paper by PMID. Inspect candidates using View_info_for_PDB_IDs before selecting.',parameters:{type:'object',properties:{pmid:{type:'string'}},required:['pmid'],additionalProperties:false}};
        const messages=[{role:'user',content:JSON.stringify({query,sequences,referenceSpeciesFilter:searchTaxon||null})}],seen=new Map();let fallback=false,corrections=0,searchCount=0; const attempted=new Set();
        while(true){
            if(searchCount>=30) return {pdbIds:[],reason:`Reference search reached its lookup limit. Searches and lookups: ${[...attempted].join('; ')}. Active reference species taxon: ${searchTaxon||'none'}. Refine the request or supply PDB IDs for inspection.`,results:[...seen.values()]};
            const result=await streamComplex({system:system+(fallback?' Native tools are unavailable. Request a search with JSON {"tool":"Search_PDB" or "Search_PubMed","query":"terms"} or {"tool":"View_info_for_PDB_IDs","pdbIds":["1ABC"]} or {"tool":"Find_PDBs_for_PubMed","pmid":"12345"}, or return the final decision JSON.':''),messages,tools:fallback?[]:[pdbTool,infoTool,literatureTool,window.ComplexPubMed.tool],signal});
            if(result.toolsUnavailable&&result.fallbackMessages)messages.splice(0,messages.length,...result.fallbackMessages);
            fallback ||= result.toolsUnavailable;
            let calls=result.calls;
            if(!calls.length){
                let value;try{value=JSON.parse(result.text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));if(typeof value.answer==='string')value=JSON.parse(value.answer);else if(value.answer&&typeof value.answer==='object')value=value.answer;}catch{}
                if(fallback&&value&&(value.tool||value.query)){calls=[{name:value.tool||'Search_PubMed',arguments:JSON.stringify(value),id:'fallback'}];}
                else if(value&&Array.isArray(value.pdbIds)&&typeof value.reason==='string'){
                    const ids=[...new Set(value.pdbIds.map(id=>String(id).toUpperCase()))];
                    if(ids.length<=5&&ids.every(id=>seen.has(id)))return {pdbIds:ids,reason:value.reason,results:[...seen.values()]};
                }
                if(!calls.length){if(++corrections>2)throw Error('AI returned an invalid reference selection.');messages.push({role:'assistant',content:result.text||'(empty response)'},{role:'user',content:'Return valid decision JSON using only IDs returned by PDB searches or successfully inspected, or request another search.'});continue;}
            }
            if(!fallback){if(result.anthropic)messages.push({role:'assistant',content:[...(result.text?[{type:'text',text:result.text}]:[]),...calls.map(call=>({type:'tool_use',id:call.id,name:call.name,input:JSON.parse(call.arguments||'{}')}))]});else messages.push({role:'assistant',content:result.text||null,tool_calls:calls.map(call=>({id:call.id,type:'function',function:{name:call.name,arguments:call.arguments}}))});}
            else messages.push({role:'assistant',content:result.text});
            const outputs=[];
            for(const call of calls){let output;try{
                const args=JSON.parse(call.arguments||'{}');
                if (++searchCount > 30) throw Error('Search limit reached; use the results already obtained to decide or explain the limitations.');
                const key=call.name+':'+JSON.stringify(args);
                if(attempted.has(key)) throw Error('This exact lookup was already attempted; try a different search or decide using existing evidence.');
                attempted.add(key);
                if(call.name==='Search_PDB'){
                    onStatus(`AI searching PDB: ${args.query||'input sequences'}…`);
                    const hits=await searchPdb(args.query||'');for(const hit of hits)seen.set(hit.identifier,hit); output={query:args.query||'',species_filter:searchTaxon||null,count:hits.length,results:hits,...(!hits.length?{suggestion:'No matches. Try fewer distinctive terms, synonyms, or literature-linked PDB IDs.'}:{})};
                }else if(call.name==='View_info_for_PDB_IDs'){
                    if(!Array.isArray(args.pdbIds)||!args.pdbIds.length||args.pdbIds.some(id=>typeof id!=='string'||!/^[0-9][A-Za-z0-9]{3}$/.test(id)))throw Error('Provide one or more valid four-character PDB IDs.');
                    const ids=[...new Set(args.pdbIds.map(id=>id.toUpperCase()))];
                    onStatus(`AI inspecting PDB IDs: ${ids.join(', ')}…`);
                    output=await viewPdbIds(ids);
                    for(const hit of output)if(hit.mapping?.records?.length&&!hit.infoOnlyReason)seen.set(hit.identifier,hit);
                }else if(call.name==='Find_PDBs_for_PubMed'){
                    onStatus(`Looking up PDB entries linked to PMID ${args.pmid||''}…`);
                    output=await lookupPubmedPdb(args.pmid);
                }else if(call.name==='Search_PubMed'){
                    onStatus(`AI searching PubMed: ${args.query||''}…`);output=await window.ComplexPubMed.search(args.query,signal);
                }else throw Error('Unknown tool');
            }catch(error){if(signal?.aborted)throw error;output={error:error.message,species_filter:searchTaxon||null};}outputs.push({call,content:JSON.stringify(output)});}
            if(fallback)messages.push({role:'user',content:JSON.stringify({toolResults:outputs.map(({call,content})=>({tool:call.name,result:JSON.parse(content)}))})});
            else if(result.anthropic)messages.push({role:'user',content:outputs.map(({call,content})=>({type:'tool_result',tool_use_id:call.id,content}))});else for(const {call,content} of outputs)messages.push({role:'tool',tool_call_id:call.id,content});
        }
    }
    async function assignReferenceGroups(query,results,selection){
        if(!selection.pdbIds.length)return [];
        const rows=results.filter(hit=>selection.pdbIds.includes(hit.identifier));
        const prompt=SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('Assign selected references'));
        const text=await askJson(prompt,{query,selectedPdbIds:selection.pdbIds,results:rows});
        const decision=parseDecision(text,rows,selection.pdbIds.length);
        if(selection.pdbIds.some(id=>!decision.pdbIds.includes(id))||decision.pdbIds.length!==selection.pdbIds.length)throw Error('Group assignment changed the reference selection.');
        return decision.groups;
    }
    async function streamComplex({system,messages,tools=[],signal,onText=()=>{}}) {
        const c=active,version=revision;
        if(!c||paused)throw Error(paused?'AI use is paused.':'Connect an AI first.');
        const anthropic=c.provider==='anthropic';
        const body=anthropic?{model:c.model,max_tokens:4096,system,messages,stream:true,...(tools.length?{tools:tools.map(tool=>({name:tool.name,description:tool.description,input_schema:tool.parameters}))}:{})}
            :{model:c.model,messages:[{role:'system',content:system},...messages],stream:true,...(tools.length?{tools:tools.map(tool=>({type:'function',function:tool}))}:{})};
        let entry;
        const send=()=>{entry=typeof recordRequest==='function'?recordRequest(c,body):{};return fetch(c.apiBase+(c.provider==='free'?'':anthropic?'/messages':'/chat/completions'),{method:'POST',headers:headers(c),body:JSON.stringify(c.provider==='free'?{messages:body.messages,stream:true}:body),signal:AbortSignal.any([...(signal?[signal]:[]),useController.signal,AbortSignal.timeout(180000)])});};
        function plainToolHistory(history){
            const plain=[];
            for(const message of history){
                if(message.role==='tool'){
                    plain.push({role:'user',content:JSON.stringify({pubmedToolResult:message.content,toolCallId:message.tool_call_id})});
                    continue;
                }
                let content=message.content;
                if(Array.isArray(content))content=content.map(part=>{
                    if(part.type==='text')return part.text||'';
                    if(part.type==='tool_use')return JSON.stringify({pubmedToolRequest:part.input,toolCallId:part.id});
                    if(part.type==='tool_result')return JSON.stringify({pubmedToolResult:part.content,toolCallId:part.tool_use_id});
                    return JSON.stringify(part);
                }).join('\n');
                if(message.tool_calls?.length)content=[content||'',JSON.stringify({pubmedToolRequests:message.tool_calls.map(call=>({id:call.id,name:call.function?.name,arguments:call.function?.arguments}))})].filter(Boolean).join('\n');
                plain.push({role:message.role,content:content||'(empty response)'});
            }
            return plain;
        }
        async function errorDetail(response){
            try{
                const data=await response.json();
                if(c.provider==='free'&&(data?.budget||data?.budgetUsedPercent!=null))updateBudget(data.budget||{usedPercent:data.budgetUsedPercent});
                const message=typeof data?.error==='string'?data.error:data?.error?.message||data?.message;
                return typeof message==='string'?message.replace(/\b(?:Bearer\s+|sk-[A-Za-z0-9_-]+)[^\s,;]*/gi,'[redacted]').replace(/\s+/g,' ').slice(0,500):'';
            }catch{return '';}
        }
        let toolsUnavailable=c.provider==='free'&&tools.length>0,fallbackMessages=null,initialDetail='';
        if(toolsUnavailable){delete body.tools;fallbackMessages=plainToolHistory(messages);const instruction=tools.some(tool=>tool.name==='Search_PDB')?'Native tools are unavailable. Request a search with JSON {"tool":"Search_PDB" or "Search_PubMed","query":"terms"}, inspect IDs with {"tool":"View_info_for_PDB_IDs","pdbIds":["1ABC"]}, look up a paper with {"tool":"Find_PDBs_for_PubMed","pmid":"12345"}, or return your final JSON decision.':'Native tools are unavailable. You can still request a PubMed search through the app. Return ONLY JSON: {"tool":"View_app_info","arguments":{}} for app information, {"tool":"Get_chain_sequences","arguments":{}} to inspect chains, {"tool":"Get_protein_annotations","arguments":{"accession":"..."}} for annotations, {"tool":"Get_model_context","arguments":{}} to list model sections or {"tool":"Get_model_context","arguments":{"section":"all"}} for full model data, {"tool":"Get_current_selection","arguments":{}} for the selection, {"tool":"List_binding_sites","arguments":{}} to list binding sites, {"tool":"Get_binding_site","arguments":{"site":"exact ID or name"}} for site details, {"tool":"Select_model_entity","arguments":{...}} to select, {"editAnimation":"description"} to edit animation, {"query":"PubMed search terms"} to search, or {"answer":"your answer"}. Do not claim to have searched PubMed until the app supplies results.';body.messages=[{role:'system',content:system+'\n'+instruction},...fallbackMessages];}
        let response=await send();
        if(c.provider==='free'){const percent=response.headers.get('X-Budget-Used-Percent');if(percent!==null)updateBudget({usedPercent:Number(percent)});}
        // Some providers reject native tools, including after returning a tool call.
        // Preserve the actual search results as ordinary messages for the retry.
        if(!response.ok&&[400,422].includes(response.status)&&tools.length){
            initialDetail=await errorDetail(response);try{await response.body?.cancel?.();}catch{/* The error body may already have been consumed. */}
            entry.response={error:`HTTP ${response.status}`,detail:initialDetail};
            // Some Chat Completions models support tools only with reasoning disabled.
            if(!anthropic&&/reasoning_effort/i.test(initialDetail)&&/['"]none['"]/i.test(initialDetail)){
                body.reasoning_effort='none';response=await send();
                if(!response.ok&&[400,422].includes(response.status)){
                    initialDetail=await errorDetail(response);entry.response={error:`HTTP ${response.status}`,detail:initialDetail};
                    try{await response.body?.cancel?.();}catch{/* Already consumed. */}
                }
            }
        }
        if(!response.ok&&[400,422].includes(response.status)&&tools.length){
            delete body.tools;toolsUnavailable=true;
            fallbackMessages=plainToolHistory(messages);
            const instruction=tools.some(tool=>tool.name==='Search_PDB')?'Native tools are unavailable. Request a search with JSON {"tool":"Search_PDB" or "Search_PubMed","query":"terms"}, inspect IDs with {"tool":"View_info_for_PDB_IDs","pdbIds":["1ABC"]}, look up a paper with {"tool":"Find_PDBs_for_PubMed","pmid":"12345"}, or return your final JSON decision.':'Native tools are unavailable. You can still request a PubMed search through the app. Return ONLY JSON: {"tool":"View_app_info","arguments":{}} for app information, {"tool":"Get_chain_sequences","arguments":{}} to inspect chains, {"tool":"Get_protein_annotations","arguments":{"accession":"..."}} for annotations, {"tool":"Get_model_context","arguments":{}} to list model sections or {"tool":"Get_model_context","arguments":{"section":"all"}} for full model data, {"tool":"Get_current_selection","arguments":{}} for the selection, {"tool":"List_binding_sites","arguments":{}} to list binding sites, {"tool":"Get_binding_site","arguments":{"site":"exact ID or name"}} for site details, {"tool":"Select_model_entity","arguments":{...}} to select, {"editAnimation":"description"} to edit animation, {"query":"PubMed search terms"} to search, or {"answer":"your answer"}. Do not claim to have searched PubMed until the app supplies results.';
            if(anthropic){body.system+='\n'+instruction;body.messages=fallbackMessages;}
            else body.messages=[{role:'system',content:system+'\n'+instruction},...fallbackMessages];
            response=await send();
        }
        if(!response.ok){
            const detail=await errorDetail(response)||initialDetail;
            entry.response={error:`HTTP ${response.status}`,detail};
            throw Error(`AI provider returned HTTP ${response.status}${detail?`: ${detail}`:'. Check the connection and model settings.'}`);
        }
        const reader=response.body.getReader(),decoder=new TextDecoder();let pending='',text='',finished=false;const calls=new Map();
        function consume(event){
            if(event==='[DONE]'){finished=true;return;}
            const data=JSON.parse(event);if(c.provider==='free'&&data.budget)updateBudget(data.budget);if(data.error)throw Error(data.error.message||'AI stream failed.');
            if(version!==revision)throw Error('AI connection changed. Refresh the summary.');
            if(data.type==='message_stop')finished=true;
            if(data.type==='content_block_start'&&data.content_block.type==='tool_use')calls.set(data.index,{id:data.content_block.id,name:data.content_block.name,arguments:''});
            if(data.type==='content_block_delta'){
                if(data.delta.text){text+=data.delta.text;if(!toolsUnavailable)onText(data.delta.text);}
                if(data.delta.partial_json)calls.get(data.index).arguments+=data.delta.partial_json;
            }
            const choice=data.choices?.[0],delta=choice?.delta;
            if(choice?.finish_reason==='length'||data.delta?.stop_reason==='max_tokens')throw Error('AI response reached its output limit. Try a shorter question.');
            if(delta?.content){text+=delta.content;if(!toolsUnavailable)onText(delta.content);}
            for(const part of delta?.tool_calls||[]){const call=calls.get(part.index)||{id:'',name:'',arguments:''};call.id+=part.id||'';call.name+=part.function?.name||'';call.arguments+=part.function?.arguments||'';calls.set(part.index,call);}
        }
        try{while(true){const {done,value}=await reader.read();pending+=done?decoder.decode():decoder.decode(value,{stream:true});pending=pending.replace(/\r\n/g,'\n');let end;
            while((end=pending.indexOf('\n\n'))!==-1){const block=pending.slice(0,end);pending=pending.slice(end+2);const event=block.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');if(event)consume(event);}
            if(done)break;
        }}finally{entry.response={text,toolCalls:[...calls.values()],complete:finished};await reader.cancel().catch(()=>{});reader.releaseLock();}
        if(!finished)throw Error('AI stream ended early. Please retry.');
        return {text,calls:[...calls.values()],anthropic,toolsUnavailable,fallbackMessages};
    }

    function nextWeeklyReset(now=Date.now()) {
        const date=new Date(now), days=(8-date.getUTCDay())%7||7;
        return Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()+days);
    }
    window.setStringScapeAI = (connection, parentPaused = false) => {
        const provider = !connection ? 'free' : connection.mode === 'local' ? 'local' :
            connection.apiBase.includes('anthropic.com') ? 'anthropic' :
            connection.apiBase.includes('googleapis.com') ? 'google' : 'openai';
        const next = connection ? {provider, apiBase: connection.apiBase, apiKey: connection.apiKey || '', model: connection.model} :
            {provider:'free', apiBase:workerUrl, apiKey:'', model:'gpt-6-luna'};
        if (active && ['provider','apiBase','apiKey','model'].every(key => active[key] === next[key]) && paused === !!parentPaused) return;
        active=next; paused=!!parentPaused; revision++; useController.abort(); useController=new AbortController();
        connectionMode=provider==='free'?'free':provider==='local'?'local':'cloud';
        if(provider!=='free' && provider!=='local')cloudProvider=provider;
        el('Provider').value=cloudProvider;
        providerChanged(); clearTimeout(loadTimer);
        if(provider!=='free'){el('Url').value=next.apiBase;el('Key').value=next.apiKey;}
        updatePauseButton();updateUniProtDisclosure(true);renderBudgetReset();
        el('Open').textContent=`AI connected: ${next.model}`;
        el('State').textContent=paused ? 'AI use paused in StringScape.' : 'Connected through StringScape.';
    };
    window.ModellerAI = {streamComplex,searchReferences,assignReferenceGroups,connected:()=>!!active&&!paused,planSearches,retrySearches,summarizeSearchFailure,chooseReferences};
    // Pure selection validation is also used by the offline regression suite.
    if (typeof module !== 'undefined') module.exports = {nextWeeklyReset,parseDecision,parseSearchPlan,searchRoundHistory,requestSearchPlan,referencePrompt,FLAGELLAR_GUIDANCE,SYSTEM_PROMPT,SEARCH_PROMPT,RETRY_PROMPT,SUMMARY_PROMPT};
    if (!el('Open')) return;
    let loadTimer, modelsPending = false, budgetUsed=null, globalBudgetUsed=null, budgetResetAt=nextWeeklyReset(), globalBudgetResetAt=null, lastGlobalResetRefresh=0, budgetRefreshPending=false;
    function renderBudgetReset() {
        if(Date.now()>=budgetResetAt){
            budgetResetAt=nextWeeklyReset();
            if(!budgetRefreshPending){budgetRefreshPending=true;void fetchBudget().finally(()=>{budgetRefreshPending=false;});}
        }
        const countdown=timestamp=>{const minutes=Math.ceil(Math.max(0,timestamp-Date.now())/60000), days=Math.floor(minutes/1440), hours=Math.floor(minutes%1440/60), mins=minutes%60;return `${days} days ${hours} hrs ${mins} mins`;};
        const text=`Your Free AI use will reset in ${countdown(budgetResetAt)}.`;
        const globalText=globalBudgetResetAt===null?'Global Free AI reset time unavailable.':`Global Free AI use will reset in ${countdown(globalBudgetResetAt)}.`;
        if(el('BudgetReset').textContent!==text)el('BudgetReset').textContent=text;
        const personalLimit=budgetUsed!==null&&budgetUsed>=100, globalLimit=globalBudgetUsed!==null&&globalBudgetUsed>=100;
        const limitText=[personalLimit?text:'',globalLimit?globalText:''].filter(Boolean).join(' ');
        if(el('LimitReset').textContent!==limitText)el('LimitReset').textContent=limitText;
        el('LimitHeading').textContent=personalLimit&&globalLimit?'Weekly and global free AI use limits reached.':globalLimit?'Global free AI use limit reached.':'Weekly free AI use limit reached.';
        if(el('GlobalBudgetReset').textContent!==globalText)el('GlobalBudgetReset').textContent=globalText;
        if(globalBudgetResetAt!==null&&Date.now()>=globalBudgetResetAt&&!budgetRefreshPending&&Date.now()-lastGlobalResetRefresh>=60000){lastGlobalResetRefresh=Date.now();budgetRefreshPending=true;void fetchBudget().finally(()=>{budgetRefreshPending=false;});}
        el('LimitNotice').hidden=!(active?.provider==='free' && (personalLimit||globalLimit));
    }
    setInterval(renderBudgetReset,1000);
    function updateBudget(budget) {
        const n=Number(budget?.usedPercent);if(!Number.isFinite(n))return;
        budgetUsed=Math.max(0,Math.min(100,n));
        const used=budgetUsed, label=`${Math.round(used)}% used`;
        const ring=el('BudgetRing'), text=el('BudgetLabel');if(!ring||!text)return;
        ring.setAttribute('stroke-dasharray',`${100-used} 100`);ring.style.strokeLinecap=used>=100?'butt':'round';text.textContent=label;
        if(budget.global?.resetAt!==undefined){const reset=Date.parse(budget.global.resetAt);globalBudgetResetAt=Number.isFinite(reset)?reset:null;}
        if(budget.global && budget.global.usedPercent!=null && Number.isFinite(Number(budget.global.usedPercent))){
            const globalUsed=Math.max(0,Math.min(100,Number(budget.global.usedPercent)));globalBudgetUsed=globalUsed;
            const globalRing=el('GlobalBudgetRing');globalRing.setAttribute('stroke-dasharray',`${100-globalUsed} 100`);globalRing.style.strokeLinecap=globalUsed>=100?'butt':'round';
            el('GlobalBudgetLabel').textContent=`Across all users (outer ring): ${globalUsed.toFixed(2)}% used this month`;
        }
        ring.closest('.ai-budget-ring').setAttribute('aria-label',`Your weekly allowance: ${label}; ${Math.round(100-used)}% remaining. ${el('GlobalBudgetLabel').textContent}`);
        renderBudgetReset();
    }
    async function fetchBudget(){
        try{const response=await fetch(workerUrl,{signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error();const data=await response.json();if(!data.budget||!Number.isFinite(Number(data.budget.usedPercent)))throw Error();updateBudget(data.budget);}
        catch{el('BudgetLabel').textContent='Unavailable';el('GlobalBudgetLabel').textContent='Across all users (outer ring): unavailable';el('BudgetRing').closest('.ai-budget-ring').setAttribute('aria-label','Budget information unavailable');}
    }
    function updateConnectButton() {
        let matches=false;
        try { const current=config(); matches=!!active && ['provider','apiBase','apiKey','model'].every(key=>active[key]===current[key]); } catch {}
        el('Connect').textContent=matches?'Connected':'Connect';
        el('Connect').disabled=matches || (connectionMode!=='free' && (modelsPending || !el('Model').value));
    }
    const pickers = {};
    function closeMenus() {
        for (const picker of Object.values(pickers)) picker.close();
    }
    function setupPicker(kind) {
        const trigger=el(kind+'Trigger'), menu=el(kind+'Menu'), select=el(kind);
        if (!trigger) return;
        const close=()=>{menu.hidden=true;trigger.setAttribute('aria-expanded','false');};
        function open(last=false) {
            if(trigger.disabled)return;
            closeMenus();
            const rect=trigger.getBoundingClientRect(), bounds=el('Dialog').getBoundingClientRect();
            const above=rect.top-bounds.top-16, below=bounds.bottom-rect.bottom-16;
            menu.classList.toggle('above',above>below);
            menu.style.maxHeight=Math.max(60,Math.min(280,Math.max(above,below)-8))+'px';
            menu.hidden=false;trigger.setAttribute('aria-expanded','true');
            const buttons=Array.from(menu.querySelectorAll('button'));
            (last?buttons.at(-1):buttons.find(button=>button.getAttribute('aria-checked')==='true')||buttons[0])?.focus();
        }
        const refresh=(placeholder)=>{
            const options=Array.from(select.options), selected=options.find(option=>option.value===select.value);
            el(kind+'Text').textContent=placeholder||selected?.textContent||selected?.text||'Select a model';
            trigger.disabled=kind==='Model'&&(modelsPending||!options.length);
            trigger.setAttribute('aria-busy',String(kind==='Model'&&modelsPending));
            menu.replaceChildren(...options.map(option=>{
                const button=document.createElement('button');button.type='button';button.role='menuitemradio';
                button.setAttribute('aria-checked',String(option.value===select.value));button.textContent=option.textContent;
                button.addEventListener('click',()=>{select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));refresh();close();trigger.focus();});
                return button;
            }));
            close();
        };
        trigger.addEventListener('click',()=>menu.hidden?open():close());
        trigger.addEventListener('keydown',event=>{
            if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();open(event.key==='ArrowUp');}
        });
        menu.addEventListener('keydown',event=>{
            const buttons=Array.from(menu.querySelectorAll('button')), index=buttons.indexOf(document.activeElement);
            if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();trigger.focus();}
            else if(event.key==='Tab')close();
            else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
                event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next]?.focus();
            }
        });
        pickers[kind]={close,refresh};refresh();
    }
    setupPicker('Provider');setupPicker('Model');
    el('Dialog').addEventListener('click',event=>{
        const dialog=el('Dialog'), bounds=dialog.getBoundingClientRect();
        if(event.target===dialog&&(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)){dialog.close();return;}
        if(!event.target.closest('.ai-picker'))closeMenus();
    });
    el('Dialog').addEventListener('close',closeMenus);
    function invalidateModels() {
        revision++;clearTimeout(loadTimer);modelsPending=false;el('Model').replaceChildren();
        updateConnectButton();
        pickers.Model?.refresh(connectionMode==='local'?'Connecting to local server…':'Enter your API key to load models');
        el('Status').textContent='';
    }
    async function loadModels({savedModel=null,autoConnect=false}={}) {
        const version=revision;
        modelsPending=true;pickers.Model?.refresh('loading models...');el('Status').textContent='';
        updateConnectButton();
        try {
            const c=config(),data=await request(c,'/models');
            if(version!==revision)return;
            const models=(data.data||[]).filter(model=>model.id).sort((a,b)=>a.id.localeCompare(b.id));
            el('Model').replaceChildren(...models.map(model=>new Option(model.display_name||model.id,model.id)));
            if(c.provider==='openai' && models.some(model=>model.id==='gpt-6-luna'))el('Model').value='gpt-6-luna';
            if(savedModel&&models.some(model=>model.id===savedModel))el('Model').value=savedModel;
            modelsPending=false;pickers.Model?.refresh(models.length?null:'No models available');
            updateConnectButton();
            el('Status').textContent=models.length?'Select a chat model, then Connect.':'No models available. Load a model on your server first.';
            if(autoConnect){
                if(savedModel && !models.some(model=>model.id===savedModel))throw new Error('Your saved AI model is unavailable. Open AI connection and choose a model to reconnect.');
                if(!models.length)throw new Error('No AI models are available for this key.');
                connect();
            }
        } catch(error) {
            if(version===revision){modelsPending=false;pickers.Model?.refresh('Could not load models');updateConnectButton();el('Status').textContent=error.message;if(autoConnect){el('Open').textContent='Reconnect AI';el('State').textContent='Automatic AI connection failed. Open Reconnect AI for details.';}}
        }
    }
    function scheduleModels() {
        invalidateModels();
        if(connectionMode==='local'||el('Key').value.trim())loadTimer=setTimeout(loadModels,500);
    }
    function providerChanged() {
        const free=connectionMode==='free';
        el('Budget').hidden=!free;el('UrlLabel').hidden=free;el('ModelLabel').hidden=free;el('Help').hidden=free;
        el('Mode').querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.mode===connectionMode)));
        if(free){invalidateModels();el('ProviderLabel').hidden=true;el('ProviderLabel').style.display='none';el('KeyLabel').hidden=true;el('KeyLabel').style.display='none';el('Privacy').textContent='StringScape does not record any user messages. Encrypted IP addresses are stored to set budgets.';updateConnectButton();void fetchBudget();return;}
        const local=connectionMode==='local';
        el('Url').value=endpoints[local?'local':el('Provider').value];
        el('KeyLabel').hidden=local;
        el('KeyLabel').style.display=local?'none':'';
        el('ProviderLabel').hidden=local;
        el('ProviderLabel').style.display=local?'none':'';
        el('Privacy').textContent=local
            ? 'Search queries (or input sequences) and result tables are sent to your local server to select references. No cloud API key is needed.'
            : 'Connecting saves your API key and connection settings in this browser for automatic reconnection. The key is masked here but stored in browser site storage, not an encrypted password vault. Disconnect removes the saved connection. Searches send your query (or input sequences) and results to your provider. Cloud API charges may apply.';
        el('Help').textContent=local?'In LM Studio, load a model, enable CORS in the developer server settings, and start the server.':'Enter an API key from your provider. Models load automatically; then choose a chat model.';
        pickers.Provider?.refresh();
        scheduleModels();
    }
    el('Open').addEventListener('click',()=>{el('Dialog').showModal();if(connectionMode==='free')void fetchBudget();});
    el('Close').addEventListener('click',()=>el('Dialog').close());
    el('Provider').addEventListener('change',()=>{cloudProvider=el('Provider').value;providerChanged();});
    el('Mode').addEventListener('click',event=>{
        const button=event.target.closest('button[data-mode]');if(!button)return;
        connectionMode=button.dataset.mode;el('Provider').value=cloudProvider;providerChanged();
    });
    el('Url').addEventListener('input',scheduleModels);
    el('Key').addEventListener('input',scheduleModels);
    el('Model').addEventListener('change',updateConnectButton);
    function connect(){
        const c=config(); if(connectionMode!=='free'&&(modelsPending||!c.model))throw new Error('Wait for models to load and select a chat model first.');
        let saved=true;
        try{localStorage.removeItem(disconnectedStorageKey);localStorage.setItem(connectionStorageKey,JSON.stringify({mode:connectionMode,cloudProvider,...c}));}catch{saved=false;}
        active=c;renderBudgetReset();useController.abort();useController=new AbortController();updateConnectButton();updatePauseButton();updateUniProtDisclosure(true);revision++;el('State').textContent=paused?'AI use paused.':saved?'':'AI connected, but this browser could not save the connection. Reconnect manually next time.';
        el('Open').textContent=`AI connected: ${c.model}`;
        el('Open').title='Manage AI connection';
        if(el('Dialog').open)el('Dialog').close();
    }
    el('Form').addEventListener('submit',event=>{
        event.preventDefault();
        try{connect();}catch(error){el('Status').textContent=error.message;}
    });
    el('Pause').addEventListener('click',()=>{
        if(!active)return;
        paused=!paused;revision++;
        try{localStorage.setItem(pauseStorageKey,String(paused));}catch{}
        if(paused)useController.abort();else useController=new AbortController();
        updatePauseButton();
        el('State').textContent=paused?'AI use paused.':'AI use resumed.';
    });
    el('Disconnect').addEventListener('click',()=>{
        let removed=true;
        try{localStorage.removeItem(connectionStorageKey);localStorage.setItem(disconnectedStorageKey,'true');}catch{removed=false;}
        useController.abort();useController=new AbortController();active=null;renderBudgetReset();updatePauseButton();updateUniProtDisclosure(false);el('Key').value='';invalidateModels();el('State').textContent=removed?'AI disconnected.':'AI disconnected, but saved site data could not be removed. Clear this site’s browser storage to forget the key.';el('Open').textContent='Connect an AI';el('Open').title='';el('Status').textContent='Disconnected.';
    });
    function restoreConnection(){
        let saved;
        try{saved=JSON.parse(localStorage.getItem(connectionStorageKey));}catch{return false;}
        if(saved?.provider==='free'){connectionMode='free';providerChanged();connect();return true;}
        if(!saved||!Object.hasOwn(endpoints,saved.provider)||typeof saved.model!=='string'||!saved.model||typeof saved.apiBase!=='string'||typeof saved.apiKey!=='string')return false;
        connectionMode=saved.provider==='local'?'local':'cloud';
        cloudProvider=Object.hasOwn(endpoints,saved.cloudProvider)&&saved.cloudProvider!=='local'?saved.cloudProvider:'openai';
        el('Provider').value=connectionMode==='cloud'?saved.provider:cloudProvider;
        const local=connectionMode==='local';
        
        el('Key').value=saved.apiKey;
        providerChanged();clearTimeout(loadTimer);
        el('Url').value=saved.apiBase;
        el('Open').textContent='Connecting AI…';
        void loadModels({savedModel:saved.model,autoConnect:true});
        return true;
    }
    if(!restoreConnection()){
        providerChanged();
        let disconnected=false;try{disconnected=localStorage.getItem(disconnectedStorageKey)==='true';}catch{}
        if(!disconnected)connect();
    }
})();
