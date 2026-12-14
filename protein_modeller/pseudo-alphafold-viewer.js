/* Build-process details for sequence-derived template models. */
(function (root) {
    'use strict';
    const disposers = new WeakMap();
    const palette={identical:'#0284c7',substitution:'#00c9b7',nonpositive:'#a3c624',unaligned:'#64748b'};
    function fitDistance(points, aspect, fov) {
        const vertical=Math.tan(fov*Math.PI/360),horizontal=vertical*Math.max(aspect,0.01);
        // Include the atom spheres and some breathing room around the projection.
        return Math.max(1,...points.map(point=>point.z + Math.max((Math.abs(point.x)+0.7)*1.15/horizontal,(Math.abs(point.y)+0.7)*1.15/vertical)));
    }
    // Match the main 3D viewer: pitch about the camera's local right axis,
    // then yaw about its updated up axis, with unrestricted rotation.
    function rotateCamera(camera, target, dx, dy, T) {
        camera.updateMatrixWorld();
        const offset=camera.position.clone().sub(target);
        const right=new T.Vector3(),up=new T.Vector3(),forward=new T.Vector3();
        camera.matrixWorld.extractBasis(right,up,forward);
        offset.applyAxisAngle(right,-dy*0.008);
        camera.up.applyAxisAngle(right,-dy*0.008);
        offset.applyAxisAngle(camera.up,-dx*0.008);
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
    }
    function alignedSequences(text) {
        return String(text || '').split('\n').map(line=>line.replace(/^(?:Template|Target)\s+/,''));
    }
    function substitutionScore(a,b) {
        return a&&b&&a!=='-'&&b!=='-'&&a.toUpperCase()!==b.toUpperCase() ? root.AlignmentSimilarity.score(a,b) : null;
    }
    function targetAlignmentScores(text) {
        const [template='',target='']=alignedSequences(text),scores=[];
        for(let i=0;i<target.length;i++)if(target[i]!=='-')scores.push(substitutionScore(template[i],target[i]));
        return scores;
    }
    function alignmentView(text, host) {
        const sequences=alignedSequences(text);
        const wrapper=document.createElement('div');wrapper.className='pseudo-alignment';
        wrapper.setAttribute('aria-label','Sequence alignment: template and target');
        let columns=0;
        function render(width) {
          const nextColumns=Math.max(1,width || 60);
          if(nextColumns===columns)return;
          columns=nextColumns;wrapper.replaceChildren();
          const length=Math.max(sequences[0]?.length||0,sequences[1]?.length||0);
          for(let start=0;start<length;start+=columns)for(let row=0;row<2;row++) {
            const line=document.createElement('div'),label=document.createElement('span'),letters=document.createElement('span');
            line.className='pseudo-alignment-row';label.className='pseudo-alignment-label';label.textContent=row?'Target':'Template';
            const sequence=(sequences[row]||'').slice(start,start+columns),other=(sequences[1-row]||'').slice(start,start+columns);
            let lastClass='',span=null;
            for(let i=0;i<sequence.length;i++) {
                const score=substitutionScore(sequence[i],other[i]);
                const kind=sequence[i]==='-' || !other[i] || other[i]==='-'?'unaligned':score===null?'identical':score>0?'substitution':'nonpositive';
                const key=`${kind}:${score}`;
                if(key!==lastClass){span=document.createElement('span');span.className=`pseudo-residue-${kind}`;if(score!==null){const color=score>0?root.AlignmentSimilarity.color:root.AlignmentSimilarity.nonpositive;span.style.setProperty('--similarity-dark',color(score));span.title=`BLOSUM62 score: ${score}`;}letters.append(span);lastClass=key;}
                span.textContent+=sequence[i];
            }
            line.append(label,letters);wrapper.append(line);
          }
        }
        render(60);
        if(root.ResizeObserver){
            const observer=new root.ResizeObserver(entries=>{
                const width=entries[0]?.contentRect?.width;
                if(!width)return;
                const probe=document.createElement('span');probe.className='pseudo-alignment-probe';probe.textContent='0000000000';wrapper.append(probe);
                const characterWidth=probe.getBoundingClientRect().width/10;probe.remove();
                if(characterWidth>0)render(Math.floor(width/characterWidth)-9);
            });
            observer.observe(wrapper);
            const list=disposers.get(host)||[];list.push(()=>observer.disconnect());disposers.set(host,list);
        }
        return wrapper;
    }
    function clear(host) {
        for (const dispose of disposers.get(host) || []) dispose();
        disposers.set(host, []);
        host.replaceChildren();
    }
    function create(host, name) {
        const card=document.createElement('article'), title=document.createElement('h4'), status=document.createElement('p'), history=document.createElement('ol'), details=document.createElement('details'), summary=document.createElement('summary');
        card.className='pseudo-model-card';title.className='pseudo-model-title';status.className='pseudo-model-status';history.className='pseudo-model-history';
        title.textContent=name;status.setAttribute('role','status');summary.textContent='Template discovery steps';details.className='pseudo-model-steps';details.append(summary,history);card.append(title,status,details);host.append(card);
        const setStatus=text=>{if(text===status.textContent)return;status.textContent=text;const item=document.createElement('li');item.textContent=text;history.append(item);};
        return {
            status:setStatus,
            warning:(text,alignment)=>{
                const p=document.createElement('p');p.className='pseudo-model-warning';p.textContent='Warning: '+text;card.append(p);
                if(alignment){
                    const info=document.createElement('p');info.className='pseudo-model-help';
                    const score=Number.isFinite(alignment.score)?` · Alignment score: ${alignment.score}`:'';
                    info.textContent=`Template ${alignment.accession} (chain ${alignment.c1}) · Identity: ${alignment.identity.toFixed(1)}% · Threshold: ${alignment.threshold}% identity${score}`;
                    card.append(info,alignmentView(`Template ${alignment.align1}\nTarget   ${alignment.align2}`,host));
                }
            },
            model:(file,template)=>{
                setStatus(`Pseudo-AlphaFold model from ${template.accession} (${template.source}); ${file.pseudoAlphaFold.identity.toFixed(1)}% identity.`);
                const confidence=document.createElement('p');confidence.className='pseudo-model-help';confidence.textContent='Confidence values are transferred from the template. Inserted residues have pLDDT 0 and interpolated PAE.';card.append(confidence);
                const key=document.createElement('div');key.className='pseudo-model-key';key.setAttribute('aria-label','Alignment colour key');
                for(const [kind,label] of [['identical','Identical'],['substitution','Positive substitution: lower → higher BLOSUM62 score'],['nonpositive','Non-positive substitution: lower → higher BLOSUM62 score'],['unaligned','Not aligned']]) {const item=document.createElement('span'),dot=document.createElement('span');item.className='pseudo-key-item';dot.className=`pseudo-key-dot pseudo-key-${kind}`;dot.setAttribute('aria-hidden','true');item.append(dot,document.createTextNode(label));key.append(item);}card.append(key);
                card.append(alignmentView(file.pseudoAlphaFold.alignment,host));
                const controls=document.createElement('div'),help=document.createElement('p'),reset=document.createElement('button');controls.className='pseudo-viewer-controls';help.textContent='Drag to rotate · Right-drag or Shift-drag to pan · Scroll to zoom';reset.type='button';reset.textContent='Reset view';reset.className='model-download-button';controls.append(help,reset);card.append(controls);
                const viewport=document.createElement('div');viewport.className='pseudo-model-viewport';viewport.setAttribute('aria-label','Pseudo-AlphaFold model, coloured by sequence alignment');card.append(viewport);
                const atoms=Object.values(file.parsed.chains).flat().filter(atom=>atom.entityType==='protein');
                try {const viewer=makeViewer(viewport,atoms,targetAlignmentScores(file.pseudoAlphaFold.alignment));reset.addEventListener('click',viewer.reset);const list=disposers.get(host)||[];list.push(viewer.dispose);disposers.set(host,list);}
                catch(error){viewport.textContent='3D viewer unavailable: '+error.message;}
            }
        };
    }
    function makeViewer(container,atoms,scores) {
        if(!atoms.length)throw new Error('No model coordinates');
        const T=root.THREE, scene=new T.Scene(), group=new T.Group();scene.add(group);scene.background=new T.Color('#020617');
        const renderer=new T.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(root.devicePixelRatio||1,2));container.append(renderer.domElement);
        scene.add(new T.AmbientLight(0xffffff,.8));const light=new T.DirectionalLight(0xffffff,.8);light.position.set(50,100,50);scene.add(light);
        const points=atoms.map(atom=>new T.Vector3(atom.x,atom.y,atom.z));
        const center=new T.Box3().setFromPoints(points).getCenter(new T.Vector3());let radius=1;
        for(const point of points){point.sub(center);radius=Math.max(radius,point.length()+1);}
        const material=new T.MeshPhongMaterial({color:0xffffff}),geometry=new T.SphereGeometry(.7,10,8), mesh=new T.InstancedMesh(geometry,material,points.length),dummy=new T.Object3D();
        points.forEach((point,i)=>{dummy.position.copy(point);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);mesh.setColorAt(i,new T.Color(palette[atoms[i].pseudoAlignment]||palette.unaligned));});
        mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;group.add(mesh);
        const vertices=[],colours=[],lineIndices=[];
        for(let i=1;i<points.length;i++){if(points[i].distanceTo(points[i-1])>8)continue;for(const j of [i-1,i]){lineIndices.push(j);vertices.push(...points[j].toArray());const c=new T.Color(palette[atoms[j].pseudoAlignment]||palette.unaligned);colours.push(c.r,c.g,c.b);}}
        const lines=new T.BufferGeometry();lines.setAttribute('position',new T.Float32BufferAttribute(vertices,3));lines.setAttribute('color',new T.Float32BufferAttribute(colours,3));
        const lineMaterial=new T.LineBasicMaterial({vertexColors:true});group.add(new T.LineSegments(lines,lineMaterial));
        const camera=new T.PerspectiveCamera(45,1,.1,Math.max(1000,radius*30));let drag=null,initialFitPending=true;
        const target=new T.Vector3();camera.position.set(0,0,radius*3.5);camera.lookAt(target);
        function fitView(){camera.position.set(0,0,fitDistance(points,camera.aspect,camera.fov));camera.lookAt(target);}
        function draw(){renderer.render(scene,camera);}
        function updateTheme(){
            const light=document.body.classList.contains('light-mode'),colours=palette;
            scene.background=new T.Color(light?'#f8fafc':'#020617');
            const residueColor=i=>atoms[i].pseudoAlignment==='substitution'?(scores[i]>0?root.AlignmentSimilarity.color(scores[i]):Number.isFinite(scores[i])?root.AlignmentSimilarity.nonpositive(scores[i]):colours.identical):(colours[atoms[i].pseudoAlignment]||colours.unaligned);
            atoms.forEach((_atom,i)=>mesh.setColorAt(i,new T.Color(residueColor(i))));
            if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
            const attribute=lines.getAttribute('color');
            lineIndices.forEach((index,i)=>{const color=new T.Color(residueColor(index));attribute.setXYZ(i,color.r,color.g,color.b);});
            attribute.needsUpdate=true;draw();
        }
        const themeObserver=new MutationObserver(updateTheme);themeObserver.observe(document.body,{attributes:true,attributeFilter:['class']});updateTheme();
        const observer=new ResizeObserver(()=>{const w=container.clientWidth,h=container.clientHeight;if(!w||!h)return;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();if(initialFitPending){fitView();initialFitPending=false;}draw();});observer.observe(container);
        const canvas=renderer.domElement;canvas.style.cssText='touch-action:none;cursor:grab';
        canvas.addEventListener('contextmenu',event=>event.preventDefault());
        canvas.addEventListener('pointerdown',event=>{if(event.button!==0&&event.button!==2)return;drag={x:event.clientX,y:event.clientY,pan:event.button===2||event.shiftKey};canvas.setPointerCapture(event.pointerId);});
        canvas.addEventListener('pointermove',event=>{
            if(!drag)return;const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
            if(drag.pan){
                camera.updateMatrixWorld();const depth=camera.position.distanceTo(target),projection=camera.projectionMatrix.elements;
                const right=new T.Vector3().setFromMatrixColumn(camera.matrixWorld,0),up=new T.Vector3().setFromMatrixColumn(camera.matrixWorld,1);
                const shift=right.multiplyScalar(-dx*2*depth/(projection[0]*Math.max(1,canvas.clientWidth))).addScaledVector(up,dy*2*depth/(projection[5]*Math.max(1,canvas.clientHeight)));
                camera.position.add(shift);target.add(shift);camera.updateMatrixWorld();
            }else rotateCamera(camera,target,dx,dy,T);
            drag.x=event.clientX;drag.y=event.clientY;draw();
        });
        canvas.addEventListener('pointerup',()=>{drag=null;});canvas.addEventListener('pointercancel',()=>{drag=null;});
        canvas.addEventListener('wheel',event=>{
            event.preventDefault();camera.updateMatrixWorld();
            const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
            const pointer=new T.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2);
            const direction=camera.getWorldDirection(new T.Vector3()),plane=new T.Plane().setFromNormalAndCoplanarPoint(direction,target);
            const ray=new T.Raycaster(),before=new T.Vector3(),after=new T.Vector3();
            ray.setFromCamera(pointer,camera);if(!ray.ray.intersectPlane(plane,before))return;
            const offset=camera.position.clone().sub(target),distance=offset.length();
            const scrollPixels=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?canvas.clientHeight:1);
            const next=Math.max(10,Math.min(5000,distance*Math.exp(Math.max(-1,Math.min(1,scrollPixels*.00075)))));
            if(next===distance)return;offset.setLength(next);camera.position.copy(target).add(offset);
            camera.far=Math.max(camera.far,next*2);camera.updateProjectionMatrix();camera.updateMatrixWorld();
            ray.setFromCamera(pointer,camera);if(ray.ray.intersectPlane(plane,after)){const shift=before.sub(after);camera.position.add(shift);target.add(shift);}
            camera.lookAt(target);camera.updateMatrixWorld();draw();
        },{passive:false});
        return {reset:()=>{target.set(0,0,0);camera.up.set(0,1,0);fitView();draw();},dispose:()=>{observer.disconnect();themeObserver.disconnect();geometry.dispose();material.dispose();lines.dispose();lineMaterial.dispose();renderer.dispose();}};
    }
    root.PseudoAlphaFoldViewer={clear,create};
})(globalThis);
