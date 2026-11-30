(() => {
    const views = new Map();
    let models = [], actions = {};
    function plan(entries, width) {
        const known=entries.filter(item=>item.scale>0);
        const common=known.reduce((min,item)=>Math.min(min,item.scale),Infinity);
        const membrane=[], other=[];
        for(const item of entries){const factor=item.scale>0?common/item.scale:1;const box={...item,width:240*factor,height:180*factor,membraneY:Number.isFinite(item.membraneY)?item.membraneY*factor:null};(Number.isFinite(item.membraneY)?membrane:other).push(box);}
        const anchor=membrane.reduce((max,item)=>Math.max(max,item.membraneY),0),boxes=[];let x=0,top=0,maxWidth=0;
        for(const box of membrane){box.x=x;box.y=anchor-box.membraneY;boxes.push(box);x+=box.width;top=Math.max(top,box.y+box.height);}maxWidth=x;
        function rows(items){let rowX=0,rowHeight=0;for(const item of items){const box={...item,width:item.width||240,height:item.height||180};if(rowX&&rowX+box.width>Math.max(240,width)){top+=rowHeight;rowX=0;rowHeight=0;}box.x=rowX;box.y=top;boxes.push(box);rowX+=box.width;rowHeight=Math.max(rowHeight,box.height);maxWidth=Math.max(maxWidth,rowX);}top+=rowHeight;}
        rows(other);
        return {boxes,width:Math.max(1,maxWidth),height:Math.max(1,top)};
    }
    async function readModel(model){
        try {
            const file=await (await model.handle.getFileHandle('thumbnail.png')).getFile();
            let data={};try{data=JSON.parse(await (await (await model.handle.getFileHandle('result.json')).getFile()).text());}catch(error){console.warn('Could not read landscape metadata',error);}
            const info=data.imageInfo||{},fraction=info.membranes?.find(Number.isFinite);
            const scale=Number.isFinite(info.pixelsPerAngstrom)&&info.pixelsPerAngstrom>0?info.pixelsPerAngstrom*180/(info.height||900):null;
            return {model,file,scale,membraneY:Number.isFinite(fraction)?fraction*180:null,transparent:info.transparentBackground===true};
        }catch(error){if(error.name!=='NotFoundError')console.warn('Could not read model thumbnail',error);return null;}
    }
    async function render(view){
        const generation=++view.generation;view.status.textContent=models.length?'Loading model thumbnails…':'No saved protein models in this session.';view.boxes=[];view.download.disabled=true;
        const entries=(await Promise.all(models.map(readModel))).filter(Boolean);if(generation!==view.generation)return;
        const layout=plan(entries,view.scroller.clientWidth||960),canvas=view.canvas;
        const scale=Math.min(1,16384/layout.width,16384/layout.height,Math.sqrt(16000000/(layout.width*layout.height)));
        canvas.width=Math.max(1,Math.floor(layout.width*scale));canvas.height=Math.max(1,Math.floor(layout.height*scale));canvas.style.width=layout.width+'px';canvas.style.height=layout.height+'px';
        const context=canvas.getContext('2d');context.setTransform(canvas.width/layout.width,0,0,canvas.height/layout.height,0,0);context.clearRect(0,0,layout.width,layout.height);
        let failed=0;
        for(const box of layout.boxes){let image;try{image=await transparentGallerySource(box.file,box.transparent);if(generation!==view.generation)return;context.drawImage(image.source,box.x,box.y,box.width,box.height);view.boxes.push(box);}catch(error){failed++;console.warn('Could not display model thumbnail',error);}finally{image?.dispose();}}
        if(generation!==view.generation)return;
        const unscaled=entries.filter(entry=>!entry.scale).length;
        view.status.textContent=!entries.length?(models.length?'No saved model thumbnails are available.':'No saved protein models in this session.'):[failed?`${failed} thumbnail(s) could not be loaded.`:'',unscaled?`${unscaled} older image(s) have no recorded scale or membrane position.`:''].filter(Boolean).join(' ');
        view.download.disabled=!view.boxes.length;
    }
    function ensure(pane){
        if(views.has(pane))return views.get(pane);
        const root=document.createElement('section');root.className='protein-modeller-view cell-landscape-view';root.id=pane==='secondary'?'secondary-cell-landscape-view':'cell-landscape-view';
        root.innerHTML='<div class="cell-landscape-panel"><div class="cell-landscape-heading"><h2>Cell landscape</h2><button type="button" class="cell-landscape-download">Download PNG</button></div><p class="cell-landscape-status" role="status"></p><div class="cell-landscape-scroller"><canvas aria-label="Cell landscape of saved protein models"></canvas></div></div>';
        document.body.append(root);
        const view={root,scroller:root.querySelector('.cell-landscape-scroller'),canvas:root.querySelector('canvas'),status:root.querySelector('.cell-landscape-status'),download:root.querySelector('button'),generation:0,boxes:[]};views.set(pane,view);
        view.download.disabled=true;view.download.addEventListener('click',()=>{const a=document.createElement('a');a.download='cell-landscape.png';a.href=view.canvas.toDataURL('image/png');a.click();});
        const hit=event=>{const rect=view.canvas.getBoundingClientRect(),x=(event.clientX-rect.left)*parseFloat(view.canvas.style.width)/rect.width,y=(event.clientY-rect.top)*parseFloat(view.canvas.style.height)/rect.height;return view.boxes.find(item=>x>=item.x&&x<item.x+item.width&&y>=item.y&&y<item.y+item.height);};
        view.canvas.addEventListener('pointermove',event=>{const box=hit(event);view.canvas.title=box?.model.title||box?.model.name||'';});
        const showImage=async box=>{try{
            const file=await (await box.model.handle.getFileHandle('image.png')).getFile(),url=URL.createObjectURL(file);
            const dialog=document.createElement('dialog');dialog.className='cell-landscape-dialog';const title=document.createElement('h2');title.textContent=box.model.title||box.model.name;
            const close=document.createElement('button');close.type='button';close.textContent='Close';close.addEventListener('click',()=>dialog.close());
            close.setAttribute('aria-label','Close image');
            const heading=document.createElement('div');heading.className='cell-landscape-dialog-heading';heading.append(title,close);
            const img=document.createElement('img');img.src=url;img.alt=title.textContent;dialog.append(heading,img);document.body.append(dialog);
            dialog.addEventListener('click',event=>{const rect=dialog.getBoundingClientRect();if(event.target===dialog&&(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom))dialog.close();});
            dialog.addEventListener('close',()=>{URL.revokeObjectURL(url);dialog.remove();},{once:true});dialog.showModal();
        }catch(error){view.status.textContent='Could not open the model image.';console.warn(error);}};
        const menu=document.createElement('div');menu.className='cell-landscape-menu';menu.hidden=true;menu.setAttribute('role','menu');document.body.append(menu);
        const hideMenu=()=>{menu.hidden=true;};
        view.hideMenu=hideMenu;
        document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))hideMenu();});
        document.addEventListener('keydown',event=>{if(event.key==='Escape')hideMenu();});
        view.scroller.addEventListener('scroll',hideMenu);
        view.canvas.addEventListener('click',event=>{const box=hit(event);if(!box){hideMenu();return;}
            menu.replaceChildren();
            const title=document.createElement('div');title.className='cell-landscape-menu-title';title.textContent=box.model.title||box.model.name;menu.append(title);
            for(const [label,action] of [['View in Protein Modeller',()=>actions.openModel?.(box.model,pane)],['Select proteins',()=>actions.selectProteins?.(box.model)],['View image',()=>showImage(box)]]){
                const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.textContent=label;
                button.addEventListener('click',async()=>{hideMenu();try{const message=await action();if(message)view.status.textContent=message;}catch(error){view.status.textContent=error.message||'The action failed.';console.warn(error);}});menu.append(button);
            }
            menu.hidden=false;menu.style.left=Math.max(4,Math.min(event.clientX,window.innerWidth-menu.offsetWidth-4))+'px';menu.style.top=Math.max(4,Math.min(event.clientY,window.innerHeight-menu.offsetHeight-4))+'px';menu.querySelector('button')?.focus();
        });
        let resizeTimer;new ResizeObserver(()=>{if(root.style.display==='block'){clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>void render(view),150);}}).observe(view.scroller);
        return view;
    }
    window.StringScapeCellLandscape={
        setActions(value){actions=value;},
        setModels(value){models=value;for(const view of views.values())if(view.root.style.display==='block')void render(view);},
        setVisible(visible,pane='primary'){if(pane==='secondary')document.body.classList.toggle('secondary-cell-landscape-view-active',visible);const view=visible?ensure(pane):views.get(pane);if(!view)return;view.root.style.display=visible?'block':'none';if(visible)void render(view);else {view.generation++;view.hideMenu();}}
    };
})();
