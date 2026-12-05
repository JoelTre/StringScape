(() => {
    const views = new Map();
    const G = window.CellLandscapeGeometry;
    let models = [], actions = {}, modelGeneration = 0;
    const taxonomyCache = new Map();
    async function inferTemplate(taxa) {
        if (taxa.length !== 1) return null;
        const taxon = String(taxa[0]);
        if (taxon === '511145' || taxon === '562') return 'gram-negative';
        if (taxon === '70448') return 'eukaryote';
        if (!taxonomyCache.has(taxon)) taxonomyCache.set(taxon, (async () => {
            try {
                const response = await fetch(`https://rest.uniprot.org/taxonomy/${encodeURIComponent(taxon)}`, {signal: AbortSignal.timeout(10000)});
                if (!response.ok) return null;
                const data = await response.json();
                const lineage = JSON.stringify(data.lineage || []).toLowerCase();
                if (lineage.includes('eukaryota')) return 'eukaryote';
                if (/proteobacteria|pseudomonadota/.test(lineage)) return 'gram-negative';
                if (/bacillota|firmicutes|actinomycetota|actinobacteria/.test(lineage)) return 'gram-positive';
            } catch (_) {}
            return null;
        })());
        return taxonomyCache.get(taxon);
    }
    async function readModel(model) {
        try {
            const [file, metadata] = await Promise.all([
                model.handle.getFileHandle('thumbnail.png').then(handle => handle.getFile()),
                model.handle.getFileHandle('result.json').then(handle => handle.getFile()).then(file => file.text()).then(JSON.parse)
            ]);
            const info = metadata.imageInfo || {};
            const ppa = Number(info.pixelsPerAngstrom), width = Number(info.width), height = Number(info.height);
            if (!(ppa > 0 && width > 0 && height > 0)) return {model, metadata, issue:'missing physical scale'};
            const image = await transparentGallerySource(file, info.transparentBackground === true);
            return {model, metadata, image, widthNm:width / ppa / 10, heightNm:height / ppa / 10,
                membraneY:info.membranes?.find(Number.isFinite), sides:info.membraneSides?.[0] || null};
        } catch (error) { console.warn('Could not read landscape model', error); return {model, issue:'thumbnail or metadata unavailable'}; }
    }
    function activeMembranes(view) {
        return view.shape?.membranes.filter(m => !m.optional || view.chloroplast.checked) || [];
    }
    function initCamera(view) {
        const t=view.shape; if(!t)return;
        const rect=view.canvas.getBoundingClientRect();
        view.fit=Math.min((rect.width-60)/t.width,(rect.height-60)/t.height);
        view.zoom=1; view.panX=rect.width/2; view.panY=rect.height/2;
    }
    function sideName(value) {
        const label=String(value||'').toLowerCase();
        if(/cytoplas|cytosol|intracellular/.test(label))return 'cytoplasm';
        if(/periplasm/.test(label))return 'periplasm';
        if(/extracellular|outside/.test(label))return 'extracellular';
        if(/mitochondri|matrix/.test(label))return 'mitochondrion';
        if(/chloroplast|stroma|plastid/.test(label))return 'chloroplast';
        if(/nucle/.test(label))return 'nucleus';
        if(/thylakoid|lumen/.test(label))return 'thylakoid';
        return null;
    }
    function membraneOrientation(item) {
        if(!item.membrane)return {known:true,flip:false};
        const top=sideName(item.sides?.top),bottom=sideName(item.sides?.bottom);
        const expectedTop=item.membrane.top,expectedBottom=item.membrane.bottom;
        const normal=(top&&top===expectedTop)||(bottom&&bottom===expectedBottom);
        const flipped=(top&&top===expectedBottom)||(bottom&&bottom===expectedTop);
        if(!!normal===!!flipped)return {known:false,flip:false};
        return {known:true,flip:!!flipped};
    }
    function sceneEntries(view) {
        const template=view.shape; if(!template)return {entries:[],unplaced:[],orientation:0};
        const available=new Set(activeMembranes(view).map(m=>m.id));
        const source=view.mode.value==='nodes' ? view.data.nodes.map(node=>({node, locations:node.locations.map(G.classify).filter(Boolean)}))
            : view.entries;
        const unplaced=[];let orientation=0; const entries=[];
        for(const item of source) {
            if(item.issue){unplaced.push(`${item.model.title||item.model.name}: ${item.issue}`);continue;}
            const locations=[...new Set(item.locations)].filter(id=>{const parent={'chloroplast-space':'chloroplast'}[id]||id;return !template.membranes.some(m=>m.id===parent)||available.has(parent);});
            let placed=0;
            for(const id of locations){
                const key=item.node?.id||item.model?.name||'';const point=G.geometry(template,id,key);if(!point)continue;
                if(point.membrane&&item.model&&!Number.isFinite(item.membraneY))continue;
                const entry={...item,location:id,...point};
                if(item.model&&!membraneOrientation(entry).known)orientation++;
                entries.push(entry);placed++;
            }
            if(!placed)unplaced.push(`${item.node?.name||item.model?.title||item.model?.name||'Unknown'}: no compatible location or membrane position`);
        }
        return {entries,unplaced,orientation};
    }
    // Fit every placed copy of the selected nodes above the information panel.
    function selectedNodeCamera(view, ids, rect, panelRect) {
        if(!view.shape || !view.fit || !ids?.length || !(rect.width>0 && rect.height>0))return null;
        const wanted=new Set(ids);
        const entries=sceneEntries({...view,mode:{value:'nodes'}}).entries.filter(item=>wanted.has(item.node?.id));
        if(!entries.length)return null;
        let height=rect.height;
        if(panelRect && panelRect.width>0 && panelRect.height>0 && panelRect.left<rect.right && panelRect.right>rect.left && panelRect.top<rect.bottom && panelRect.bottom>rect.top)
            height=Math.max(1,Math.min(height,panelRect.top-rect.top));
        const margin=30,radius=5;
        const minX=Math.min(...entries.map(item=>item.x-radius)),maxX=Math.max(...entries.map(item=>item.x+radius));
        const minY=Math.min(...entries.map(item=>item.y-radius)),maxY=Math.max(...entries.map(item=>item.y+radius));
        const maxScale=Math.min(Math.max(1,rect.width-2*margin)/(maxX-minX),Math.max(1,height-2*margin)/(maxY-minY));
        const desired=entries.length===1 ? Math.max(3,view.fit*view.zoom) : maxScale;
        const scale=Math.min(maxScale,desired,view.fit*1024);
        const zoom=Math.max(.5,scale/view.fit), actualScale=view.fit*zoom;
        return {zoom,panX:rect.width/2-((minX+maxX)/2-view.shape.width/2)*actualScale,
            panY:height/2-((minY+maxY)/2-view.shape.height/2)*actualScale};
    }
    function focusNodes(view, ids) {
        const panel=document.getElementById('protein-info-box');
        const rect=view.canvas.getBoundingClientRect();
        const target=selectedNodeCamera(view,ids,rect,panel?.classList.contains('open')?panel.getBoundingClientRect():null);
        if(!target)return false;
        cancelAnimationFrame(view.focusAnimation);
        const start={zoom:view.zoom,panX:view.panX,panY:view.panY},started=performance.now(),duration=600;
        const tick=now=>{
            const t=Math.max(0,Math.min(1,(now-started)/duration)),eased=1-(1-t)**3;
            view.zoom=start.zoom+(target.zoom-start.zoom)*eased;
            view.panX=start.panX+(target.panX-start.panX)*eased;
            view.panY=start.panY+(target.panY-start.panY)*eased;
            render(view);
            view.focusAnimation=t<1?requestAnimationFrame(tick):null;
        };
        view.focusAnimation=requestAnimationFrame(tick);return true;
    }
    // Switch when the projected thumbnail exceeds its 240×180 source pixels.
    // The bounds include rotation and the off-centre membrane anchor.
    function detailVisible(item, view, rect, scale, ratio) {
        if (!item.image || !item.model || !Number.isFinite(item.widthNm) || !Number.isFinite(item.heightNm)) return false;
        if (item.widthNm * scale * ratio < 240 && item.heightNm * scale * ratio < 180) return false;
        const angle=(item.angle||0)+(membraneOrientation(item).flip?Math.PI:0), c=Math.cos(angle),s=Math.sin(angle);
        const anchor=Number.isFinite(item.membraneY)?item.membraneY*item.heightNm:item.heightNm/2;
        const corners=[[-item.widthNm/2,-anchor],[item.widthNm/2,-anchor],[-item.widthNm/2,item.heightNm-anchor],[item.widthNm/2,item.heightNm-anchor]];
        const xs=[],ys=[];
        for(const [x,y] of corners){
            xs.push(view.panX+(item.x+x*c-y*s-view.shape.width/2)*scale);
            ys.push(view.panY+(item.y+x*s+y*c-view.shape.height/2)*scale);
        }
        return Math.max(...xs)>=0 && Math.min(...xs)<=rect.width && Math.max(...ys)>=0 && Math.min(...ys)<=rect.height;
    }
    function clearDetailImages(view) {
        for(const entry of view.detailImages.values())entry.image?.dispose();
        view.detailImages.clear();
    }
    function syncDetailImages(view, desired) {
        for(const [model,state] of view.detailImages) {
            if(!desired.has(model)){state.image?.dispose();view.detailImages.delete(model);}
        }
        for(const [model,item] of desired){
            if(view.detailImages.has(model))continue;
            const state={image:null};view.detailImages.set(model,state);
            (async()=>{
                let image;
                try {
                    const handle=await model.handle.getFileHandle('image.png');
                    const file=await handle.getFile();
                    image=await transparentGallerySource(file,item.metadata?.imageInfo?.transparentBackground===true);
                    if(view.detailImages.get(model)!==state || view.root.style.display!=='block'){image.dispose();return;}
                    state.image=image;render(view);
                } catch(error){
                    image?.dispose();
                    if(view.detailImages.get(model)===state)state.failed=true;
                    console.warn('Could not load full-resolution landscape image; using thumbnail',error);
                }
            })();
        }
    }
    function nodeLabelZoomAlpha(scale) {
        // Network labels fade in between zoom 1 and 1.3 for a default 6 px
        // radius node. Landscape nodes have a physical radius of 5 nm.
        const equivalentZoom = (5 * scale) / 6;
        return Math.max(0, Math.min(1, (equivalentZoom - 1) / 0.3));
    }
    function render(view) {
        const canvas=view.canvas,rect=canvas.getBoundingClientRect(),ratio=window.devicePixelRatio||1;
        if(!rect.width||!rect.height)return;
        canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio);
        const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,rect.width,rect.height);
        const template=view.shape;if(!template){view.status.textContent='Choose a cell template; the taxon could not be classified automatically.';return;}
        if(!view.fit)initCamera(view);
        const scale=view.fit*view.zoom;
        ctx.save();ctx.translate(view.panX,view.panY);ctx.scale(scale,scale);ctx.translate(-template.width/2,-template.height/2);
        const light=document.body.dataset.appMode==='light';
        ctx.fillStyle=light?'#e4edf2':'#15293a';
        G.trace(ctx,{shape:template.shape,cx:template.width/2,cy:template.height/2,rx:template.width/2,ry:template.height/2});ctx.fill();
        if(view.template==='gram-positive'||view.template==='gram-negative') {
            const thick=view.template==='gram-positive'?25:4, inset=view.template==='gram-positive'?15:15;
            G.trace(ctx,{shape:template.shape,cx:template.width/2,cy:template.height/2,rx:template.width/2-inset,ry:template.height/2-inset});
            ctx.lineWidth=thick;ctx.strokeStyle='#b99372';ctx.stroke();
        }
        for(const m of activeMembranes(view)){
            const band=m.thickness/3;
            for(const [offset,color] of [[-band,'#536b78'],[0,'#afc6d8'],[band,'#536b78']]){
                G.trace(ctx,m,offset);ctx.lineWidth=band;ctx.strokeStyle=color;ctx.stroke();
            }
        }
        const {entries,unplaced,orientation}=sceneEntries(view);view.boxes=[];
        const desiredDetails=new Map();
        if(view.mode.value==='complexes')for(const item of entries){
            if(detailVisible(item,view,rect,scale,ratio))desiredDetails.set(item.model,item);
        }
        syncDetailImages(view,desiredDetails);
        const nodeVisual=actions.getNodeVisuals?.() || (()=>null), labels=[], labelZoomAlpha=nodeLabelZoomAlpha(scale);
        for(const item of entries){
            ctx.save();ctx.translate(item.x,item.y);
            if(item.node){
                const visual=nodeVisual(item.node.id) || {color:item.node.color,border:item.node.color,alpha:1,visible:true};
                if(!visual.visible){ctx.restore();continue;}
                ctx.globalAlpha=visual.alpha;ctx.beginPath();ctx.arc(0,0,5,0,2*Math.PI);
                ctx.fillStyle=String(visual.color);if(visual.glow>0){ctx.shadowBlur=visual.glow*.4/scale;ctx.shadowColor=String(visual.color);}ctx.fill();ctx.shadowBlur=0;
                if(visual.borderRatio>0){ctx.strokeStyle=String(visual.border);ctx.lineWidth=5*visual.borderRatio;ctx.stroke();}
                if(visual.label&&labelZoomAlpha>0)labels.push({item,visual});
                view.boxes.push({x:item.x,y:item.y,r:5,item});
            }
            else if(item.image){
                let angle=item.angle||0;
                if(membraneOrientation(item).flip)angle+=Math.PI;
                ctx.rotate(angle);const yOffset=Number.isFinite(item.membraneY)?item.membraneY*item.heightNm:item.heightNm/2;
                const image=view.detailImages.get(item.model)?.image || item.image;
                ctx.drawImage(image.source,-item.widthNm/2,-yOffset,item.widthNm,item.heightNm);
                view.boxes.push({x:item.x,y:item.y,r:Math.max(item.widthNm,item.heightNm)/2,width:item.widthNm,height:item.heightNm,yOffset,angle,item});
            }
            ctx.restore();
        }
        ctx.restore();
        ctx.save();ctx.font='bold 12px Arial';ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillStyle=light?'#172033':'#ffffff';
        ctx.shadowColor=document.getElementById('bgColor')?.value || '#1a1a1a';ctx.shadowBlur=8;
        for(const {item,visual} of labels){const x=view.panX+(item.x-template.width/2)*scale,y=view.panY+(item.y-template.height/2)*scale;
            if(x<0||x>rect.width||y<0||y>rect.height)continue;ctx.globalAlpha=visual.alpha*labelZoomAlpha;ctx.fillText(visual.label,x,y);}
        ctx.restore();
        ctx.font='11px sans-serif';ctx.fillStyle=light?'#284c5d':'#c5e8f2';
        for(const m of activeMembranes(view)) {
            const x=view.panX+(m.cx-template.width/2)*scale, y=view.panY+(m.cy-m.ry-template.height/2)*scale;
            if(x>=0&&x<rect.width&&y>=12&&y<rect.height)ctx.fillText(m.label,x+4,y-4);
        }
        const scaleNm=scale>0?100/scale:0, power=10**Math.floor(Math.log10(scaleNm||1)), bar=Math.max(power,Math.floor(scaleNm/power)*power);
        ctx.fillStyle=light?'#172033':'#e2e8f0';ctx.fillRect(20,rect.height-26,bar*scale,2);ctx.font='12px sans-serif';ctx.fillText(`${bar} nm`,20,rect.height-32);
        view.status.textContent=`${template.label} · schematic dimensions ${template.width} × ${template.height} nm · membrane thickness 5 nm · ${entries.length} placed${unplaced.length?` · ${unplaced.length} unplaced`:''}${orientation?` · ${orientation} membrane placement(s) with unknown orientation`:''}${view.mode.value==='nodes'?' · node diameter 10 nm':''}. Zoom to inspect proteins.`;
        const unplacedSignature=unplaced.join('\u0000');
        if(view.unplacedSignature!==unplacedSignature){
            view.unplacedSignature=unplacedSignature;
            view.unplaced.hidden=!unplaced.length;
            view.unplacedSummary.textContent=`Unplaced (${unplaced.length})`;
            view.unplacedList.replaceChildren(...unplaced.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));
        }
        view.download.disabled=false;
    }
    async function load(view){
        const generation=++view.generation;
        view.data=actions.getData?.()||{taxa:[],nodes:[]};
        const template=await inferTemplate(view.data.taxa||[]);if(generation!==view.generation)return;
        if(!view.template&&template) setTemplate(view,template);
        if(!view.shape){view.status.textContent='Choose a cell template; the taxon could not be classified automatically.';return;}
        if(view.loadedGeneration!==modelGeneration){
            clearDetailImages(view);
            for(const entry of view.entries)entry.image?.dispose();
            const loaded=await Promise.all(models.map(readModel));
            if(generation!==view.generation){for(const entry of loaded)entry.image?.dispose();return;}
            view.entries=loaded;view.loadedGeneration=modelGeneration;
        }
        for(const entry of view.entries) entry.locations=actions.modelLocations?.(entry.metadata||{})||[];
        if(!view.chloroplastSet){view.chloroplast.checked=view.data.nodes.some(node=>node.locations.some(x=>/chloroplast|plastid|thylakoid/i.test(x)));view.chloroplastSet=true;}
        if(!view.fit)initCamera(view);render(view);
    }
    function setTemplate(view, id) {
        const source=G.templates[id];view.template=id;view.templateSelect.value=id||'';
        if(!source){view.shape=null;view.fit=0;return;}
        view.cellWidth.value=String(source.width/1000);
        resizeTemplate(view);
    }
    function resizeTemplate(view) {
        const source=G.templates[view.template],width=Number(view.cellWidth.value)*1000;
        if(!source||!Number.isFinite(width)||width<=0)return;
        const factor=width/source.width;
        view.shape={...source,width,height:source.height*factor,membranes:source.membranes.map(m=>({...m,cx:m.cx*factor,cy:m.cy*factor,rx:m.rx*factor,ry:m.ry*factor}))};
        view.fit=0;
    }
    async function openModelDialog(view, model, pane) {
        let url=null;
        const dialog=document.createElement('dialog');dialog.className='cell-landscape-dialog';
        const heading=document.createElement('div');heading.className='cell-landscape-dialog-heading';
        const title=document.createElement('h2');title.textContent=model.title||model.name||'Protein model';
        const close=document.createElement('button');close.type='button';close.textContent='Close';close.addEventListener('click',()=>dialog.close());
        heading.append(title,close);dialog.append(heading);
        const status=document.createElement('p');status.setAttribute('role','status');status.textContent='Loading image…';dialog.append(status);
        const image=document.createElement('img');image.alt=title.textContent;image.hidden=true;dialog.append(image);
        const controls=document.createElement('div');controls.className='cell-landscape-dialog-actions';
        for(const [label,action] of [['Select proteins',()=>actions.selectProteins?.(model)],['View in Protein Modeller',()=>actions.openModel?.(model,pane)]]){
            const button=document.createElement('button');button.type='button';button.textContent=label;
            button.addEventListener('click',async()=>{button.disabled=true;try{const message=await action();if(message)view.status.textContent=message;dialog.close();}catch(error){status.textContent=error.message||'The action failed.';}finally{button.disabled=false;}});
            controls.append(button);
        }
        dialog.append(controls);document.body.append(dialog);
        dialog.addEventListener('close',()=>{if(url)URL.revokeObjectURL(url);dialog.remove();},{once:true});
        dialog.addEventListener('click',event=>{const r=dialog.getBoundingClientRect();if(event.target===dialog&&(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom))dialog.close();});
        dialog.showModal();
        try{
            let handle;try{handle=await model.handle.getFileHandle('image.png');}catch(error){if(error.name!=='NotFoundError')throw error;handle=await model.handle.getFileHandle('thumbnail.png');}
            const file=await handle.getFile();if(!dialog.isConnected)return;
            url=URL.createObjectURL(file);image.src=url;image.hidden=false;status.textContent='';
        }catch(error){if(dialog.isConnected)status.textContent='Could not load the model image.';}
    }
    async function refreshBatch(view) {
        const bridge=view.batchFrame?.contentWindow?.StringScapeLandscapeBatch;
        if(!bridge || bridge.isRunning())return;
        const request=++view.batchRefreshGeneration;
        try {
            const saved=await actions.inspectBatchCsv?.();
            if(request!==view.batchRefreshGeneration || bridge.isRunning())return;
            bridge.setSavedCsv(saved?.csv||'',saved?.name||'');
            view.batchMessage.textContent=saved?`Saved queue: ${saved.name}. Resume to continue incomplete rows.`:'A representative PDB is selected for each complex. The batch CSV will be saved in the session folder before building.';
        } catch(error){view.batchMessage.textContent=`Could not read batch CSV: ${error.message}`;}
    }
    function syncBatchTheme(view) {
        const theme=actions.getTheme?.()||'dark';
        if(view.batchTheme!==theme){view.batchFrame?.contentWindow?.StringScapeLandscapeBatch?.setTheme(theme==='light');view.batchTheme=theme;}
    }
    function ensureBatchFrame(view) {
        if(view.batchFrame)return;
        // The batch controller runs in the background; its controls are native to
        // the landscape. Only its modeller and modeller settings are displayed.
        const ui=document.createElement('div');ui.className='landscape-batch-controls';
        ui.innerHTML=`<details class="landscape-batch-settings"><summary>Settings</summary><p>The settings below will be used for every build in the batch.</p></details>
            <div class="landscape-batch-buttons"><button type="button" data-batch="start" disabled>Start batch</button><button type="button" data-batch="pause" disabled>Pause after current row</button><button type="button" data-batch="stop" disabled>Stop after current row</button><button type="button" data-batch="diagnostics-open">Performance diagnostics</button></div>
            <p data-batch-status="run-status" role="status">Preparing the modeller…</p><p data-batch-status="stage-status" role="status">No batch is running.</p>
            <div class="landscape-batch-progress-heading"><h3>Run progress</h3><span data-batch-status="run-etc">ETC available after a row finishes.</span></div>
            <div class="landscape-batch-progress" role="img" aria-label="No entries loaded"></div><div class="landscape-batch-legend"><span class="running">Running...</span><span class="completed">Completed</span><span class="attempted">Already completed</span><span class="failed">Failed</span><span class="pending">Pending</span></div><div class="landscape-batch-queue"></div>`;
        view.batchBody.append(ui);
        const frame=document.createElement('iframe');frame.className='landscape-batch-frame landscape-batch-frame-offscreen';frame.title='Batch modeller and settings';
        frame.src='../protein_modeller/batch/index.html?landscape=1';view.batchFrame=frame;view.batch.after(frame);
        frame.addEventListener('load',()=>{
            const doc=frame.contentDocument,bridge=frame.contentWindow?.StringScapeLandscapeBatch;
            if(!bridge){view.batchMessage.textContent='Could not load the batch modeller.';return;}
            const style=doc.createElement('style');style.textContent=`
                #run>.card{display:none!important}
                body.native-settings-open #run>.card:has(#settings),body.landscape-batch-running #run>.card:has(#worker-details){display:block!important}
                #settings>summary,#settings-note,#run>.card:has(#worker-details)>details>summary,#run>.card:has(#worker-details)>details>p{display:none!important}
                #run>.card:has(#settings){padding:0!important;margin:0!important;border:0!important;background:transparent!important}
            `;doc.head.append(style);
            const settings=ui.querySelector('.landscape-batch-settings');
            const update=()=>{
                for(const id of ['start','pause','stop','diagnostics-open']){const source=doc.getElementById(id),target=ui.querySelector(`[data-batch="${id}"]`);target.disabled=source.disabled;target.textContent=source.textContent;}
                for(const id of ['run-status','stage-status','run-etc'])ui.querySelector(`[data-batch-status="${id}"]`).textContent=doc.getElementById(id).textContent;
                const progress=doc.getElementById('run-progress'),target=ui.querySelector('.landscape-batch-progress');target.replaceChildren(...Array.from(progress.children,child=>child.cloneNode(true)));target.setAttribute('aria-label',progress.getAttribute('aria-label'));
                const queue=doc.getElementById('queue');ui.querySelector('.landscape-batch-queue').replaceChildren(...Array.from(queue.children,child=>child.cloneNode(true)));
                settings.inert=doc.getElementById('settings').inert;
                const visible=view.batch.open&&(settings.open||bridge.isRunning());frame.classList.toggle('landscape-batch-frame-offscreen',!visible);
            };
            view.updateBatchFrame=update;
            for(const id of ['start','pause','stop'])ui.querySelector(`[data-batch="${id}"]`).addEventListener('click',()=>doc.getElementById(id).click());
            ui.querySelector('[data-batch="diagnostics-open"]').addEventListener('click',()=>{
                doc.getElementById('diagnostics-open').click();const source=doc.getElementById('diagnostics-content');
                const dialog=document.createElement('dialog');dialog.className='landscape-batch-diagnostics';const heading=document.createElement('h3');heading.textContent='Performance diagnostics';const close=document.createElement('button');close.type='button';close.textContent='Close';close.onclick=()=>dialog.close();
                const text=document.createElement('p');text.textContent='Average elapsed time for each step, calculated from rows that reached it. Successful and failed rows are shown separately.';
                dialog.append(heading,close,text,source.cloneNode(true));document.body.append(dialog);dialog.addEventListener('close',()=>{doc.getElementById('diagnostics-dialog').close();dialog.remove();},{once:true});dialog.showModal();
            });
            settings.addEventListener('toggle',()=>{doc.body.classList.toggle('native-settings-open',settings.open);doc.getElementById('settings').open=settings.open;update();});
            new MutationObserver(update).observe(doc.getElementById('run'),{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['disabled','class','aria-label']});
            bridge.configure({
                prepare:validate=>actions.prepareBatch?.(validate,view.pane),
                onModelSaved:()=>actions.batchModelSaved?.(),
                syncModeller:modeller=>actions.syncBatchModeller?.(modeller),
                onHeight:height=>{if(Number.isFinite(height))frame.style.height=`${Math.max(10,Math.ceil(height))}px`;},
                onFinish:()=>{actions.batchFinished?.(view.pane);if(!view.visible){view.root.classList.remove('landscape-batch-offscreen');view.root.style.display='none';}void refreshBatch(view);}
            });
            view.batchTheme=null;syncBatchTheme(view);update();void refreshBatch(view);
        });
    }
    function ensure(pane){
        if(views.has(pane))return views.get(pane);
        const root=document.createElement('section');root.className='protein-modeller-view cell-landscape-view';root.id=pane==='secondary'?'secondary-cell-landscape-view':'cell-landscape-view';
        root.innerHTML='<div class="cell-landscape-panel"><div class="cell-landscape-heading"><h2>Cell landscape</h2><label>Show <select class="landscape-mode"><option value="complexes">Complexes</option><option value="nodes">Nodes</option></select></label><label>Cell <select class="landscape-template"><option value="">Choose template</option><option value="gram-negative">Gram-negative</option><option value="gram-positive">Gram-positive</option><option value="eukaryote">Eukaryote</option></select></label><label>Cell width (µm) <input class="landscape-width" type="number" min="0.1" max="1000" step="0.1" value="2"></label><label><input class="landscape-chloroplast settings-switch" type="checkbox" role="switch"> Chloroplast</label><button type="button" class="landscape-fit">Fit cell</button><button type="button" class="cell-landscape-download">Download PNG</button></div><details class="landscape-batch"><summary>Build all complexes</summary><div class="landscape-batch-body"><h3>Build all complexes</h3><p class="landscape-batch-message" role="status">A representative PDB is selected for each complex. The batch CSV will be saved in the session folder before building.</p></div></details><p class="cell-landscape-status" role="status"></p><details class="landscape-unplaced" hidden><summary></summary><ul></ul></details><div class="cell-landscape-scroller"><canvas aria-label="True-scale cell landscape"></canvas></div></div>';
        document.body.append(root);
        const view={pane,root,scroller:root.querySelector('.cell-landscape-scroller'),canvas:root.querySelector('canvas'),status:root.querySelector('.cell-landscape-status'),unplaced:root.querySelector('.landscape-unplaced'),unplacedSummary:root.querySelector('.landscape-unplaced summary'),unplacedList:root.querySelector('.landscape-unplaced ul'),download:root.querySelector('.cell-landscape-download'),mode:root.querySelector('.landscape-mode'),templateSelect:root.querySelector('.landscape-template'),chloroplast:root.querySelector('.landscape-chloroplast'),cellWidth:root.querySelector('.landscape-width'),shape:null,generation:0,loadedGeneration:-1,detailImages:new Map(),entries:[],data:{nodes:[],taxa:[]},boxes:[],template:null,fit:0,zoom:1};views.set(pane,view);
        view.batch=view.root.querySelector('.landscape-batch');view.batchBody=view.root.querySelector('.landscape-batch-body');
        view.batchMessage=view.root.querySelector('.landscape-batch-message');view.batchRefreshGeneration=0;view.visible=false;
        view.batch.addEventListener('toggle',()=>{
            if(view.batch.open){ensureBatchFrame(view);void refreshBatch(view);}
            view.updateBatchFrame?.();
        });
        for(const [select,name] of [[view.mode,'mode'],[view.templateSelect,'template']]){
            select.id=`${pane}-landscape-${name}`;select.dataset.menuGroups='simple';window.enhanceVariableMenu?.(select);
        }
        const tooltip=document.createElement('div');tooltip.className='cell-landscape-hover';tooltip.hidden=true;tooltip.setAttribute('role','tooltip');document.body.append(tooltip);
        let hovered=null;
        let leaveTimer=null;
        const hideHover=()=>{clearTimeout(leaveTimer);leaveTimer=null;hovered=null;tooltip.hidden=true;actions.hideNodeTooltip?.(pane);};
        view.hideHover=hideHover;
        view.mode.onchange=()=>{hideHover();render(view);};view.chloroplast.onchange=()=>render(view);
        view.templateSelect.onchange=()=>{setTemplate(view,view.templateSelect.value);void load(view);};
        view.cellWidth.onchange=()=>{resizeTemplate(view);render(view);};
        root.querySelector('.landscape-fit').onclick=()=>{initCamera(view);render(view);};
        view.download.onclick=()=>{const a=document.createElement('a');a.download='cell-landscape.png';a.href=view.canvas.toDataURL('image/png');a.click();};
        view.canvas.addEventListener('wheel',event=>{event.preventDefault();cancelAnimationFrame(view.focusAnimation);view.focusAnimation=null;const rect=view.canvas.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top,old=view.zoom;view.zoom=Math.max(.5,Math.min(1024,old*Math.exp(-event.deltaY*.002)));const factor=view.zoom/old;view.panX=x-(x-view.panX)*factor;view.panY=y-(y-view.panY)*factor;render(view);},{passive:false});
        let drag=null;view.canvas.addEventListener('pointerdown',event=>{if(event.button!==0)return;cancelAnimationFrame(view.focusAnimation);view.focusAnimation=null;drag={x:event.clientX,y:event.clientY,px:view.panX,py:view.panY,moved:false};view.canvas.setPointerCapture(event.pointerId);});
        const hitAt=event=>{if(!view.template||!view.fit)return null;const rect=view.canvas.getBoundingClientRect(),t=view.shape,scale=view.fit*view.zoom,x=(event.clientX-rect.left-view.panX)/scale+t.width/2,y=(event.clientY-rect.top-view.panY)/scale+t.height/2;return view.boxes.slice().reverse().find(box=>{
            const dx=x-box.x,dy=y-box.y;if(!box.width)return Math.hypot(dx,dy)<=Math.max(box.r,5/scale);
            const c=Math.cos(box.angle),s=Math.sin(box.angle),lx=dx*c+dy*s,ly=-dx*s+dy*c;
            return lx>=-box.width/2&&lx<=box.width/2&&ly>=-box.yOffset&&ly<=box.height-box.yOffset;
        });};
        view.canvas.addEventListener('pointerleave',()=>{clearTimeout(leaveTimer);leaveTimer=setTimeout(()=>{if(!actions.isNodeTooltipHovered?.(pane))hideHover();},25);view.canvas.style.cursor='';});
        view.canvas.addEventListener('pointermove',event=>{if(!drag){
            clearTimeout(leaveTimer);leaveTimer=null;
            const hit=hitAt(event),key=hit?.item.node?.id||hit?.item.model?.name||null;
            view.canvas.style.cursor=hit?'pointer':'';
            if(key!==hovered){hideHover();hovered=key;if(hit?.item.node)actions.showNodeTooltip?.(key,event.clientX,event.clientY,pane);
                else if(hit?.item.model){tooltip.textContent=hit.item.model.title||hit.item.model.name||'Protein model';tooltip.hidden=false;}}
            if(hit?.item.model){tooltip.style.left=Math.min(event.clientX+14,window.innerWidth-220)+'px';tooltip.style.top=Math.max(4,event.clientY-25)+'px';}
            return;
        }const dx=event.clientX-drag.x,dy=event.clientY-drag.y;if(Math.hypot(dx,dy)>3)drag.moved=true;if(drag.moved){hideHover();view.canvas.style.cursor='grabbing';view.panX=drag.px+dx;view.panY=drag.py+dy;render(view);}});
        view.canvas.addEventListener('pointerup',event=>{if(!drag)return;const moved=drag.moved;drag=null;const hit=hitAt(event);view.canvas.style.cursor=hit?'pointer':'';if(moved)return;if(!hit){hideHover();actions.clearSelection?.(pane);render(view);return;}hideHover();if(hit.item.node){actions.selectNode?.(hit.item.node.id,pane);render(view);}else void openModelDialog(view,hit.item.model,pane);});
        new ResizeObserver(()=>{if(root.style.display==='block'){if(!view.fit)initCamera(view);render(view);}}).observe(view.scroller);
        return view;
    }
    window.StringScapeCellLandscape={
        setActions(value){actions=value;},
        redraw(pane='primary'){const view=views.get(pane);if(view?.visible){syncBatchTheme(view);render(view);}},
        refreshBatch(){for(const view of views.values())if(view.batchFrame)void refreshBatch(view);},
        syncBatchModellers(){for(const view of views.values()){const frame=view.batchFrame?.contentDocument?.getElementById('worker');if(frame)actions.syncBatchModeller?.(frame);}},
        clearNodeHover(pane='primary'){views.get(pane)?.hideHover?.();},
        focusNodes(ids,pane='primary'){const view=views.get(pane);return !!(view?.root.style.display==='block' && focusNodes(view,ids));},
        setModels(value){models=value;modelGeneration++;for(const view of views.values())if(view.visible)void load(view);},
        setVisible(visible,pane='primary'){
            if(pane==='secondary')document.body.classList.toggle('secondary-cell-landscape-view-active',visible);
            const view=visible?ensure(pane):views.get(pane);if(!view)return;view.visible=visible;
            const running=view.batchFrame?.contentWindow?.StringScapeLandscapeBatch?.isRunning();
            view.root.classList.toggle('landscape-batch-offscreen',!visible&&!!running);
            view.root.style.display=visible||running?'block':'none';
            if(visible){syncBatchTheme(view);void load(view);if(view.batchFrame)void refreshBatch(view);}
            else {view.generation++;cancelAnimationFrame(view.focusAnimation);view.focusAnimation=null;clearDetailImages(view);view.hideHover?.();}
        }
    };
})();
