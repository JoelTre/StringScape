// Chain-merging reports, sequence diagrams and reference endpoint overview.
(function(root){
    'use strict';
    const palette=['#38bdf8','#fb923c','#a78bfa','#34d399','#f472b6','#facc15','#22d3ee','#f87171'];
    let datasets=new Map(),annotations=new Map(),selectedChains=new Set(),onSelect=null;
    const element=(tag,className,text)=>{const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=text;return e;};
    function describeAnchors(anchors,referenceChains){
        return (anchors||[]).map(anchor=>{const atom=referenceChains[anchor.chainId]?.[anchor.referenceIndex];return {...anchor,residueNumber:atom?.resSeq??null,insertionCode:atom?.sourceAtoms?.[0]?.insertionCode??atom?.insertionCode??null,point:atom&&[atom.x,atom.y,atom.z].every(Number.isFinite)?{x:atom.x,y:atom.y,z:atom.z}:null};});
    }
    function createData(results,{modelChains={},referenceChains={},reference='',accessionForId=id=>id}={}){
        const proteins=new Map();
        const ensure=(modelId,atoms)=>{
            if(proteins.has(modelId))return proteins.get(modelId);
            const accession=accessionForId(atoms[0]?.sourcePdbId||atoms[0]?.afSourcePdbId||modelId)||null;
            const protein={key:modelId,modelId,accession,length:atoms.length,sequence:atoms.map(atom=>atom.singleChar||'X').join(''),groups:[]};proteins.set(modelId,protein);return protein;
        };
        for(const [id,atoms] of Object.entries(modelChains))if(atoms.length&&(atoms[0].entityType||'protein')==='protein')ensure(id,atoms);
        for(const result of results){
            if(result.referenceOnly||!result.c2||(result.entityType||'protein')!=='protein')continue;
            const protein=ensure(result.c2,result.atoms2||modelChains[result.c2]||[]);
            let fragments=result.mergeFragments;
            if(!fragments){
                let offset=0;
                fragments=(result.sourceChains||[result.c1]).map(chainId=>{
                    const length=referenceChains[chainId]?.length??result.atoms1?.length??0;
                    const pairs=result.alignedPairs.filter(p=>p.idx1!==null&&p.idx2!==null&&p.idx1>=offset&&p.idx1<offset+length);
                    offset+=length;
                    const positions=[...new Set(pairs.map(p=>p.idx2+1))].sort((a,b)=>a-b),segments=[];
                    for(const position of positions){const last=segments.at(-1);if(last&&position===last.end+1)last.end=position;else segments.push({start:position,end:position});}
                    return {chainId,referenceLength:length,alignedResidues:pairs.length,targetStart:positions[0]??null,targetEnd:positions.at(-1)??null,segments};
                });
            }
            // The main viewer traverses the AlphaFold axis, using the last pair for
            // each target index. Record each transition between reference fragments.
            const ranges=[];let offset=0;
            for(const fragment of fragments){const atoms=referenceChains[fragment.chainId]||[];ranges.push({chainId:fragment.chainId,start:offset,end:offset+atoms.length,atoms});offset+=atoms.length;}
            const byTarget=new Map((result.alignedPairs||[]).filter(pair=>pair.idx2!==null).map(pair=>[pair.idx2,pair]));
            const backboneJoins=[];let previous=null;
            for(const [,pair] of [...byTarget].sort((a,b)=>a[0]-b[0])){
                if(pair.idx1===null)continue;
                const range=ranges.find(item=>pair.idx1>=item.start&&pair.idx1<item.end),atom=range?.atoms[pair.idx1-range.start];
                if(!range||!atom||![atom.x,atom.y,atom.z].every(Number.isFinite))continue;
                const current={chainId:range.chainId,referenceIndex:pair.idx1-range.start,targetPosition:pair.idx2+1,residueNumber:atom.resSeq??null,insertionCode:atom.sourceAtoms?.[0]?.insertionCode??atom.insertionCode??null,point:{x:atom.x,y:atom.y,z:atom.z}};
                if(previous&&previous.chainId!==current.chainId)backboneJoins.push({from:previous.chainId,to:current.chainId,startPoint:previous.point,endPoint:current.point,anchors:[previous,current],distance:Math.hypot(previous.point.x-current.point.x,previous.point.y-current.point.y,previous.point.z-current.point.z)});
                previous=current;
            }
            protein.groups.push({chainId:result.c1,modelId:result.c2,reference,merged:fragments.length>1,backboneJoins,
                approximate:!!result.mergeAssignmentApproximate,groupCost:result.mergeGroupCost??null,groupTransitions:(result.mergeGroupTransitions||[]).map(transition=>({...transition,scoredAnchors:describeAnchors(transition.scoredAnchors,referenceChains)})),solver:result.mergeSolver||{method:'unknown',optimality:'unknown'},fragments:fragments.map(f=>{
                    const atoms=referenceChains[f.chainId]||[];
                    const valid=atoms.filter(atom=>[atom.x,atom.y,atom.z].every(Number.isFinite));
                    const point=atom=>atom?{x:atom.x,y:atom.y,z:atom.z}:null;
                    return {...f,startPoint:point(valid[0]),endPoint:point(valid.at(-1))};
                }),
                possibleJoins:(result.mergeCandidates||[]).map(join=>({...join,scoredAnchors:describeAnchors(join.scoredAnchors,referenceChains)})),
                selectedJoins:(result.mergeConnections||[]).map((join,i)=>({...join,to:typeof join.to==='number'?(fragments[i+1]?.chainId??join.to):join.to,scoredAnchors:describeAnchors(join.scoredAnchors,referenceChains)}))});
        }
        return {reference,proteins:[...proteins.values()]};
    }
    function snapshot(){return [...datasets.values()];}
    function report(){
        const proteins=new Map();
        for(const dataset of datasets.values())for(const protein of dataset.proteins){
            // Distinct model sequences/lengths retain their own coordinate axes.
            const key=JSON.stringify([protein.accession||protein.key,protein.sequence]);
            if(!proteins.has(key))proteins.set(key,{...protein,modelIds:[],groups:[]});
            const merged=proteins.get(key);
            if(!merged.modelIds.includes(protein.modelId))merged.modelIds.push(protein.modelId);
            merged.groups.push(...protein.groups);
        }
        return {format:'StringScape chain-merging',version:3,coordinates:'targetPosition is 1-based AlphaFold sequence position; referenceIndex is 0-based within the reference chain; points and distances are in angstroms',
            policy:{maximumFragments:5,maximumOverlapResidues:3,objective:'Maximise joins, then minimise summed actual merged-sequence transition distances',distanceUnits:'angstrom',searchDomain:'Paths in the eligible candidate graph; every actual transition must fit the AlphaFold contour',diagnostics:'groupTransitions and groupCost are the optimised merged-sequence transitions; selectedJoins and possibleJoins retain pairwise candidate scores'},
            proteins:[...proteins.values()].map(protein=>({...protein,name:annotations.get(protein.accession)?.name||'Protein',hasMerges:protein.groups.some(g=>g.merged)}))
                .sort((a,b)=>Number(b.hasMerges)-Number(a.hasMerges)||a.name.localeCompare(b.name)||String(a.accession||a.modelId).localeCompare(String(b.accession||b.modelId)))};
    }
    const svgElement=(tag,attributes={},text)=>{
        const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
        for(const [key,value] of Object.entries(attributes))e.setAttribute(key,String(value));
        if(text!==undefined)e.textContent=text;return e;
    };
    function groupRows(protein){
        let colour=0;
        return protein.groups.filter(g=>g.fragments.some(f=>f.targetStart!==null)).map(group=>({group,stroke:group.merged?(palette[colour]||`hsl(${(colour*137.508)%360} 78% 65%)`):'#94a3b8',colourIndex:group.merged?colour++:null}));
    }
    function diagram(protein){
        const rows=groupRows(protein);
        const axisY=28,rowSpacing=22;
        const width=900,height=axisY+rows.length*rowSpacing+18,left=90,right=864,span=right-left;
        const svg=svgElement('svg',{viewBox:`0 0 ${width} ${height}`,role:'img','aria-label':`${protein.name}, ${protein.accession||protein.modelId}: reference fragments aligned to ${protein.length} AlphaFold residues`,class:'chain-merging-svg'});
        svg.append(svgElement('title',{},`${protein.name} · ${protein.accession||protein.modelId}`));
        svg.append(svgElement('line',{x1:left,x2:right,y1:axisY,y2:axisY,class:'chain-merging-axis','stroke-width':3}));
        svg.append(svgElement('text',{x:left-12,y:axisY+4,'text-anchor':'end',class:'chain-merging-axis-label'},'AlphaFold'));
        const ticks=[...new Set([1,...[.25,.5,.75].map(f=>Math.round(1+(protein.length-1)*f)),protein.length])];
        for(const tick of ticks){const x=left+(tick-1)/Math.max(1,protein.length-1)*span;
            svg.append(svgElement('line',{x1:x,x2:x,y1:axisY-5,y2:axisY+5,class:'chain-merging-axis'}));
            svg.append(svgElement('text',{x,y:axisY-12,'text-anchor':'middle',class:'chain-merging-tick'},String(tick)));
        }
        rows.forEach(({group,stroke},index)=>{
            const y=axisY+(index+1)*rowSpacing;
            const lane=svgElement('g',{'data-chain-group':group.chainId,'data-merged':group.merged,class:'chain-merging-lane',role:'button',tabindex:0,'aria-label':`Select chain ${group.chainId} in the 3D viewer`,'aria-pressed':selectedChains.has(group.chainId)});
            if(selectedChains.has(group.chainId))lane.classList?.add('selected');
            const select=event=>{if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;if(event.type==='keydown')event.preventDefault();onSelect?.(group.chainId,!!event.shiftKey);};
            lane.addEventListener('click',select);lane.addEventListener('keydown',select);
            const fragments=group.fragments.filter(f=>f.targetStart!==null).sort((a,b)=>a.targetStart-b.targetStart);
            if(group.merged&&fragments.length>1)lane.append(svgElement('line',{
                x1:left+(fragments[0].targetStart-1)/Math.max(1,protein.length)*span,
                x2:left+fragments.at(-1).targetEnd/Math.max(1,protein.length)*span,
                y1:y,y2:y,stroke,'stroke-width':2,'stroke-dasharray':'4 5',opacity:.5}));
            for(const fragment of fragments){
                const x1=left+(fragment.targetStart-1)/Math.max(1,protein.length)*span,x2=left+fragment.targetEnd/Math.max(1,protein.length)*span;
                const line=svgElement('line',{x1,x2,y1:y,y2:y,stroke,'stroke-width':5,opacity:.5,'data-fragment-gap':fragment.chainId});
                line.append(svgElement('title',{},`${group.reference?group.reference+' · ':''}Chain ${fragment.chainId}: residues ${fragment.targetStart}–${fragment.targetEnd}; ${group.merged?'merged as '+group.chainId:'not merged'}`));
                lane.append(line);
                for(const segment of fragment.segments||[{start:fragment.targetStart,end:fragment.targetEnd}])lane.append(svgElement('line',{x1:left+(segment.start-1)/Math.max(1,protein.length)*span,x2:left+segment.end/Math.max(1,protein.length)*span,y1:y,y2:y,stroke,'stroke-width':5,'data-fragment':fragment.chainId}));
                const label=svgElement('text',{x:(x1+x2)/2,y,'text-anchor':'middle','dominant-baseline':'central',fill:stroke,class:'chain-merging-fragment-label'},String(fragment.chainId).split(':').at(-1).trim());
                label.append(svgElement('title',{},`${group.reference} · Chain ${fragment.chainId}`));lane.append(label);
            }
            svg.append(lane);
        });
        return svg;
    }
    let viewYaw=.6,viewPitch=.35,viewZoom=1,viewPanX=0,viewPanY=0,drag=null;
    const hiddenProteins=new Set();
    const proteinKey=protein=>JSON.stringify([protein.accession||protein.key,protein.sequence]);
    function render3DVisibility(proteins){
        const host=document.getElementById('chainMerging3DVisibility');if(!host)return;
        host.replaceChildren();
        for(const protein of proteins){
            const key=proteinKey(protein),visible=!hiddenProteins.has(key),name=protein.name&&protein.name!=='Protein'?protein.name:(protein.accession||protein.modelId);
            const button=element('button');button.type='button';button.style.cursor='pointer';button.setAttribute('aria-pressed',String(visible));
            button.className=visible?'flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono font-medium transition border shadow-sm bg-slate-900 border-slate-700 text-white hover:bg-slate-800':'flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono font-medium transition border border-dashed border-slate-800 text-slate-500 bg-slate-950/60 hover:text-slate-400';
            button.title=`${visible?'Hide':'Show'} ${name}${protein.accession?' · UniProt '+protein.accession:''}`;
            const swatch=element('span','w-2.5 h-2.5 rounded-full inline-block');swatch.style.backgroundColor='#94a3b8';swatch.style.opacity=visible?'1':'.3';
            const icon=element('i',`fa-solid ${visible?'fa-eye text-emerald-400':'fa-eye-slash text-slate-600'} text-[10px]`);icon.setAttribute('aria-hidden','true');
            button.append(swatch,document.createTextNode(name),icon);
            button.addEventListener('click',()=>{if(visible)hiddenProteins.add(key);else hiddenProteins.delete(key);render3DVisibility(proteins);render3D();host.querySelectorAll('button')[proteins.indexOf(protein)]?.focus();});
            host.append(button);
        }
        for(const [label,visible] of [['Show All',true],['Hide All',false]]){
            const button=element('button','bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-200 px-2.5 py-1 rounded text-[11px] border border-slate-700',label);button.type='button';button.style.cursor='pointer';button.disabled=!proteins.length;
            button.addEventListener('click',()=>{for(const protein of proteins){const key=proteinKey(protein);if(visible)hiddenProteins.delete(key);else hiddenProteins.add(key);}render3DVisibility(proteins);render3D();host.querySelectorAll('button')[proteins.length+(visible?0:1)]?.focus();});host.append(button);
        }
    }
    function render3D(){
        const panel=document.getElementById('chainMerging3DPanel'),canvas=document.getElementById('chainMerging3DCanvas'),status=document.getElementById('chainMerging3DStatus');
        if(!panel?.open||!canvas||!status)return;
        const lines=[];
        for(const protein of report().proteins)for(const {group,stroke} of groupRows(protein)){
            for(const fragment of group.fragments)if(fragment.startPoint&&fragment.endPoint)lines.push({a:fragment.startPoint,b:fragment.endPoint,stroke,dashed:false,key:proteinKey(protein),chainId:group.chainId});
            for(const join of group.backboneJoins||[]){if(join.startPoint&&join.endPoint)lines.push({a:join.startPoint,b:join.endPoint,stroke,dashed:true,key:proteinKey(protein),chainId:group.chainId});}
        }
        const width=canvas.clientWidth,height=canvas.clientHeight;if(!width||!height)return;
        const scaleFactor=window.devicePixelRatio||1;canvas.width=Math.round(width*scaleFactor);canvas.height=Math.round(height*scaleFactor);
        const ctx=canvas.getContext('2d');if(!ctx)return;ctx.setTransform(scaleFactor,0,0,scaleFactor,0,0);ctx.clearRect(0,0,width,height);
        status.textContent=lines.length?(lines.some(line=>!hiddenProteins.has(line.key))?'':'All proteins are hidden.'):'No reference chain endpoint coordinates are available yet.';
        if(!lines.length)return;
        const points=lines.flatMap(line=>[line.a,line.b]),center={x:0,y:0,z:0};
        for(const point of points){center.x+=point.x;center.y+=point.y;center.z+=point.z;}for(const axis of ['x','y','z'])center[axis]/=points.length;
        const radius=Math.max(1,...points.map(p=>Math.hypot(p.x-center.x,p.y-center.y,p.z-center.z)));
        const project=p=>{
            const x=p.x-center.x,y=p.y-center.y,z=p.z-center.z;
            const xx=x*Math.cos(viewYaw)+z*Math.sin(viewYaw),zz=-x*Math.sin(viewYaw)+z*Math.cos(viewYaw);
            const yy=y*Math.cos(viewPitch)-zz*Math.sin(viewPitch),depth=y*Math.sin(viewPitch)+zz*Math.cos(viewPitch);
            return {x:width/2+viewPanX+xx/radius*Math.min(width,height)*.43*viewZoom,y:height/2+viewPanY-yy/radius*Math.min(width,height)*.43*viewZoom,depth};
        };
        // Sort short pieces back-to-front so crossings reflect the current view depth.
        const pieces=[];
        for(const line of lines){
            if(hiddenProteins.has(line.key))continue;
            const a=project(line.a),b=project(line.b),length=Math.hypot(b.x-a.x,b.y-a.y);
            const count=Math.max(1,Math.ceil(length/8));
            for(let i=0;i<count;i++){
                const t=i/count,u=(i+1)/count;
                pieces.push({line,x1:a.x+(b.x-a.x)*t,y1:a.y+(b.y-a.y)*t,x2:a.x+(b.x-a.x)*u,y2:a.y+(b.y-a.y)*u,depth:a.depth+(b.depth-a.depth)*(t+u)/2,offset:length*t});
            }
        }
        pieces.sort((a,b)=>a.depth-b.depth);
        for(const piece of pieces){
            const selected=selectedChains.has(piece.line.chainId);ctx.beginPath();ctx.strokeStyle=selected?'#fde047':piece.line.stroke;
            ctx.shadowColor=selected?'#fde047':'transparent';ctx.shadowBlur=selected?10:0;
            ctx.lineWidth=piece.line.dashed?(selected?2.5:1.5):(selected?4:3);ctx.setLineDash(piece.line.dashed?[6,5]:[]);ctx.lineDashOffset=-piece.offset;
            ctx.moveTo(piece.x1,piece.y1);ctx.lineTo(piece.x2,piece.y2);ctx.stroke();
        }
        ctx.shadowBlur=0;ctx.lineDashOffset=0;ctx.setLineDash([]);
    }
    function setup3D(){
        const panel=document.getElementById('chainMerging3DPanel'),canvas=document.getElementById('chainMerging3DCanvas');if(!panel||!canvas)return;
        panel.addEventListener('toggle',render3D);
        canvas.addEventListener('contextmenu',event=>event.preventDefault());
        canvas.addEventListener('pointerdown',event=>{if(event.button!==0&&event.button!==2)return;drag={x:event.clientX,y:event.clientY,pan:event.button===2};canvas.setPointerCapture(event.pointerId);event.preventDefault();});
        canvas.addEventListener('pointermove',event=>{if(!drag)return;const dx=event.clientX-drag.x,dy=event.clientY-drag.y;if(drag.pan){viewPanX+=dx;viewPanY+=dy;}else{viewYaw+=dx*.01*(Math.cos(viewPitch)>=0?1:-1);viewPitch+=dy*.01;}drag.x=event.clientX;drag.y=event.clientY;render3D();});
        const stop=()=>{drag=null;};canvas.addEventListener('pointerup',stop);canvas.addEventListener('pointercancel',stop);canvas.addEventListener('lostpointercapture',stop);
        canvas.addEventListener('wheel',event=>{event.preventDefault();viewZoom=Math.max(.2,Math.min(8,viewZoom*Math.exp(-event.deltaY*.001)));render3D();},{passive:false});
        if(typeof ResizeObserver!=='undefined')new ResizeObserver(render3D).observe(canvas);
    }
    function render(){
        if(typeof document==='undefined')return;
        const host=document.getElementById('chainMergingDiagrams'),button=document.getElementById('chainMergingDownload');
        if(!host||!button)return;
        const data=report();host.replaceChildren();button.disabled=!data.proteins.length;render3DVisibility(data.proteins);render3D();
        const summary=document.getElementById('chainMergingSummary');
        if(summary){summary.replaceChildren();summary.append(element('p','','Reference structures may split one protein into separate chains or fragments. The app joins compatible fragments that align to the same AlphaFold protein so they can be modelled as one chain, while preserving the reference arrangement.'));
            const merges=data.proteins.flatMap(protein=>protein.groups.filter(group=>group.merged).map(group=>({protein,group})));
            if(!merges.length)summary.append(element('p','',data.proteins.length?'No reference chains were merged.':'Build a model to see merged chains.'));
            else {const list=element('ul');for(const {protein,group} of merges)list.append(element('li','',`${protein.name}${protein.accession?' (UniProt '+protein.accession+')':''}: ${group.reference?group.reference+' · ':''}chains ${group.fragments.map(f=>f.chainId).join(' + ')} → ${group.chainId}`));summary.append(list);}}
        if(!data.proteins.length){host.append(element('p','chain-merging-empty','Build a model to see reference fragments aligned to each AlphaFold sequence.'));return;}
        for(const protein of data.proteins){
            const card=element('article','chain-merging-protein');
            card.append(element('h4','',`${protein.name} · ${protein.accession?'UniProt '+protein.accession:protein.modelId+' (UniProt ID unavailable)'}`));
            const fragmentCount=protein.groups.reduce((sum,g)=>sum+g.fragments.length,0),mergedCount=protein.groups.filter(g=>g.merged).length;
            const references=[...new Set(protein.groups.map(g=>g.reference).filter(Boolean))];
            card.append(element('p','chain-merging-caption',`${protein.length} residues · ${fragmentCount} reference fragments · ${mergedCount} merged groups${references.length?' · Reference '+references.join(', '):''}`));
            const viewport=element('div','chain-merging-viewport');viewport.tabIndex=0;viewport.setAttribute('aria-label','Scrollable sequence diagram');viewport.append(diagram(protein));card.append(viewport);
            const unaligned=protein.groups.flatMap(g=>g.fragments.filter(f=>f.targetStart===null).map(f=>f.chainId));
            if(unaligned.length)card.append(element('p','chain-merging-caption',`No aligned sequence positions: ${unaligned.join(', ')}.`));
            if(!fragmentCount)card.append(element('p','chain-merging-caption','No reference fragments align to this AlphaFold chain.'));
            if(protein.groups.some(g=>g.approximate))card.append(element('p','chain-merging-caption','This component used a bounded whole-group search; the global optimum is not guaranteed.'));
            host.append(card);
        }
    }
    function update(results,context){const data=createData(results,context);datasets.set(data.reference,data);render();}
    function setAnnotations(value){annotations=value;render();}
    function restore(value){datasets=new Map((value||[]).map(data=>[data.reference,data]));render();}
    function clear(){datasets.clear();annotations=new Map();selectedChains.clear();hiddenProteins.clear();render();}
    function setSelection(chains){selectedChains=new Set(chains);if(typeof document==='undefined')return;document.querySelectorAll?.('.chain-merging-lane').forEach(lane=>{const selected=selectedChains.has(lane.getAttribute('data-chain-group'));lane.classList.toggle('selected',selected);lane.setAttribute('aria-pressed',String(selected));});render3D();}
    function setSelectHandler(handler){onSelect=handler;}
    function download(){
        const data=report();if(!data.proteins.length)return;
        const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
        const link=element('a');link.href=url;link.download='stringscape-chain-merging.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    root.ChainMergingReport={createData,update,report,snapshot,restore,setAnnotations,clear,render,download,setSelection,setSelectHandler};
    if(typeof document!=='undefined'){document.getElementById('chainMergingDownload')?.addEventListener('click',download);setup3D();}
})(globalThis);
