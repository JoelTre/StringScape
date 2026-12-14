// Independent single-reference drafts, followed by a weighted consensus build.
let multiReferenceBuild=null;
let stagedPreview=null;
const stagedReferenceWeights=new Map();
let activeConformationGroup=null;
let conformationNodePresence=null;

function conformationGroupsForFiles(files,plan){
    const ids=files.map(file=>file.pdbId.toUpperCase());
    if(!plan||plan.pdbIds.length!==ids.length||!ids.every(id=>plan.pdbIds.includes(id)))return [{name:'Combined model',pdbIds:ids}];
    return plan.groups.map(group=>({name:group.name,pdbIds:group.pdbIds.slice()}));
}
function groupAtomLookup(chains){
    const lookup=new Map();
    for(const atoms of Object.values(chains))for(const atom of atoms)for(const origin of atom.draftOrigins||[])lookup.set(`${origin.draft}:${origin.node}`,atom);
    return lookup;
}
function groupedConformationPoses(union,groups){
    const lookups=groups.map(group=>groupAtomLookup(group.merged.chains));
    const unionAtoms=Object.values(union.chains).flat();
    return groups.map((group,index)=>{
        const atoms=unionAtoms.map(atom=>(atom.draftOrigins||[]).map(origin=>lookups[index].get(`${origin.draft}:${origin.node}`)).find(Boolean)||null);
        const fallback=unionAtoms.map(atom=>lookups.map(lookup=>(atom.draftOrigins||[]).map(origin=>lookup.get(`${origin.draft}:${origin.node}`)).find(Boolean)).find(Boolean)||atom);
        return {name:group.name,atoms:atoms.map((atom,i)=>atom||fallback[i]),presence:atoms.map(atom=>atom?1:0)};
    });
}


function alignDraftAssembly(assembly,onProgress=()=>{}){
    let lastPreview=0;
    const preview=(moving,fit,force=false)=>{const now=Date.now();if(force||now-lastPreview>=500){lastPreview=now;onProgress({stage:'draft-placement',moving,fit});}};
    const identity={R:[[1,0,0],[0,1,0],[0,0,1]],t:[0,0,0],tmScore:1,rmsd:0,numEquiv:0};
    const fits=assembly.structures.map(()=>null);fits[0]=identity;
    const pending=new Set(assembly.structures.map((_,i)=>i).slice(1));
    while(pending.size){
        let best=null,maxPairs=0,maxTM=0;
        for(const moving of pending)for(let anchor=0;anchor<fits.length;anchor++){
            if(!fits[anchor])continue;
            const targetGroups=assembly.groups.filter(group=>group.entries.get(anchor)?.entityType!=='other'&&group.entries.has(anchor));
            const alignmentCache=new Map();
            const pairsFor=(group,entry)=>{
                const a=group.entries.get(anchor),key=`${group.key}\u0000${entry.chain}`;
                if(!alignmentCache.has(key))alignmentCache.set(key,(referenceAlignment(a.atoms,entry.atoms)?.alignedPairs||[]).filter(pair=>pair.idx1!==null&&pair.idx2!==null));
                return alignmentCache.get(key);
            };
            const pointsFor=matches=>{
                const P=[],Q=[];
                for(const [group,entry] of matches){const a=group.entries.get(anchor);for(const pair of pairsFor(group,entry)){P.push(referenceTransformPoint(a.atoms[pair.idx1],fits[anchor]));Q.push(entry.atoms[pair.idx2]);}}
                return {P,Q};
            };
            const initial=targetGroups.filter(group=>group.entries.has(moving)).map(group=>[group,group.entries.get(moving)]);
            const initialPoints=pointsFor(initial);maxPairs=Math.max(maxPairs,initialPoints.P.length);
            if(initialPoints.P.length<3)continue;
            const origin=initialPoints.P[0],u=initialPoints.P.find(p=>dist3d(p,origin)>1);
            if(!u||!initialPoints.P.some(p=>Math.hypot((u.y-origin.y)*(p.z-origin.z)-(u.z-origin.z)*(p.y-origin.y),(u.z-origin.z)*(p.x-origin.x)-(u.x-origin.x)*(p.z-origin.z),(u.x-origin.x)*(p.y-origin.y)-(u.y-origin.y)*(p.x-origin.x))>.01))continue;
            const seeds=[superposeWeightedIterative(initialPoints.P,initialPoints.Q)],stride=Math.max(1,Math.ceil(initial.length/(initial.length>100?4:16)));
            for(let i=0;i<initial.length;i+=stride){const {P,Q}=pointsFor([initial[i]]);if(P.length>=3)seeds.push(superposeWeightedIterative(P,Q));}
            for(const type of new Set(targetGroups.map(group=>group.type))){
                const target=targetGroups.find(group=>group.type===type),incoming=assembly.structures[moving].entries.filter(entry=>entry.type===type&&entry.entityType!=='other');
                const step=Math.max(1,Math.ceil(incoming.length/(targetGroups.length>100?2:16)));
                for(let i=0;i<incoming.length;i+=step){const {P,Q}=pointsFor([[target,incoming[i]]]);if(P.length>=3)seeds.push(superposeWeightedIterative(P,Q));}
            }
            for(const seed of seeds){
                let fit=seed,matches=initial;
                for(let round=0;round<3;round++){
                    matches=[];
                    for(const type of new Set(targetGroups.map(group=>group.type))){
                        const targets=targetGroups.filter(group=>group.type===type),incoming=assembly.structures[moving].entries.filter(entry=>entry.type===type&&entry.entityType!=='other');
                        if(!targets.length||!incoming.length)continue;
                        const costs=incoming.map(entry=>targets.map(group=>{
                            const a=referenceTransformPoint(group.entries.get(anchor).center,fits[anchor]),b=referenceTransformPoint(entry.center,fit);
                            return (a.x-b.x)**2+(a.y-b.y)**2+(a.z-b.z)**2;
                        }));
                        for(const [i,j] of referenceAssign(costs))matches.push([targets[j],incoming[i]]);
                    }
                    const {P,Q}=pointsFor(matches);maxPairs=Math.max(maxPairs,P.length);if(P.length<3)break;
                    const d0=Math.max(.5,1.24*Math.cbrt(Math.max(16,P.length)-15)-1.8),d0Sq=d0*d0;
                    let candidate={...fit,...scoreFitUnderTransform(P,Q,fit.R,fit.t,d0Sq),numEquiv:P.length};
                    for(let iteration=0;iteration<12;iteration++){
                        const weights=P.map((point,i)=>{const q=referenceTransformPoint(Q[i],candidate),sq=(point.x-q.x)**2+(point.y-q.y)**2+(point.z-q.z)**2;return 1/(1+sq/d0Sq)**2;});
                        const next=hornQuaternionSuperposition(P,Q,weights),metrics=scoreFitUnderTransform(P,Q,next.R,next.t,d0Sq);
                        if(metrics.tmScore<=candidate.tmScore+1e-8)break;
                        candidate={...next,...metrics,numEquiv:P.length};
                    }
                    fit=candidate;maxTM=Math.max(maxTM,fit.tmScore);
                    if(fit.tmScore>=.35&&(!best||fit.tmScore*P.length>best.score)){best={moving,fit,score:fit.tmScore*P.length,matches:matches.slice()};preview(moving,fit);}
                }
            }
        }
        if(!best)throw new Error(`The draft homology models have no reliable structural overlap connecting them. They cannot be merged safely. Inspect the completed drafts or choose overlapping references. (Largest overlap: ${maxPairs} residues; best TM-score: ${maxTM.toFixed(3)}.)`);
        const types=new Set(best.matches.map(([group])=>group.type)),oldGroups=new Map();
        for(const group of assembly.groups){const entry=group.entries.get(best.moving);if(entry&&types.has(group.type)){oldGroups.set(entry,group);group.entries.delete(best.moving);}}
        const assigned=new Set();for(const [group,entry] of best.matches){group.entries.set(best.moving,entry);assigned.add(entry);}
        for(const [entry,oldGroup] of oldGroups){
            if(assigned.has(entry))continue;
            if(!oldGroup.entries.has(best.moving)){oldGroup.entries.set(best.moving,entry);continue;}
            let key=`${entry.chain}@draft${best.moving+1}`;while(assembly.groups.some(group=>group.key===key))key+='+';
            assembly.groups.push({key,type:entry.type,index:assembly.groups.length,entries:new Map([[best.moving,entry]])});
        }
        fits[best.moving]=best.fit;pending.delete(best.moving);preview(best.moving,best.fit,true);
    }
    assembly.groups=assembly.groups.filter(group=>group.entries.size);assembly.fits=fits;
    assembly.structures.forEach((structure,index)=>{
        for(const entry of structure.entries){
            entry.alignedAtoms=entry.atoms.map(atom=>({...atom,...referenceTransformPoint(atom,fits[index]),sourceAtoms:(atom.sourceAtoms||[]).map(source=>({...source,...referenceTransformPoint(source,fits[index])}))}));
            entry.alignedCenter=referenceTransformPoint(entry.center,fits[index]);
        }
    });
    // Ligands, ions and waters must also coincide after the final draft-derived fit.
    for(const group of [...assembly.groups]){
        if(group.entries.values().next().value.entityType!=='other')continue;
        for(const [index,entry] of [...group.entries]){
            if(index===Math.min(...group.entries.keys()))continue;
            const others=[...group.entries].filter(([i])=>i!==index).map(([,e])=>e);
            if(others.some(other=>dist3d(entry.alignedCenter,other.alignedCenter)<=4))continue;
            group.entries.delete(index);let key=`${entry.chain}@draft${index+1}`;while(assembly.groups.some(g=>g.key===key))key+='+';
            assembly.groups.push({key,type:entry.type,index:assembly.groups.length,entries:new Map([[index,entry]])});
        }
    }
    assembly.chains={};assembly.residueMaps=new Map();
    for(const group of assembly.groups){
        const representative=group.entries.get(0)||group.entries.values().next().value;assembly.chains[group.key]=representative.alignedAtoms;
        for(const [index,entry] of group.entries){
            const pairs=entry.entityType==='other'?nonPolymerPairs(representative.atoms,entry.atoms):referenceAlignment(representative.atoms,entry.atoms)?.alignedPairs||[];
            assembly.residueMaps.set(`${group.key}\u0000${index}`,{entry,map:new Map(pairs.filter(pair=>pair.idx1!==null&&pair.idx2!==null).map(pair=>[pair.idx1,pair.idx2]))});
        }
    }
    return assembly;
}

function mergeDraftModels(assembly,drafts,weights,allowed=null,unionOnly=false,includeSprings=true){
    const chains={},nodeMaps=drafts.map(()=>new Map()),nodeInfo=[],springs=new Map();
    const weighted=(items,value)=>{if(unionOnly)return value(items[0]);const total=items.reduce((sum,item)=>sum+Math.max(0,weights[item.draft]??1),0);return items.reduce((sum,item)=>sum+(total?Math.max(0,weights[item.draft]??1):1)*value(item),0)/(total||items.length);};
    for(const group of assembly.groups){
        let columns=[];
        for(const [draft,entry] of group.entries){
            if(allowed&&!allowed.has(draft))continue;
            const incoming=entry.alignedAtoms;
            if(!columns.length){columns=incoming.map(atom=>[{draft,atom}]);continue;}
            const representative=columns.map(column=>column[0].atom);
            let pairs;
            if(entry.entityType==='other'){
                pairs=nonPolymerPairs(representative,incoming);const used=new Set(pairs.map(pair=>pair.idx2));
                incoming.forEach((_,idx2)=>{if(!used.has(idx2))pairs.push({idx1:null,idx2});});
            }else pairs=referenceAlignment(representative,incoming)?.alignedPairs;
            if(!pairs)throw new Error(`Unable to merge the sequence of draft chain ${entry.chain}.`);
            columns=pairs.map(pair=>[...(pair.idx1===null?[]:columns[pair.idx1]),...(pair.idx2===null?[]:[{draft,atom:incoming[pair.idx2]}])]);
        }
        if(!columns.length)continue;
        const atoms=columns.map((items,index)=>{
            const exemplar=items.reduce((a,b)=>(weights[b.draft]??1)>(weights[a.draft]??1)?b:a).atom;
            const point={x:weighted(items,item=>item.atom.x),y:weighted(items,item=>item.atom.y),z:weighted(items,item=>item.atom.z)};
            const evidence=Math.max(...items.map(item=>item.atom.alignmentEvidence??0));
            const scores=items.filter(item=>item.atom.alignmentEvidence===evidence&&Number.isFinite(item.atom.alignmentScore)).map(item=>item.atom.alignmentScore);
            const atom={...exemplar,...point,chainId:group.key,groupKey:group.key,resSeq:index+1,
                afResSeq:exemplar.afResSeq??exemplar.resSeq,fileIndex:exemplar.afFileIndex??exemplar.fileIndex,
                sourcePdbId:exemplar.afSourcePdbId??exemplar.sourcePdbId,sourceAtoms:(exemplar.sourceAtoms||[]).map(source=>({...source,x:source.x+point.x-exemplar.x,y:source.y+point.y-exemplar.y,z:source.z+point.z-exemplar.z})),
                alignmentEvidence:evidence,alignmentScore:scores.length?Math.max(...scores):null,
                draftOrigins:items.map(item=>({draft:item.draft,resSeq:item.atom.resSeq,node:item.atom.draftNodeIndex})),mergedNodeIndex:nodeInfo.length};
            items.forEach(item=>nodeMaps[item.draft].set(item.atom.draftNodeIndex,atom.mergedNodeIndex));
            nodeInfo.push({chain:group.key,atom});return atom;
        });
        chains[group.key]=atoms;
    }
    if(includeSprings)drafts.forEach((draft,index)=>{
        if(allowed&&!allowed.has(index))return;
        for(const spring of draft.springTargets){
            const a=nodeMaps[index].get(spring.i),b=nodeMaps[index].get(spring.j);
            if(a===undefined||b===undefined||a===b)continue;
            const i=Math.min(a,b),j=Math.max(a,b),key=`${i}:${j}`;
            if(!springs.has(key))springs.set(key,{i,j,items:[],isBasePair:false});
            const pair=springs.get(key);pair.items.push({draft:index,spring});pair.isBasePair||=spring.isBasePair;
        }
    });
    // A sequence union can introduce adjacent pairs absent from every source.
    if(includeSprings)for(const atoms of Object.values(chains))for(let k=0;k<atoms.length-1;k++){
        if(atoms[k].entityType==='other')continue;
        const i=atoms[k].mergedNodeIndex,j=atoms[k+1].mergedNodeIndex,key=`${i}:${j}`;
        if(!springs.has(key))springs.set(key,{i,j,items:[],isBasePair:false});
    }
    const mergedSprings=[...springs.values()].sort((a,b)=>a.i-b.i||a.j-b.j).map(pair=>{
        const a=nodeInfo[pair.i],b=nodeInfo[pair.j],sameChain=a.chain===b.chain;
        const backbone=sameChain&&pair.j===pair.i+1&&a.atom.entityType!=='other';
        const target=pair.items.length?weighted(pair.items,item=>item.spring.target):a.atom.entityType==='nucleotide'?7:3.8;
        const weight=pair.items.length?weighted(pair.items,item=>item.spring.weight):1;
        return {i:pair.i,j:pair.j,d1:target,d2:null,sameChain,isBackbone:backbone,isBasePair:pair.isBasePair,
            springType:'PDB_only',mergedTarget:target,mergedWeight:weight};
    });
    return {chains,springs:mergedSprings,nodeMaps};
}

function beginStagedBuild(files,alphaFiles,generation){
    const oldWeights=new Map(referenceFiles.map((file,i)=>[file.pdbId,referenceInfluences[i]??1]));
    multiReferenceBuild={files,alphaFiles,generation,weights:files.map(file=>stagedReferenceWeights.get(file.pdbId)??oldWeights.get(file.pdbId)??1),
        prepareOnly:pauseBeforeFirstBuildSimulation,awaitingSimulation:false,replaying:false,
        drafts:[],kind:'draft',index:0,current:'draft:0',view:'draft:0',follow:true,busy:false,done:false,
        conformationGroups:conformationGroupsForFiles(files,typeof referenceConformationPlan==='undefined'?null:referenceConformationPlan),
        assembly:null,merged:null,alignedMode:'reference',visible:new Map(),links:true};
    renderStagedBuildControls();
}
function clearStagedBuild(){
    if(multiReferenceBuild){multiReferenceBuild.cancelled=true;multiReferenceBuild.cancelNetwork?.();if(multiReferenceBuild.normalColorMenuNodes)document.getElementById('physicsColorMenu')?.replaceChildren(...multiReferenceBuild.normalColorMenuNodes);if(multiReferenceBuild.normalColorOptions){const select=document.getElementById('physicsColorSelect');select.replaceChildren();for(const option of multiReferenceBuild.normalColorOptions)select.add(new Option(option.label,option.value));}}
    multiReferenceBuild=null;activeConformationGroup=null;conformationNodePresence=null;document.getElementById('conformationGroupSection')?.classList.add('hidden');disposeStagedPreview();
    document.getElementById('stagedModelButtons')?.classList.add('hidden');document.getElementById('buildProcessModelsSection')?.classList.add('hidden');
    document.getElementById('stagedModelComparisons')?.classList.add('hidden');
    document.getElementById('stagedStructureToggles')?.classList.add('hidden');
    const original=document.getElementById('referenceComparison');
    for(const [id,title] of [['draftCentreDistanceCard','Reference chain-centre distances'],['draftEquivalentChainsCard','Equivalent reference chains']]){
        const card=document.getElementById(id);if(card){card.querySelector('h2').textContent=title;original?.prepend(card);}
    }
    document.getElementById('physics3dCanvas')?.classList.remove('hidden');
    document.getElementById('stagedPreviewHost')?.classList.add('hidden');
}
function renderStagedReferenceControls(){
    const state=multiReferenceBuild,host=document.getElementById('referenceInfluenceControls');if(!state||!host)return;
    host.querySelector('label')?.classList.add('hidden');host.querySelectorAll('.extra-reference-slider').forEach(el=>el.remove());
    state.files.forEach((file,index)=>{
        const label=document.createElement('label');label.className='extra-reference-slider block text-xs mt-2 text-violet-300';
        const span=document.createElement('span');span.textContent=`${file.pdbId} influence on its draft and the weighted merge: ${Math.round(state.weights[index]*100)}%`;
        const input=document.createElement('input');input.type='range';input.min=0;input.max=1;input.step=.01;input.value=state.weights[index];input.className='w-full';
        input.defaultValue=String(state.weights[index]);
        input.dataset.animationKey=`referenceInfluence:${file.pdbId}:${state.files.slice(0,index).filter(other=>other.pdbId===file.pdbId).length}`;
        input.addEventListener('input',()=>{state.weights[index]=Number(input.value);stagedReferenceWeights.set(file.pdbId,state.weights[index]);span.textContent=`${file.pdbId} influence on its draft and the weighted merge: ${Math.round(state.weights[index]*100)}%`;
            if(state.kind==='draft'&&state.index===index&&!state.busy){model1Influence=state.weights[index];referenceInfluences=[model1Influence];updateReferenceCoordinateLockTargets();applyReferenceCoordinateLocks();}
        });label.append(span,input);host.append(label);
    });
}
function renderStagedBuildControls(){
    const state=multiReferenceBuild,host=document.getElementById('stagedModelButtons');if(!host)return;
    const section=document.getElementById('buildProcessModelsSection'),toggle=document.getElementById('buildProcessModelsToggle');
    section?.classList.toggle('hidden',!state);
    if(!state){host.classList.add('hidden');return;}
    if(toggle){toggle.hidden=!state.done;toggle.setAttribute('aria-expanded',String(Boolean(state.done&&state.buildModelsExpanded)));}
    host.classList.toggle('hidden',Boolean(state.done&&!state.buildModelsExpanded));host.replaceChildren();
    const buttons=document.createElement('div');buttons.style.cssText='display:flex;flex-wrap:wrap;gap:8px;flex:1;min-width:0';host.append(buttons);
    const choices=state.files.map((file,index)=>({id:`draft:${index}`,label:`Draft ${index+1} · ${file.pdbId}`,built:Boolean(state.drafts[index])}));
    choices.push({id:'aligned',label:'Aligned draft models',built:Boolean(state.assembly)});
    if(state.conformationGroups?.length>1)state.conformationGroups.forEach((group,index)=>choices.push({id:`group:${index}`,label:`Group ${index+1} · ${group.name}`,built:state.done}));
    choices.push({id:'combined',label:'Combined model',built:state.done});
    for(const choice of choices){
        const building=choice.id===state.current&&!state.done&&!state.failed,enabled=choice.built||building;
        const button=document.createElement('button');button.type='button';button.disabled=!enabled;
        button.className=enabled?'px-3 py-2 rounded-lg text-xs text-white bg-violet-700 border border-violet-400':'px-3 py-2 rounded-lg text-xs text-slate-500 bg-slate-800 border border-slate-700 cursor-not-allowed';
        button.setAttribute('aria-pressed',String(state.view===choice.id));
        if(building){const icon=document.createElement('i');icon.className='fa-solid fa-circle-notch fa-spin mr-2';icon.setAttribute('aria-hidden','true');button.append(icon);}
        button.append(document.createTextNode(choice.label));button.addEventListener('click',()=>{void selectStagedModelWithStorage(choice.id);});buttons.append(button);
    }
    updateStagedBuildETC(performance.now(),true);
}
document.getElementById('buildProcessModelsToggle')?.addEventListener('click',()=>{
    const state=multiReferenceBuild;if(!state?.done)return;
    state.buildModelsExpanded=!state.buildModelsExpanded;
    renderStagedBuildControls();
});
function stagedLiveView(){return !multiReferenceBuild||(multiReferenceBuild.view===multiReferenceBuild.current||multiReferenceBuild.done&&multiReferenceBuild.view.startsWith('group:'))&&multiReferenceBuild.current!=='aligned'&&(!multiReferenceBuild.busy||Boolean(physicsPreparationPreview));}
// Draft review retains the packed network on disk while another view is active.
// Only the network is paged: draft geometry and other shared model objects keep
// their existing identities throughout the build and merge.
async function stagedDraftSprings(draft){
    if(draft.viewState?.springs)return draft.viewState.springs;
    if(!draft.springCacheKey)throw Error('Draft spring network is unavailable.');
    const packed=await AnimationStorage.read(draft.springCacheKey);
    if(!packed?.packed)throw Error('Draft spring network is unavailable in browser storage.');
    return physicsSpringNetworkView(packed);
}
async function loadStagedDraftSprings(state,index){
    const draft=state.drafts[index];if(!draft||draft.viewState?.springs)return;
    const springs=await stagedDraftSprings(draft);
    if(state!==multiReferenceBuild||state.drafts[index]!==draft)throw Error('The draft is no longer available.');
    draft.viewState.springs=springs;
}
async function offloadInactiveDraftSprings(state=multiReferenceBuild){
    if(!state?.done||state!==multiReferenceBuild)return;
    for(let index=0;index<state.drafts.length;index++){
        const draft=state.drafts[index],view=draft.viewState,network=view?.springs;
        if(!network?.packed||state.view===`draft:${index}`||state.pendingDraftView===`draft:${index}`)continue;
        const key=draft.springCacheKey||`stringscape-draft-springs:${animationId()}`;
        try{await AnimationStorage.write(key,network);}catch(error){console.warn('Could not offload draft springs:',error);continue;}
        if(state!==multiReferenceBuild||!state.done||state.view===`draft:${index}`||state.pendingDraftView===`draft:${index}`||view.springs!==network)continue;
        draft.springCacheKey=key;view.springs=null;
    }
}
async function selectStagedModelWithStorage(id){
    const state=multiReferenceBuild;if(!state)return;
    const request=Symbol('draft selection');state.pendingDraftRequest=request;state.pendingDraftView=id;
    try{if(id.startsWith('draft:'))await loadStagedDraftSprings(state,Number(id.slice(6)));
        if(state!==multiReferenceBuild||state.pendingDraftRequest!==request)return;
        state.follow=id===state.current;selectStagedModel(id);void offloadInactiveDraftSprings(state);
    }catch(error){if(state.pendingDraftRequest===request)showError('Could not open draft: '+error.message);}
    finally{if(state.pendingDraftRequest===request){delete state.pendingDraftView;delete state.pendingDraftRequest;}}
}
function updateStagedColourControls(state,id){
    const select=document.getElementById('physicsColorSelect');
    if(state.lastColourView!=='aligned'&&state.normalColorOptions)state.liveColorMode=physicsColorMode;
    state.lastColourView=id;
    if(!state.normalColorOptions)state.normalColorOptions=[...select.options].map(option=>({value:option.value,label:option.textContent}));
    if(id==='aligned'){
        if(!state.normalColorMenuNodes)state.normalColorMenuNodes=[...document.getElementById('physicsColorMenu').childNodes];
        select.replaceChildren();
        for(const [value,label] of [['reference','Draft model ID'],['chain','Chains'],['protein','Protein ID'],['equivalent','Equivalent chains'],['aligned','Alignment'],['distance','Distance difference']])select.add(new Option(label,value));
        select.value=state.alignedMode;physicsColorMode=state.alignedMode;syncPhysicsColorMenu();
    }else{
        if(state.normalColorMenuNodes){document.getElementById('physicsColorMenu').replaceChildren(...state.normalColorMenuNodes);state.normalColorMenuNodes=null;}
        const oldValue=select.value;select.replaceChildren();for(const option of state.normalColorOptions)select.add(new Option(option.label,option.value));
        physicsColorMode=state.normalColorOptions.some(option=>option.value===oldValue)?oldValue:'chain';select.value=physicsColorMode;syncPhysicsColorMenu();
    }
}
function selectStagedModel(id){
    const state=multiReferenceBuild;if(!state)return;
    if(state.done&&state.conformationGroups?.length===1&&id.startsWith('group:'))id='combined';
    if(state.done&&state.conformationGroups?.length>1&&(id==='combined'||id.startsWith('group:'))){
        state.view=id;state.current='combined';state.follow=true;
        updateStagedColourControls(state,id);
        setPhysicsColorMode(state.liveColorMode??'chain');
        renderSpringCullingStats(null,'The combined model uses springs from its drafts. Select a draft to see its culling results.');
        document.getElementById('physics3dCanvas').classList.remove('hidden');
        document.getElementById('stagedPreviewHost').classList.add('hidden');
        document.getElementById('stagedStructureToggles').classList.add('hidden');
        disposeStagedPreview();
        if(id.startsWith('group:'))selectConformationGroup(Number(id.split(':')[1]));
        else {if(animationPlaying||animationPreparing)stopAnimation(true);if(state.groupAnimation)activateAnimation(state.groupAnimation);}
        renderStagedBuildControls();return;
    }
    if(typeof animationPlaying!=='undefined'&&animationPlaying)stopAnimation(true);
    state.view=id;renderStagedBuildControls();
    if(id.startsWith('draft:'))renderSpringCullingStats(state.drafts[Number(id.split(':')[1])]?.viewState?.springs?.cullingStats);
    else if(id==='aligned')renderSpringCullingStats(null,'Culling results are available for each draft model.');
    updateStagedColourControls(state,id);
    document.getElementById('physics3dCanvas').classList.toggle('hidden',!stagedLiveView());
    document.getElementById('stagedPreviewHost').classList.toggle('hidden',stagedLiveView());
    document.getElementById('stagedStructureToggles').classList.toggle('hidden',id!=='aligned');
    if(stagedLiveView()){disposeStagedPreview();setPhysicsColorMode(state.liveColorMode??(state.done||!document.getElementById('autoRunBuildSimulation').checked?'chain':'running-simulation'));}
    else if(id==='aligned')renderStagedPreview();
    else setPhysicsColorMode(physicsColorMode);
}
function failStagedBuild(error,state=multiReferenceBuild){
    if(!state||state.cancelled||error.name==='AbortError'||state!==multiReferenceBuild||state.generation!==modelBuildGeneration)return;
    globalThis.BuildTimeline?.finish('Failed');
    state.failed=true;state.busy=false;physicsRunning=false;modelLoading=false;modelBuildStartedAt=null;updateBuildButtonState();
    document.getElementById('groupSimulationStatusText').textContent=error.message;
    document.getElementById('modelBuildTime').textContent='Combined model build stopped';renderStagedBuildControls();showError(error.message);
}
function buildStagedFullNetwork(input,state){
    return new Promise((resolve,reject)=>{
        const url=URL.createObjectURL(new Blob([physicsSimulationWorkerSource()],{type:'application/javascript'})),worker=new Worker(url);URL.revokeObjectURL(url);
        const finish=(error,packed)=>{worker.terminate();state.cancelNetwork=null;error?reject(error):resolve(packed);};
        state.cancelNetwork=()=>finish(new DOMException('Build cancelled','AbortError'));
        worker.onerror=event=>finish(new Error(event.message));worker.onmessage=({data})=>{if(data.error)finish(new Error(data.error));else if(data.command==='springsBuilt'){if(Number.isFinite(data.constructionMs))globalThis.BuildTimeline?.recordDuration('Draft merge spring network construction (worker)',data.constructionMs);if(Number.isFinite(data.cullingMs))globalThis.BuildTimeline?.recordDuration('Draft merge spring culling (worker)',data.cullingMs);finish(null,{packed:data.packed,input:data.input});}};
        worker.postMessage({command:'buildSprings',input,returnInput:true,revision:1,cutoff:springCutoffVal,influences:referenceInfluences.slice(),culling:springCullingSettings()},MemoryData.buffers(input));
    });
}
function draftAlignmentEvidence(node){
    if(!node.usedInAlignment)return 0;
    const reference=node.idx1!=null?node.res.atoms1[node.idx1]:null;
    const target=node.idx2!=null?node.res.atoms2[node.idx2]:null;
    const refCode=reference?.singleChar?.toUpperCase(),targetCode=target?.singleChar?.toUpperCase();
    if(refCode&&targetCode&&refCode===targetCode)return 3;
    if(refCode&&targetCode&&reference?.entityType!=='nucleotide'&&target?.entityType!=='nucleotide'&&isSimilarAA(refCode,targetCode))return 2;
    return 1;
}
function draftAlignmentScore(node){
    if(!node.usedInAlignment)return null;
    const reference=node.idx1!=null?node.res.atoms1[node.idx1]:null,target=node.idx2!=null?node.res.atoms2[node.idx2]:null;
    const a=reference?.singleChar?.toUpperCase(),b=target?.singleChar?.toUpperCase();
    return a&&b&&a!==b&&reference?.entityType!=='nucleotide'&&target?.entityType!=='nucleotide'?getBLOSUM62Score(a,b):null;
}
async function captureStagedDraft(state){
    const entries=simulationAtomEntries(),coordinates=simulationAtomCoordinates(entries,false),fullAtoms=physicsNodes.map(()=>[]);
    entries.forEach((entry,index)=>fullAtoms[entry.nodeIndex].push({...entry.source,...coordinates[index]}));
    const chains={},chainIdentities={};
    physicsNodes.forEach((node,index)=>{
        const original=node.res.atoms2[node.idx2]||node.res.atoms1[node.idx1],chain=node.res.c1;
        if(!chains[chain])chains[chain]=[];
        if(!chainIdentities[chain]){
            const ids=new Set(),names=new Set(),addName=value=>{if(value?.trim())names.add(value.trim().toLowerCase().replace(/\s+/g,' '));};
            let target=node.res.c2;
            const seenAliases=new Set();
            while(target&&state.bridgeProteinAliases?.has(target)&&!seenAliases.has(target)){seenAliases.add(target);target=state.bridgeProteinAliases.get(target);}
            if(target&&state.bridgeProteinAliases?.size)ids.add(`BRIDGE:${target}`);
            const accession=uniProtAccession(original.sourcePdbId||'');
            if(accession){ids.add(accession);const annotation=uniProtAnnotations.get(accession);addName(annotation?.name);
                for(const gene of annotation?.raw?.genes||[])addName(gene.geneName?.value);}
            // Reference metadata also covers chains without an AlphaFold identity.
            const normalize=value=>String(value).replace(/:\s*/,':');
            for(const record of chainMappingReport?.records||[]){
                if(record.pdbId?.toUpperCase()!==state.files[state.index].pdbId.toUpperCase())continue;
                if(!(record.chains||[]).some(value=>normalize(value)===normalize(chain)||normalize(value)===normalize(`${record.pdbId}:${chain}`)||value===record.chainAliases?.[chain]))continue;
                for(const id of record.accessions||[])ids.add(id.toUpperCase());addName(record.name);
            }
            chainIdentities[chain]={ids:[...ids],names:[...names]};
        }
        chains[chain].push({...original,x:node.x,y:node.y,z:node.z,sourceAtoms:fullAtoms[index],draftNodeIndex:index,alignmentEvidence:draftAlignmentEvidence(node),alignmentScore:draftAlignmentScore(node),
            afResSeq:original.resSeq,afFileIndex:original.fileIndex,afSourcePdbId:original.sourcePdbId});
    });
    const viewState={groupSimulation,occlusion:Float32Array.from(physicsOcclusionFactors),residueSpeeds:residueSpeedState.speeds.slice(),residueSpeedScale:residueSpeedState.scale,nodes:physicsNodes,alignments:alignmentResults,blocks:morphMatrixBlocks,springs:physicsSprings,positions:physicsPositions,offset:{...physicsCenterOffset},
        referenceFiles:referenceFiles.slice(),referenceInfluences:referenceInfluences.slice(),model1Influence,model2Influence,referenceAssembly,modelData1:{...modelData1,matrixCache:new Map()},modelData2:{...modelData2,matrixCache:new Map()}};
    const springTargets=MemoryData.builder(['i','j','target','weight','isBackbone','isBasePair']);
    if(!state.prepareOnly){
        const input=physicsSpringInputSnapshot();for(let i=0;i<input.flags.length;i++)input.flags[i]&=~1;
        const result=await buildStagedFullNetwork(input,state),packed=result.packed;
        if(state!==multiReferenceBuild||state.generation!==modelBuildGeneration)throw new DOMException('Build cancelled','AbortError');
        updatePhysicsSpringConfidence(packed,hydratePhysicsSpringInput(result.input),validationState.pae);
        const scratch={referenceValues:new Array(packed.referenceCount||0)};
        for(let index=0;index<packed.length;index++){
            const spring=physicsWorkerSpringAt(packed,index,scratch);spring.afConfidenceRevision=springPaeRevision;
            const active=getActiveSpring(spring);if(active)springTargets.push({i:spring.i,j:spring.j,target:active.targetRestLen,weight:active.weight,isBackbone:Number(spring.isBackbone),isBasePair:Number(spring.isBasePair)});
        }
    }
    MemoryData.packAtoms({chains});
    return {id:`Draft ${state.index+1} · ${state.files[state.index].pdbId}`,chains,chainIdentities,springTargets:springTargets.finish(),viewState};
}
function restoreStagedAlignments(state,index){
    const saved=state.precomputedAlignments[index];
    alignmentResults=saved.results;
    automaticChainMatches.clear();
    for(const [chain,match] of saved.matches)automaticChainMatches.set(chain,match);
    globalThis.ChainMergingReport?.setAnnotations(uniProtAnnotations);
    globalThis.ChainMergingReport?.update(alignmentResults,{modelChains:modelData2.chains,referenceChains:modelData1.chains,reference:referenceFiles.map(file=>file.pdbId).join(', '),accessionForId:uniProtAccession});
    matrixDataVersion++;renderAlignmentTable();buildMorphMatrixBlocks();
}
async function startStagedDraft(index,state){
    if(state.replaying)return resumePreparedStagedDraft(index,state);
    if(state.prepareOnly)pauseBeforeFirstBuildSimulation=true;
    if(state!==multiReferenceBuild||state.generation!==modelBuildGeneration)return;
    globalThis.DeveloperLog?.record(`Building draft ${index+1}/${state.files.length}: ${state.files[index].pdbId}`);
    state.index=index;state.kind='draft';state.current=`draft:${index}`;state.busy=true;
    if(state.follow)state.view=state.current;renderStagedBuildControls();
    modelLoading=true;physicsRunning=false;referenceAssembly=null;referenceFiles=[state.files[index]];currentReferenceFile=referenceFiles[0];
    model1Influence=state.weights[index];referenceInfluences=[model1Influence];
    modelData1.pdbId=referenceFiles[0].pdbId;document.getElementById('PDBTitle').textContent=modelData1.pdbId;modelData1.chains=referenceFiles[0].parsed.chains;modelData1.caAtoms=referenceFiles[0].parsed.allAtoms;
    modelData1.matrixCache.clear();modelData2.matrixCache.clear();selectedPairKey=null;editedChainMatches.clear();
    populateChainSelectors();
    if(state.directReferences){modelData2.chains=modelData1.chains;modelData2.caAtoms=modelData1.caAtoms;setDirectReferenceAlignments(modelData1.chains);}
    else if(state.precomputedAlignments?.[index])restoreStagedAlignments(state,index);
    else if(!await computeAllChainAlignments()||state!==multiReferenceBuild)return;
    await initPhysicsSimulation();resetPhysicsGraphHistory();renderChainLegends();resetCanvasViews();drawIndividualMatrices();drawDifferenceMatrix();drawMorphMatrix();
    modelLoading=false;state.busy=false;readyModelGeneration=state.generation;hidePhysicsViewerLoading();
    if(state.follow)selectStagedModel(state.current);else selectStagedModel(state.view);
    if(state.prepareOnly||state.directReferences&&!springNetworkDeferred)await advanceStagedBuild();
}
async function advanceStagedBuild(){
    const state=multiReferenceBuild;if(!state||state.busy||state.kind!=='draft')return;
    state.busy=true;physicsRunning=false;renderStagedBuildControls();
    if(state.prepareOnly){
        updateRotationalSymmetry(true);
        while(patternVarianceJob&&state===multiReferenceBuild)await new Promise(resolve=>setTimeout(resolve,50));
        if(state!==multiReferenceBuild)return;
        await updatePatternVariance(true);
    }
    const draft=await captureStagedDraft(state);state.drafts[state.index]=draft;
    if(state!==multiReferenceBuild||state.generation!==modelBuildGeneration)return;
    if(state.index+1<state.files.length){await startStagedDraft(state.index+1,state);return;}
    const alignTiming=globalThis.BuildTimeline?.start('Aligned draft models');
    state.kind='aligned';state.current='aligned';if(state.follow)state.view='aligned';renderStagedBuildControls();
    document.getElementById('groupSimulationStatusText').textContent='TM-aligning completed draft homology models…';
    state.alignmentPreview={structures:state.drafts.map(draft=>({file:{pdbId:draft.id},entries:Object.entries(draft.chains).map(([chain,atoms])=>({chain,alignedAtoms:atoms,alignedCenter:referenceCenter(atoms)}))})),fits:state.drafts.map(()=>null)};
    selectStagedModel(state.view);
    const id=++modellingCalculationVersion;
    const output=await runModellingWorker({id,operation:'drafts',settings:{mode:alignmentMode,gapOpen:alignmentGapOpen,gapExtend:alignmentGapExtend},
        files:state.drafts.map(draft=>({pdbId:draft.id,chainIdentities:draft.chainIdentities,parsed:{chains:draft.chains}}))},progress=>{
        if(progress.stage!=='draft-placement'||state!==multiReferenceBuild||state.generation!==modelBuildGeneration)return;
        globalThis.DeveloperLog?.record(`Aligned draft ${progress.moving+1}: TM-score ${progress.fit?.tmScore ?? 'unavailable'}, RMSD ${progress.fit?.rmsd ?? 'unavailable'}`);
        state.alignmentPreview.fits[progress.moving]=progress.fit;
        if(state.view==='aligned')applyStagedPreviewFit(progress.moving,progress.fit);
    });
    if(state!==multiReferenceBuild||state.generation!==modelBuildGeneration)return;
    state.alignmentPreview=null;state.assembly=MemoryData.packAtoms(shareAssemblySourceAtoms(output.assembly,state.drafts.map(draft=>({pdbId:draft.id,chainIdentities:draft.chainIdentities,parsed:{chains:draft.chains}}))));renderStagedComparisonTables();selectStagedModel(state.view);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    {
        for(const group of state.conformationGroups){
            const indices=new Set(state.files.flatMap((file,index)=>group.pdbIds.includes(file.pdbId.toUpperCase())?[index]:[]));
            globalThis.DeveloperLog?.record(`Merging conformation group: ${group.name || group.pdbIds.join(', ')}`);
            group.merged=mergeDraftModels(state.assembly,state.drafts,state.weights,indices,false,!state.prepareOnly);
        }
        // The final topology is a union. Coordinates always come from one state,
        // never an average across different conformations.
        state.merged=mergeDraftModels(state.assembly,state.drafts,state.weights,null,true,!state.prepareOnly);
        state.groupPoses=groupedConformationPoses(state.merged,state.conformationGroups);
        const firstPresent=Object.values(state.merged.chains).flat();
        firstPresent.forEach((atom,i)=>{const source=state.groupPoses.find(pose=>pose.presence[i])?.atoms[i];if(source)Object.assign(atom,{x:source.x,y:source.y,z:source.z,sourceAtoms:source.sourceAtoms});});
    }
    globalThis.BuildTimeline?.end(alignTiming);
    MemoryData.packAtoms(state.merged);if(state.groupPoses)MemoryData.packAtoms(state.groupPoses);
    await startCombinedStagedModel(state);
}
function setDirectReferenceAlignments(chains){
    const identity={R:[[1,0,0],[0,1,0],[0,0,1]],t:[0,0,0],tmScore:1,rmsd:0,numEquiv:0};
    alignmentResults=Object.entries(chains).map(([chain,atoms])=>({c1:chain,c2:chain,atoms1:atoms,atoms2:atoms,entityType:atoms[0]?.entityType||'protein',
        referenceOnly:false,seq1:atoms.map(atom=>atom.singleChar||'X').join(''),seq2:atoms.map(atom=>atom.singleChar||'X').join(''),align1:atoms.map(atom=>atom.singleChar||'X').join(''),align2:atoms.map(atom=>atom.singleChar||'X').join(''),map1To2:new Map(atoms.map((_,i)=>[i,i])),map2To1:new Map(atoms.map((_,i)=>[i,i])),isEquivalent:true,score:0,alignedPairs:atoms.map((_,index)=>({idx1:index,idx2:index})),modellingFit:{...identity,numEquiv:atoms.length},
        initialCoordinates:new Float64Array(atoms.flatMap(atom=>[atom.x,atom.y,atom.z])),identity:100,similarity:100,
        tmMetrics:{tmScore:1,rmsd:0,averageDistance:0},alignmentDistances:{byModel:[atoms.map(()=>0),atoms.map(()=>0)],columns:atoms.map(()=>0)}}));
    buildMorphMatrixBlocks();
}
async function startCombinedStagedModel(state){
    if(state!==multiReferenceBuild||state.generation!==modelBuildGeneration)return;
    state.kind='combined';state.current='combined';if(state.follow)state.view='combined';state.busy=true;modelLoading=true;
    referenceAssembly=null;referenceFiles=state.files;referenceInfluences=state.weights.slice();
    const chains=state.merged.chains;modelData1.chains=chains;modelData1.caAtoms=Object.values(chains).flat();modelData1.pdbId='Merged draft model';
    modelData2.chains=chains;modelData2.caAtoms=modelData1.caAtoms;modelData1.matrixCache.clear();modelData2.matrixCache.clear();
    setDirectReferenceAlignments(chains);
    selectedPairKey=null;if(state.prepareOnly)pauseBeforeFirstBuildSimulation=true;
    await initPhysicsSimulation();
    if(state!==multiReferenceBuild||state.generation!==modelBuildGeneration)return;
    resetPhysicsGraphHistory();
    populateChainSelectors();renderAlignmentTable();renderChainLegends();resetCanvasViews();drawIndividualMatrices();drawDifferenceMatrix();drawMorphMatrix();
    state.busy=state.prepareOnly;modelLoading=false;readyModelGeneration=state.generation;hidePhysicsViewerLoading();
    schedulePreparedOverviewCapture();
    if(state.prepareOnly){
        state.done=true;preSimulationAnalysisGeneration=state.generation;
        updateRotationalSymmetry(true);
        while(patternVarianceJob&&state===multiReferenceBuild)await new Promise(resolve=>setTimeout(resolve,50));
        if(state!==multiReferenceBuild)return;
        await updatePatternVariance(true);
        if(state!==multiReferenceBuild)return;
        await animationOnModelReady();
        if(state!==multiReferenceBuild)return;
        await createGroupedConformationAnimation();
        if(state!==multiReferenceBuild)return;
        state.awaitingSimulation=true;state.busy=false;
        globalThis.BuildTimeline?.pause();
        setPhysicsColorMode('chain');state.liveColorMode='chain';
        animationReadyGeneration=state.generation;
        void loadSimulationIntoMolstar();
    }
    selectStagedModel(state.view);renderStagedBuildControls();
}
async function beginPreparedStagedSimulation(){
    const state=multiReferenceBuild;if(!state?.awaitingSimulation||state.busy)return;
    globalThis.BuildTimeline?.resume();
    state.busy=true;
    try{
        if(animationPlaying||animationPreparing)stopAnimation(true);
        syncActiveAnimation();
        for(const entry of animationLibrary)await loadAnimationGeometry(entry);
        if(state!==multiReferenceBuild)return;
        state.preservedAnimations=animationLibrary.slice();state.preservedActiveId=animationActiveId;
        state.awaitingSimulation=false;state.prepareOnly=false;state.replaying=true;state.done=false;
        state.follow=true;modelBuildCompleted=false;preSimulationAnalysisGeneration=null;animationReadyGeneration=null;
        buildSimulationStatus='running';updateBuildButtonState();
        await resumePreparedStagedDraft(0,state);
    }catch(error){failStagedBuild(error,state);}
}
async function resumePreparedStagedDraft(index,state){
    if(state!==multiReferenceBuild||state.generation!==modelBuildGeneration)return;
    const saved=state.drafts[index].viewState;
    state.index=index;state.kind='draft';state.current=state.view=`draft:${index}`;state.busy=true;
    physicsRunning=false;modelLoading=true;referenceAssembly=saved.referenceAssembly;
    referenceFiles=saved.referenceFiles.slice();referenceInfluences=saved.referenceInfluences.slice();
    currentReferenceFile=referenceFiles[0];model1Influence=saved.model1Influence;model2Influence=saved.model2Influence;
    modelData1={...saved.modelData1,matrixCache:new Map(saved.modelData1.matrixCache)};
    modelData2={...saved.modelData2,matrixCache:new Map(saved.modelData2.matrixCache)};
    morphMatrixBlocks=saved.blocks;physicsPositions=saved.positions;
    alignmentResults=saved.alignments;
    pauseBeforeFirstBuildSimulation=false;
    await initPhysicsSimulation(saved.nodes);resetPhysicsGraphHistory();
    state.drafts[index].viewState.groupSimulation=groupSimulation;
    if(state!==multiReferenceBuild)return;
    modelLoading=false;state.busy=false;readyModelGeneration=state.generation;
    populateChainSelectors();renderAlignmentTable();renderChainLegends();hidePhysicsViewerLoading();
    selectStagedModel(state.current);renderStagedBuildControls();
}
function refreshPreparedStagedAnimations(){
    const state=multiReferenceBuild;if(!state?.preservedAnimations)return false;
    animationLibrary=state.preservedAnimations;
    const coords=animationNodeCoordinates(),displayCoords=animationNodeCoordinates(true);
    for(const entry of animationLibrary)for(const frame of entry.frames){
        const pose=state.groupPoses?.[frame.conformationGroup];
        frame.coords=pose?MemoryData.vectors(pose.atoms.map((atom,index)=>{
            const node=physicsNodes[index];
            return [atom.x-physicsCenterOffset.cx+node.x-node.initX,atom.y-physicsCenterOffset.cy+node.y-node.initY,atom.z-physicsCenterOffset.cz+node.z-node.initZ];
        })):coords;
        frame.displayCoords=pose?frame.coords:displayCoords;frame.atomOffsets=pose?animationResidueOffsets(pose.atoms):null;
        if(pose)frame.groupPresence=pose.presence.slice();
    }
    const active=animationLibrary.find(entry=>entry.id===state.preservedActiveId)||animationLibrary[0];
    if(active)activateAnimation(active);
    delete state.preservedAnimations;delete state.preservedActiveId;
    animationModelStorageKey=animationSessionKey();
    keyframeDifferenceCache=null;bindingSiteCache=null;
    renderAnimationTimeline();saveAnimation();
    return true;
}
function installStagedMergedSprings(){
    const state=ensurePhysicsSimulationWorker(),build=multiReferenceBuild;
    if(state.stagedMerged===build.merged)return;
    state.stagedMerged=build.merged;state.springInput=physicsSpringInputSnapshot();for(let i=0;i<state.springInput.flags.length;i++)state.springInput.flags[i]&=~1;state.inputSent=true;
    state.buildCutoff=springCutoffVal;state.buildRevision=(state.buildRevision||0)+1;state.buildPending=true;
    const packed=packPhysicsWorkerSprings(build.merged.springs);packed.packed=true;packed.cutoff=springCutoffVal;packed.nodeCount=physicsNodes.length;
    const packet={command:'installSprings',revision:state.buildRevision,packed,input:state.springInput,influences:referenceInfluences.slice()};
    state.worker.postMessage(packet,MemoryData.buffers({packed,input:state.springInput}));
}
function renderStagedComparisonTables(){
    const state=multiReferenceBuild,previous=referenceAssembly;
    try{referenceAssembly=state.assembly;renderReferenceComparison();}finally{referenceAssembly=previous;}
    const host=document.getElementById('stagedModelComparisons');host.classList.remove('hidden');
    for(const [id,title] of [['draftCentreDistanceCard','Chain-centre distances of aligned draft homology models'],['draftEquivalentChainsCard','Equivalent homology model chains']]){
        const card=document.getElementById(id);card.querySelector('h2').textContent=title;host.append(card);
    }
    document.getElementById('referenceComparison').classList.add('hidden');
}

// Evaluate each draft with the same state used by its preview, then map its
// values through the residue origins retained by the merge.
function stagedCombinedConfidence(state){
    const saved={physicsNodes,physicsSprings,morphMatrixBlocks,physicsPositions,physicsCenterOffset,referenceFiles,referenceInfluences,referenceAssembly,model1Influence,model2Influence};
    const draftScores=[];
    try{
        state.readingDraftConfidence=true;
        for(const draft of state.drafts){
            const view=draft.viewState;
            physicsNodes=view.nodes;physicsSprings=view.springs;morphMatrixBlocks=view.blocks;physicsPositions=view.positions;
            physicsCenterOffset=view.offset;referenceFiles=view.referenceFiles;referenceInfluences=view.referenceInfluences;
            referenceAssembly=view.referenceAssembly;model1Influence=view.model1Influence;model2Influence=view.model2Influence;
            draftScores.push(calculateModelConfidence());
        }
    }finally{
        ({physicsNodes,physicsSprings,morphMatrixBlocks,physicsPositions,physicsCenterOffset,referenceFiles,referenceInfluences,referenceAssembly,model1Influence,model2Influence}=saved);
        state.readingDraftConfidence=false;
    }
    const fields=['scores','local','placement2','placement5'];
    const result=Object.fromEntries(fields.map(field=>[field,Array(physicsNodes.length).fill(null)]));
    physicsNodes.forEach((node,index)=>{
        const atom=validationAtom(node,'af'),mergedIndex=atom?.mergedNodeIndex;
        const pose=Number.isInteger(activeConformationGroup)?state.groupPoses?.[activeConformationGroup]:null;
        const source=Number.isInteger(mergedIndex)?pose?.atoms?.[mergedIndex]||atom:atom;
        const origins=source?.draftOrigins||[];
        for(const field of fields){
            const available=origins.flatMap(origin=>{const value=draftScores[origin.draft]?.[field]?.[origin.node];return Number.isFinite(value)?[{value,weight:Math.max(0,state.weights[origin.draft]??1)}]:[];});
            if(!available.length)continue;
            const total=available.reduce((sum,item)=>sum+item.weight,0);
            result[field][index]=available.reduce((sum,item)=>sum+item.value*(total?item.weight:1),0)/(total||available.length);
        }
    });
    return result;
}
function stagedSnapshotColors(draft){
    const saved={modelData1,modelData2,physicsNodes,physicsSprings,morphMatrixBlocks,physicsPositions,physicsCenterOffset,referenceFiles,referenceInfluences,referenceAssembly,model1Influence,model2Influence,groupSimulation,instancedNodeMesh,backboneChains,physicsDifferenceMode,physicsOriginColorMode,physicsOcclusionFactors};
    const speedCache={...residueSpeedState};
    const cache={pairs:validationState.pairs,byPair:validationState.byPair,nodeColors:validationState.nodeColors};
    const colors=draft.viewState.nodes.map(()=>new THREE.Color('#94a3b8'));
    try{
        modelData1=draft.viewState.modelData1;modelData2=draft.viewState.modelData2;
        physicsNodes=draft.viewState.nodes;physicsSprings=draft.viewState.springs;morphMatrixBlocks=draft.viewState.blocks;physicsPositions=draft.viewState.positions;
        physicsCenterOffset=draft.viewState.offset;referenceFiles=draft.viewState.referenceFiles;referenceInfluences=draft.viewState.referenceInfluences;
        referenceAssembly=draft.viewState.referenceAssembly;model1Influence=draft.viewState.model1Influence;model2Influence=draft.viewState.model2Influence;
        physicsOcclusionFactors=draft.viewState.occlusion??[];
        Object.assign(residueSpeedState,{nodes:physicsNodes,speeds:draft.viewState.residueSpeeds??[],scale:draft.viewState.residueSpeedScale??1});
        groupSimulation=draft.viewState.groupSimulation??{complete:true};backboneChains=[];physicsDifferenceMode=physicsColorMode==='difference';physicsOriginColorMode=physicsColorMode==='origin';
        instancedNodeMesh={instanceColor:{},setColorAt(index,color){colors[index].copy(color);},getColorAt(index,color){color.copy(colors[index]);}};
        if(['constraint-confidence','spring-strain','model-confidence','alpha-pae'].includes(physicsColorMode))calculateValidationPairs();
        updatePhysicsNodeColors();
    }finally{
        ({modelData1,modelData2,physicsNodes,physicsSprings,morphMatrixBlocks,physicsPositions,physicsCenterOffset,referenceFiles,referenceInfluences,referenceAssembly,model1Influence,model2Influence,groupSimulation,instancedNodeMesh,backboneChains,physicsDifferenceMode,physicsOriginColorMode,physicsOcclusionFactors}=saved);
        Object.assign(residueSpeedState,speedCache);
        Object.assign(validationState,cache);updatePhysicsSequences();
    }
    return colors;
}
function saveStagedPreviewCamera(preview){
    if(!preview?.camera||!preview.pivot||!preview.state)return;
    preview.state.previewCameras??=new Map();
    preview.state.previewCameras.set(preview.view,{
        cameraPosition:preview.camera.position.clone(),cameraQuaternion:preview.camera.quaternion.clone(),cameraUp:preview.camera.up.clone(),target:preview.target.clone(),zoom:preview.camera.zoom,
        pivotPosition:preview.pivot.position.clone(),pivotQuaternion:preview.pivot.quaternion.clone()
    });
}
function restoreStagedPreviewCamera(state,view,camera,pivot,target){
    const saved=state.previewCameras?.get(view);if(!saved)return;
    camera.position.copy(saved.cameraPosition);camera.quaternion.copy(saved.cameraQuaternion);camera.up.copy(saved.cameraUp || new THREE.Vector3(0,1,0));target.copy(saved.target || new THREE.Vector3());camera.zoom=saved.zoom;
    pivot.position.copy(saved.pivotPosition);pivot.quaternion.copy(saved.pivotQuaternion);camera.updateProjectionMatrix();
}
function disposeStagedPreview(){
    if(!stagedPreview)return;saveStagedPreviewCamera(stagedPreview);stagedPreview.lifecycle.cancelled=true;stagedPreview.observer.disconnect();
    stagedPreview.scene.traverse(object=>{object.dispose?.();object.geometry?.dispose();for(const material of Array.isArray(object.material)?object.material:[object.material])material?.dispose();});
    stagedPreview.renderer.dispose();stagedPreview.renderer.forceContextLoss();stagedPreview=null;document.getElementById('stagedPreviewHost')?.replaceChildren();
}
function addStagedDraftGeometry(object,points,colors,lifecycle,render,colorMode=physicsColorMode){
    if(!points.length)return;
    const mode=physicsRepresentation,polymer=points[0].entityType!=='other';
    if(['cartoon','mol-cartoon'].includes(mode)&&polymer&&points.length>1){
        const ribbon=createCartoonRibbon(points,(i,target)=>target.copy(colors[i]),()=>true,()=>false,()=>viewerSizes.physics.backbone,()=>1,mode==='mol-cartoon');
        object.add(ribbon);return;
    }
    if(mode==='curves'&&polymer&&points.length>1){
        const segments=(points.length-1)*8,radial=8;
        const path=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(p.x,p.y,p.z)),false,'centripetal');
        const geometry=new THREE.TubeGeometry(path,segments,.15*viewerSizes.physics.curve,radial,false),rgb=[];
        for(let i=0;i<geometry.attributes.position.count;i++){
            const color=colors[Math.min(points.length-1,Math.round(Math.floor(i/(radial+1))/segments*(points.length-1)))];rgb.push(color.r,color.g,color.b);
        }
        geometry.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
        object.add(new THREE.Mesh(geometry,new THREE.MeshPhongMaterial({vertexColors:true,shininess:35})));return;
    }
    const molecular=['ball-stick','surface','curves'].includes(mode),entries=[],nodes=[];
    points.forEach((atom,index)=>{
        nodes.push({blockIdx:0,idx2:index,res:{entityType:atom.entityType}});
        for(const source of molecular&&atom.sourceAtoms?.length?atom.sourceAtoms:[atom]){
            const color=molecular?physicsAtomColor(colorMode,source,atom,colors[index],1):colors[index];
            entries.push({source,nodeIndex:index,color});
        }
    });
    if(mode==='surface'){
        const radii={H:1.2,D:1.2,C:1.7,N:1.55,O:1.52,S:1.8,P:1.8,SE:1.9};
        const atoms=entries.map(({source,color})=>({x:source.x,y:source.y,z:source.z,r:(radii[source.element]||1.7)+viewerSizes.physics.surface,c:[color.r,color.g,color.b]}));
        buildSeparatedProbeSurfaceGeometry([atoms],()=>lifecycle.cancelled,geometry=>{
            if(lifecycle.cancelled){geometry?.dispose();return;}
            if(geometry)object.add(new THREE.Mesh(geometry,new THREE.MeshPhongMaterial({vertexColors:true,side:THREE.DoubleSide,shininess:12,specular:0x202428})));
            render();
        });return;
    }
    const balls=createMolecularInstances(entries.length,molecular?.34:.85,false,{shininess:molecular?6:50});
    const dummy=new THREE.Object3D();
    entries.forEach((entry,i)=>{
        dummy.position.set(entry.source.x,entry.source.y,entry.source.z);dummy.scale.setScalar(molecular?viewerSizes.physics.atom*elementAtomScale(entry.source.element):viewerSizes.physics.residue);
        dummy.updateMatrix();balls.setMatrixAt(i,dummy.matrix);balls.setColorAt(i,entry.color);
    });
    balls.instanceMatrix.needsUpdate=true;if(balls.instanceColor)balls.instanceColor.needsUpdate=true;balls.frustumCulled=false;object.add(balls);
    const bonds=molecular?sourceAtomBonds(entries,nodes):polymer?points.slice(1).flatMap((atom,i)=>dist3d(points[i],atom)<8?[[i,i+1]]:[]):[];
    if(!bonds.length)return;
    const sticks=createMolecularInstances(bonds.length,1,true);
    const up=new THREE.Vector3(0,1,0),a=new THREE.Vector3(),b=new THREE.Vector3(),direction=new THREE.Vector3();
    bonds.forEach(([ia,ib],index)=>{
        const first=entries[ia],second=entries[ib];a.set(first.source.x,first.source.y,first.source.z);b.set(second.source.x,second.source.y,second.source.z);
        direction.subVectors(b,a);const length=direction.length();dummy.position.copy(a).add(b).multiplyScalar(.5);dummy.quaternion.setFromUnitVectors(up,length?direction.divideScalar(length):up);
        const radius=molecular?.07*viewerSizes.physics.stick:.15*viewerSizes.physics.backbone;
        dummy.scale.set(radius,length,radius);dummy.updateMatrix();sticks.setMatrixAt(index,dummy.matrix);sticks.setColorAt(index,first.color.clone().lerp(second.color,.5));
    });
    sticks.instanceMatrix.needsUpdate=true;if(sticks.instanceColor)sticks.instanceColor.needsUpdate=true;sticks.frustumCulled=false;object.add(sticks);
}

function stagedViewerBackground(){
    if(typeof physicsScene!=='undefined'&&physicsScene)return physicsScene.background?.clone()??null;
    if(typeof physicsBackgroundHidden!=='undefined'&&physicsBackgroundHidden)return null;
    return new THREE.Color(document.body.classList.contains('light-mode')?0xffffff:0x020617);
}
function applyStagedPreviewFit(index,fit){
    const object=stagedPreview?.structureObjects?.[index];if(!object||!fit)return;
    const r=fit.R,t=fit.t;object.matrixAutoUpdate=false;
    object.matrix.set(r[0][0],r[0][1],r[0][2],t[0],r[1][0],r[1][1],r[1][2],t[1],r[2][0],r[2][1],r[2][2],t[2],0,0,0,1);
    object.matrixWorldNeedsUpdate=true;stagedPreview.render();
}
function renderStagedPreview(){
    const state=multiReferenceBuild,host=document.getElementById('stagedPreviewHost');disposeStagedPreview();if(!state||!host||stagedLiveView())return;
    host.classList.remove('hidden');
    const aligned=state.view==='aligned',draft=aligned?null:state.drafts[Number(state.view.split(':')[1])];
    if(aligned&&!state.assembly&&!state.alignmentPreview||!aligned&&!draft){host.textContent=aligned?'Aligning completed draft models…':'';return;}
    const previewing=aligned&&!state.assembly;
    const structures=aligned?(state.assembly||state.alignmentPreview).structures:[{file:{pdbId:draft.id},entries:Object.entries(draft.chains).map(([chain,atoms])=>({chain,alignedAtoms:atoms,alignedCenter:referenceCenter(atoms)}))}];
    const palette=draft?stagedSnapshotColors(draft):null;
    const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));host.append(renderer.domElement);
    const scene=new THREE.Scene();scene.background=stagedViewerBackground();
    addPhysicsViewerLights(scene);
    const pivot=new THREE.Group(),root=new THREE.Group();pivot.add(root);scene.add(pivot);
    const atoms=structures.flatMap(structure=>structure.entries.flatMap(entry=>entry.alignedAtoms));
    const box=new THREE.Box3().setFromPoints(atoms.map(atom=>new THREE.Vector3(atom.x,atom.y,atom.z))),center=box.getCenter(new THREE.Vector3()),radius=Math.max(15,box.getSize(new THREE.Vector3()).length());root.position.copy(center).multiplyScalar(-1);
    const camera=new THREE.PerspectiveCamera(45,1,.1,Math.max(10000,radius*20));camera.position.set(0,0,radius*1.2);camera.lookAt(0,0,0);
    const target=new THREE.Vector3();restoreStagedPreviewCamera(state,state.view,camera,pivot,target);
    const groups=new Map();if(aligned&&!previewing)state.assembly.groups.forEach((group,index)=>{for(const entry of group.entries.values())groups.set(entry,{group,index});});
    const toggles=document.getElementById('stagedStructureToggles');toggles.replaceChildren();toggles.classList.toggle('hidden',!aligned);
    const lifecycle={cancelled:false};
    const render=()=>{if(!lifecycle.cancelled){scene.background=stagedViewerBackground();syncPhysicsMaterials(scene);syncPhysicsTransparency(scene);renderer.render(scene,camera);}},makeToggle=(label,key,object)=>{
        object.visible=state.visible.get(key)!==false;const button=document.createElement('button');button.type='button';button.className='px-3 py-1 rounded border border-slate-600 text-xs';button.textContent=label;button.setAttribute('aria-pressed',String(object.visible));
        button.addEventListener('click',()=>{object.visible=!object.visible;state.visible.set(key,object.visible);button.setAttribute('aria-pressed',String(object.visible));render();});toggles.append(button);
    };
    const colorsForEntry=(entry,s)=>{
        const equivalence=groups.get(entry),mode=state.alignedMode;
        const mapping=aligned&&!previewing?state.assembly.residueMaps.get(`${equivalence.group.key}\u0000${s}`):null;
        const canonicalByIndex=new Map(mapping?[...mapping.map].map(([canonical,index])=>[index,canonical]):[]);
        return entry.alignedAtoms.map((atom,index)=>{
            if(!aligned)return palette[atom.draftNodeIndex]||new THREE.Color('#94a3b8');
            if(mode==='reference')return new THREE.Color(referenceColor(s));
            if(mode==='chain')return new THREE.Color(getChainColor(`${s}:${entry.chain}`,structures.flatMap((structure,i)=>structure.entries.map(e=>`${i}:${e.chain}`))));
            if(mode==='protein')return new THREE.Color(proteinTypeColor(entry.type));
            if(previewing)return new THREE.Color('#64748b');
            if(mode==='equivalent')return new THREE.Color(proteinTypeColor(equivalence.index));
            const canonical=canonicalByIndex.get(index);
            const others=[...equivalence.group.entries].filter(([i])=>i!==s).map(([i,e])=>{
                const m=state.assembly.residueMaps.get(`${equivalence.group.key}\u0000${i}`),other=m?.map.get(canonical);return other===undefined?null:e.alignedAtoms[other];
            }).filter(Boolean);
            return new THREE.Color(mode==='aligned'?(others.length?'#ef4444':'#64748b'):others.length?alignmentDistanceColor(others.reduce((sum,other)=>sum+dist3d(atom,other),0)/others.length):'#64748b');
        });
    };
    const structureObjects=[];
    structures.forEach((structure,s)=>{
        const structureAtoms=aligned?structure.entries.flatMap(entry=>entry.alignedAtoms):[];
        const burial=aligned?burialFactorsForNodes(structure.entries.flatMap((entry,blockIdx)=>entry.alignedAtoms.map(atom=>({x:atom.x,y:atom.y,z:atom.z,blockIdx})))):[];
        const shading=new Map(structureAtoms.map((atom,index)=>[atom,burial[index]??1]));
        const object=new THREE.Group();structureObjects.push(object);root.add(object);if(aligned)makeToggle(structure.file.pdbId,`draft:${s}`,object);
        for(const entry of structure.entries){
            const points=entry.alignedAtoms,colors=colorsForEntry(entry,s);
            if(aligned)colors.forEach((color,index)=>color.multiplyScalar(1-(1-shading.get(points[index]))*physicsMaterialSettings.occlusion));
            addStagedDraftGeometry(object,points,colors,lifecycle,render,aligned?state.alignedMode:physicsColorMode);
        }
    });
    if(aligned&&!previewing){
        const lines=new THREE.Group();root.add(lines);
        for(const group of state.assembly.groups){const entries=[...group.entries.values()];for(let i=1;i<entries.length;i++){
            const geometry=new THREE.BufferGeometry().setFromPoints([entries[0].alignedCenter,entries[i].alignedCenter].map(p=>new THREE.Vector3(p.x,p.y,p.z)));
            lines.add(new THREE.Line(geometry,new THREE.LineBasicMaterial({color:'#cbd5e1',transparent:true,opacity:.6})));
        }}makeToggle('Lines between centres of equivalent entities','links',lines);
    }
    const resize=()=>{const width=Math.max(1,host.clientWidth),height=Math.max(1,host.clientHeight);renderer.setSize(width,height,false);renderer.domElement.style.width='100%';renderer.domElement.style.height='100%';camera.aspect=width/height;camera.updateProjectionMatrix();render();};
    const observer=new ResizeObserver(resize);observer.observe(host);resize();
    let drag=null;const canvas=renderer.domElement;canvas.addEventListener('contextmenu',event=>event.preventDefault());
    canvas.addEventListener('pointerdown',event=>{drag={x:event.clientX,y:event.clientY,button:event.button};canvas.setPointerCapture(event.pointerId);});
    canvas.addEventListener('pointermove',event=>{if(!drag)return;const dx=event.clientX-drag.x,dy=event.clientY-drag.y;drag.x=event.clientX;drag.y=event.clientY;
        camera.updateMatrixWorld();
        const right=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0);
        if(drag.button===2||event.shiftKey){
            const up=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1),projection=camera.projectionMatrix.elements,depth=camera.position.distanceTo(target);
            const shift=right.multiplyScalar(-dx*2*depth/(projection[0]*Math.max(1,canvas.clientWidth))).addScaledVector(up,dy*2*depth/(projection[5]*Math.max(1,canvas.clientHeight)));
            camera.position.add(shift);target.add(shift);
        }else{
            const offset=camera.position.clone().sub(target),pitch=-dy*.008;
            offset.applyAxisAngle(right,pitch);camera.up.applyAxisAngle(right,pitch);
            offset.applyAxisAngle(camera.up,-dx*.008);camera.position.copy(target).add(offset);camera.lookAt(target);
        }render();});
    canvas.addEventListener('pointerup',()=>{drag=null;});canvas.addEventListener('pointercancel',()=>{drag=null;});
    canvas.addEventListener('wheel',event=>{event.preventDefault();const offset=camera.position.clone().sub(target);offset.setLength(Math.max(radius*.1,Math.min(radius*6,offset.length()*Math.exp(event.deltaY*.001))));camera.position.copy(target).add(offset);render();},{passive:false});
    stagedPreview={scene,renderer,observer,lifecycle,render,resize,camera,pivot,target,state,view:state.view,structureObjects};
    if(previewing)state.alignmentPreview.fits.forEach((fit,index)=>applyStagedPreviewFit(index,fit));
    if(aligned){
        const key=document.getElementById('physicsColourKey');key.replaceChildren();
        if(state.alignedMode==='reference'){
            key.append(document.createTextNode('Colour by model: '));
            structures.forEach((structure,index)=>{
                const label=document.createElement('span');label.style.color=referenceColor(index);
                label.textContent=`${index?' · ':''}${structure.file.pdbId}`;key.append(label);
            });
        }else key.append(document.createTextNode(document.getElementById('physicsColorSelect').selectedOptions[0]?.textContent??state.alignedMode));
        key.append(document.createTextNode(previewing?' · Draft model placements update during TM-alignment.':' · Draft models are TM-aligned in a shared coordinate frame. Use the toggles above to show or hide models and centre links.'));
    }
}

function estimateStagedRemainingMs(activeMs,completed,total){
    return completed>0?Math.max(0,total-completed)*activeMs/completed:null;
}
// A draft owns its counters even while another draft is being built or viewed.
function buildPassStatsRows(build,groups){
    const current=(key)=>groups?.statsModelKey===key?groups:null;
    if(!build)return groups?.statsModelKey==='single'?[{label:'Model',stats:groups}]:[];
    return (build.files||[]).map((file,index)=>({label:`Draft ${index+1} · ${file.pdbId}`,
        stats:current(`draft:${index}`)??build.drafts?.[index]?.viewState?.groupSimulation}));
}
function renderBuildPassStats(build,groups){
    const host=document.getElementById('buildPassStatsRows');if(!host)return;
    const rows=buildPassStatsRows(build,groups);
    if(build?.kind==='combined'&&groups?.statsModelKey===build.current)rows.push({label:'Combined model',stats:groups});
    host.replaceChildren();
    if(!rows.length){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=7;cell.textContent='Simulation statistics appear when a build starts.';row.append(cell);host.append(row);return;}
    for(const item of rows){const row=document.createElement('tr'),name=document.createElement('th');name.scope='row';name.textContent=item.label;row.append(name);
        for(let pass=0;pass<2;pass++){
            const metrics=item.stats?.passMetrics?.[pass];
            const started=metrics&&(metrics.steps>0||metrics.runningMs>0||item.stats.complete||item.stats.pass>pass+1);
            for(const value of [started?metrics.steps.toLocaleString():'—',started?`${(metrics.runningMs/1000).toFixed(2)} s`:'—']){
                const cell=document.createElement('td');cell.textContent=value;row.append(cell);
            }
        }
        for(const value of [item.stats?.finalGeometry?.backboneDeviations,item.stats?.finalGeometry?.clashes]){
            const cell=document.createElement('td');cell.textContent=Number.isFinite(value)?value.toLocaleString():'—';row.append(cell);
        }
        host.append(row);
    }
}
function renderBuildStepStats(build,groups){
    const host=document.getElementById('buildStepStatsRows');if(!host||!host.closest('details')?.open)return;
    const rows=buildPassStatsRows(build,groups);
    if(build?.kind==='combined'&&groups?.statsModelKey===build.current)rows.push({label:'Combined model',stats:groups});
    const fragment=document.createDocumentFragment();let count=0;
    for(const item of rows)for(const step of item.stats?.stepStats||[]){
        const row=document.createElement('tr');
        for(const value of [count+1,item.label,step.cores?.join(', ')||'—',step.pass,Number.isFinite(step.timeMs)?step.timeMs.toFixed(2):'—',step.repeats,step.neighbourRebuilt?'Yes':'No',Number.isFinite(step.mobility)?step.mobility.toFixed(6):'—',Number.isFinite(step.energy)?step.energy.toFixed(4):'—']){const cell=document.createElement('td');cell.textContent=String(value);row.append(cell);}
        fragment.append(row);count++;
    }
    if(!count){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=9;cell.textContent='Simulation steps appear when a build starts.';row.append(cell);fragment.append(row);}
    host.replaceChildren(fragment);
}
let buildPassStatsLastDraw=-Infinity;
function updateStagedBuildETC(now,force=false){
    const groups=typeof groupSimulation==='undefined'?null:groupSimulation;
    const details=document.getElementById('buildStepStatsRows')?.closest('details');
    if(details&&!details.dataset.stepStatsListener){details.dataset.stepStatsListener='1';details.addEventListener('toggle',()=>{if(details.open)renderBuildStepStats(multiReferenceBuild,typeof groupSimulation==='undefined'?null:groupSimulation);});
        const button=document.getElementById('copyBuildStepStats'),status=document.getElementById('copyBuildStepStatsStatus');
        button?.addEventListener('click',async()=>{
            renderBuildStepStats(multiReferenceBuild,typeof groupSimulation==='undefined'?null:groupSimulation);
            const table=document.querySelector('table[aria-label="Individual simulation steps"]');
            const lines=[...table.querySelectorAll('tr')].filter(row=>row.cells.length===9).map(row=>[...row.cells].map(cell=>cell.textContent.replace(/[\t\r\n]+/g,' ')).join('\t'));
            if(lines.length<2){status.textContent='No simulation steps to copy.';return;}
            try{await navigator.clipboard.writeText(lines.join('\n'));status.textContent='Table copied.';}
            catch{status.textContent='Could not copy the table. Check clipboard permissions.';}
        });
    }
    if(force||now-buildPassStatsLastDraw>=250){renderBuildPassStats(multiReferenceBuild,groups);renderBuildStepStats(multiReferenceBuild,groups);buildPassStatsLastDraw=now;}
    const singleDisplay=document.getElementById('singleBuildETC');
    if(singleDisplay)singleDisplay.classList.toggle('hidden',!multiReferenceBuild&&(!groups||groups.index<0));
    if(!multiReferenceBuild&&!groups)return;
    const state=multiReferenceBuild??(groups.singleETCState??={kind:'combined',current:'single',busy:false});
    if(!multiReferenceBuild)state.done=groups.complete;
    state.etc??={activeMs:0,lastAt:now,lastRunning:false,lastDraw:0,counts:new Map(),totals:new Map()};
    const estimate=state.etc;
    const current=groups&&!state.busy&&groups.nodes===physicsNodes&&['draft','combined'].includes(state.kind);
    const running=Boolean(current&&physicsRunning&&simulationPhase===2&&!modelLoading&&!animationPlaying&&!physicsSimulationWorkerState?.buildPending&&!groups.complete);
    if(running)estimate.started=true;
    if(estimate.lastRunning&&running)estimate.activeMs+=Math.max(0,now-estimate.lastAt);
    estimate.lastAt=now;estimate.lastRunning=running;
    if(current){
        estimate.counts.set(state.current,groups.complete?groups.results.length:groups.passResults.length+groups.results.length);
        estimate.totals.set(state.current,groups.originalOrder.length*2);
    }
    if(!force&&now-estimate.lastDraw<250)return;estimate.lastDraw=now;
    const display=singleDisplay;if(!display)return;
    if(state.failed){display.textContent='ETC: stopped';return;}
    if(state.done){display.textContent='Build complete';return;}
    const countChains=chains=>Object.values(chains).filter(atoms=>atoms.some(atom=>atom.entityType==='protein'||atom.entityType==='nucleotide')).length;
    const draftCounts=(state.files??[]).map((file,index)=>estimate.totals.get(`draft:${index}`)??countChains(file.parsed.chains)*2);
    const combined=(!multiReferenceBuild?groups.originalOrder.length*2:null)??estimate.totals.get('combined')??(state.merged?countChains(state.merged.chains)*2:state.assembly?state.assembly.groups.length*2:Math.max(0,...draftCounts));
    const total=draftCounts.reduce((sum,count)=>sum+count,0)+combined;
    const completed=[...estimate.counts.values()].reduce((sum,count)=>sum+count,0);
    const remaining=estimateStagedRemainingMs(estimate.activeMs,completed,total);
    if(remaining===null||estimate.activeMs<=0){display.textContent=estimate.started?'ETC: measuring…':'';return;}
    const seconds=Math.ceil(remaining/1000),duration=seconds>=60?`${Math.floor(seconds/60)}m ${seconds%60}s`:`${seconds}s`;
    const time=new Date(Date.now()+remaining).toLocaleTimeString('en-NZ',{hour:'numeric',minute:'2-digit',hour12:true}).replace(/\s+/g,' ').toLowerCase();
    display.textContent=`ETC: ${duration} remaining (${time})${running?'':' · paused'}`;
}

function applyGroupFramePresence(a,b,t){
    if(!a.groupPresence&&!b.groupPresence){conformationNodePresence=null;activeConformationGroup=null;return;}
    conformationNodePresence=physicsNodes.map((_,i)=>{const from=a.groupPresence?.[i]??1,to=b.groupPresence?.[i]??1;return from+(to-from)*t;});
    const previousGroup=activeConformationGroup;
    activeConformationGroup=t<.5?a.conformationGroup:b.conformationGroup;
    updateConformationGroupPill();
    if(previousGroup!==activeConformationGroup&&physicsColorMode==='aligned')updatePhysicsNodeColors();
}
function updateConformationGroupPill(){
    const host=document.getElementById('conformationGroupPill');if(!host)return;
    for(const button of host.querySelectorAll('button'))button.setAttribute('aria-pressed',String(Number(button.dataset.group)===activeConformationGroup));
    const button=host.querySelector(`button[data-group="${activeConformationGroup}"]`),thumb=host.querySelector('.conformation-group-thumb');
    if(button&&thumb){thumb.style.left=button.offsetLeft+'px';thumb.style.top=button.offsetTop+'px';thumb.style.width=button.offsetWidth+'px';thumb.style.height=button.offsetHeight+'px';}
}
const conformationPillResizeObserver=new ResizeObserver(()=>updateConformationGroupPill());
function renderConformationGroupPill(){
    const state=multiReferenceBuild,section=document.getElementById('conformationGroupSection'),host=document.getElementById('conformationGroupPill');
    if(!section||!host)return;
    section.classList.toggle('hidden',!state?.done);host.replaceChildren();if(!state?.done)return;
    if(state.conformationGroups.length===1)activeConformationGroup=0;
    const thumb=document.createElement('span');thumb.className='conformation-group-thumb';thumb.setAttribute('aria-hidden','true');host.append(thumb);
    state.conformationGroups.forEach((group,index)=>{
        const button=document.createElement('button');button.type='button';button.textContent=group.name;button.dataset.group=String(index);button.setAttribute('aria-pressed',String(index===activeConformationGroup));
        button.addEventListener('click',()=>selectConformationGroup(index));host.append(button);
    });
    conformationPillResizeObserver.observe(host);
    requestAnimationFrame(updateConformationGroupPill);
}
let conformationSelectionMorph=null;
function cancelConformationSelectionMorph(){
    if(!conformationSelectionMorph)return;
    cancelAnimationFrame(conformationSelectionMorph.request);
    physicsRunning=conformationSelectionMorph.resumePhysics;
    conformationSelectionMorph=null;
}
function selectConformationGroup(index){
    const state=multiReferenceBuild,frameIndex=state?.groupAnimation?.frames.findIndex(frame=>frame.conformationGroup===index)??-1;if(frameIndex<0)return;
    const wasMorphing=Boolean(conformationSelectionMorph);
    cancelConformationSelectionMorph();
    if(animationPlaying||animationPreparing)stopAnimation(true);
    if(!wasMorphing)saveSelectedAnimationFrame();
    clearTimeout(animationCaptureTimer);
    const from={coords:physicsNodes.map(node=>[node.x,node.y,node.z]),groupPresence:conformationNodePresence?.slice(),atomOffsets:animationAtomOffsets};
    if(animationActiveId!==state.groupAnimation.id)activateAnimation(state.groupAnimation);
    state.view=`group:${index}`;state.current='combined';
    updateStagedColourControls(state,state.view);
    setPhysicsColorMode(state.liveColorMode??'chain');
    document.getElementById('physics3dCanvas').classList.remove('hidden');
    document.getElementById('stagedPreviewHost').classList.add('hidden');
    document.getElementById('stagedStructureToggles').classList.add('hidden');
    disposeStagedPreview();renderStagedBuildControls();
    const target=state.groupAnimation.frames[frameIndex];
    if(target.coords.length!==physicsNodes.length)return;
    const morph=conformationSelectionMorph={resumePhysics:physicsRunning,request:0,start:null};
    physicsRunning=false;
    activeConformationGroup=index;updateConformationGroupPill();
    if(['aligned','model-confidence','local-confidence','placement-2','placement-5'].includes(physicsColorMode)){updatePhysicsNodeColors();void updateGapScores();}
    const duration=Math.min(600,Math.max(1,animationSegmentFrames(target))*1000/30);
    const step=now=>{
        if(conformationSelectionMorph!==morph)return;
        if(multiReferenceBuild!==state||animationActiveId!==state.groupAnimation.id||animationPlaying||animationPreparing){cancelConformationSelectionMorph();return;}
        morph.start??=now;
        const t=Math.min(1,(now-morph.start)/duration);
        animationAtomOffsets=interpolateAnimationAtomOffsets(from,target,t);
        conformationNodePresence=physicsNodes.map((_,i)=>{const a=from.groupPresence?.[i]??1,b=target.groupPresence?.[i]??1;return a+(b-a)*t;});
        for(let i=0;i<physicsNodes.length;i++){
            const a=from.coords[i],b=target.coords[i],node=physicsNodes[i];
            node.x=a[0]+(b[0]-a[0])*t;node.y=a[1]+(b[1]-a[1])*t;node.z=a[2]+(b[2]-a[2])*t;
        }
        requestVisualPhysicsMeshUpdate();
        if(t<1)morph.request=requestAnimationFrame(step);
        else {cancelConformationSelectionMorph();showAnimationFrame(frameIndex);saveAnimation();}
    };
    morph.request=requestAnimationFrame(step);
}
// Rebuild only the animation poses on the existing union topology. Shared drafts
// can contribute to several groups without duplicating the underlying model.
window.setAnimationDraftGroups=async(generation,groups)=>{
    const state=multiReferenceBuild;
    if(!state?.done||state.generation!==generation||animationPlaying||animationPreparing)return false;
    const ids=state.files.map(file=>file.pdbId.toUpperCase());
    if(!Array.isArray(groups)||!groups.length||groups.some(group=>!group.name||!Array.isArray(group.pdbIds)||!group.pdbIds.length||group.pdbIds.some(id=>!ids.includes(id)))||ids.some(id=>!groups.some(group=>group.pdbIds.includes(id))))return false;
    const next=groups.map(group=>({name:group.name,pdbIds:group.pdbIds.slice()}));
    for(const group of next){
        const indices=new Set(state.files.flatMap((file,index)=>group.pdbIds.includes(file.pdbId.toUpperCase())?[index]:[]));
        group.merged=mergeDraftModels(state.assembly,state.drafts,state.weights,indices,false,!state.prepareOnly);
    }
    const poses=groupedConformationPoses(state.merged,next);
    MemoryData.packAtoms(poses);
    if(state!==multiReferenceBuild||generation!==modelBuildGeneration)return false;
    if(state.groupAnimation){
        const previous=state.groupAnimation,index=animationLibrary.indexOf(previous);
        if(index>=0)animationLibrary.splice(index,1);
        if(animationActiveId===previous.id){animationActiveId=null;animationFrames=[];animationSelected=0;}
        state.groupAnimation=null;
    }
    state.conformationGroups=next;state.groupPoses=poses;activeConformationGroup=0;
    if(state.precomputedAlignments)renderSequenceCoverage(state.files,state.precomputedAlignments.map(item=>item.coverage));
    renderStagedBuildControls();renderConformationGroupPill();
    if(next.length>1)await createGroupedConformationAnimation();
    return state===multiReferenceBuild&&generation===modelBuildGeneration&&(next.length<2||Boolean(state.groupAnimation));
};
async function createGroupedConformationAnimation(){
    const state=multiReferenceBuild;
    if(!state?.done)return;
    if(state.conformationGroups.length<2){renderConformationGroupPill();return;}
    if(state.groupAnimation)return;
    if(animationPlaying||animationPreparing)stopAnimation(true);
    await animationOnModelReady();
    if(state!==multiReferenceBuild||!state.done)return;
    const base=captureAnimationFrame(null,{deferAtoms:true});
    base.settings.flags.sideChainJiggleEnabled=false;
    base.settings.buttonStates.sideChainJiggleBtn='false';
    const frames=state.groupPoses.map((pose,index)=>{
        const frame=sharedAnimationFrame(base);frame.name=pose.name;frame.framesToNext=100;
        frame.conformationGroup=index;frame.groupPresence=pose.presence.slice();
        frame.coords=MemoryData.vectors(pose.atoms.map(atom=>[atom.x-physicsCenterOffset.cx,atom.y-physicsCenterOffset.cy,atom.z-physicsCenterOffset.cz]));frame.displayCoords=frame.coords;
        frame.atomOffsets=animationResidueOffsets(pose.atoms);
        return frame;
    });
    const entry={id:animationId(),title:'Reference conformation groups',frames,loop:true,syncKeys:[],interpolation:{},groupConformations:true};
    state.groupAnimation=entry;animationLibrary.push(entry);activateAnimation(entry);
    animationSyncKeys=new Set(animationSyncDefinitions().filter(row=>row.key!=='conformation').map(row=>row.key));
    entry.syncKeys=[...animationSyncKeys];syncAnimationVariables(frames[0]);
    renderConformationGroupPill();renderAnimationSyncTable();
    document.getElementById('animationEditor').classList.remove('hidden');
    saveAnimation();
}
