/* A lightweight, non-simulation reference preview for browsers without WebGL. */
(function (root) {
    'use strict';
    function project(chains, yaw, pitch, width, height) {
        const points = [];
        const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
        Object.entries(chains || {}).forEach(([chain, atoms], chainIndex) => {
            (atoms || []).forEach((atom, index) => {
                if (![atom.x, atom.y, atom.z].every(Number.isFinite)) return;
                const x = atom.x * cy + atom.z * sy;
                const z = -atom.x * sy + atom.z * cy;
                points.push({ x, y: atom.y * cp - z * sp, chain, chainIndex, index, atom });
            });
        });
        if (!points.length) return points;
        const xs = points.map(p => p.x), ys = points.map(p => p.y);
        let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
        for (let i=0;i<points.length;i++) { minX=Math.min(minX,xs[i]);maxX=Math.max(maxX,xs[i]);minY=Math.min(minY,ys[i]);maxY=Math.max(maxY,ys[i]); }
        const scale = Math.min(Math.max(1,width-40)/Math.max(1,maxX-minX), Math.max(1,height-40)/Math.max(1,maxY-minY));
        return points.map(p => ({ ...p, x: width/2+(p.x-(minX+maxX)/2)*scale, y: height/2-(p.y-(minY+maxY)/2)*scale }));
    }
    function draw(ctx, chains, yaw, pitch, width, height) {
        ctx.clearRect(0,0,width,height);
        const points=project(chains,yaw,pitch,width,height);
        let previous=null;
        for (const point of points) {
            ctx.strokeStyle=`hsl(${(point.chainIndex*137.508)%360} 75% 65%)`;
            ctx.fillStyle=ctx.strokeStyle;
            if (previous && previous.chain===point.chain && previous.index+1===point.index && previous.atom.entityType!=='other' && point.atom.entityType!=='other' && Math.hypot(previous.atom.x-point.atom.x, previous.atom.y-point.atom.y, previous.atom.z-point.atom.z)<=8) {
                ctx.beginPath();ctx.moveTo(previous.x,previous.y);ctx.lineTo(point.x,point.y);ctx.stroke();
            }
            ctx.beginPath();ctx.arc(point.x,point.y,1.5,0,Math.PI*2);ctx.fill();
            previous=point;
        }
        return points.length;
    }
    function draft(results, referenceChains, targetChains) {
        const chains={}, rows=[];
        let count=0,referenceOnly=0;
        const token=value=>{
            const text=String(value ?? '?').replace(/[\r\n]/g,' ');
            if (/^[A-Za-z0-9_+.-]+$/.test(text) && !/^(?:data_|loop_|save_|stop_|global_)/i.test(text)) return text;
            if (!text.includes("'")) return "'"+text+"'";
            if (!text.includes('"')) return '"'+text+'"';
            throw new Error('Structure contains a value that cannot be represented in this export.');
        };
        for (const result of results || []) {
            if (!result.referenceOnly && (!result.isEquivalent || !result.c2)) continue;
            const source=result.referenceOnly ? referenceChains[result.c1] : targetChains[result.c2];
            if (!source) throw new Error('Missing source chain for '+result.c1);
            const coords=result.initialCoordinates, fit=result.modellingFit;
            if (!coords || coords.length!==source.length*3 || !fit?.R || !fit?.t) throw new Error('Incomplete aligned coordinates for '+result.c1);
            if(result.referenceOnly)referenceOnly++;
            if(Object.hasOwn(chains,result.c1))throw new Error('Duplicate output chain '+result.c1);
            const chain=[];
            for(let i=0;i<source.length;i++) {
                const atom=source[i], x=coords[3*i], y=coords[3*i+1], z=coords[3*i+2];
                if(![x,y,z].every(Number.isFinite))throw new Error('Invalid aligned coordinates for '+result.c1);
                chain.push({x,y,z,entityType:atom.entityType});count++;
                const atoms=atom.sourceAtoms?.length ? atom.sourceAtoms : [atom];
                for(const sourceAtom of atoms) {
                    const R=fit.R,t=fit.t;
                    const point=[0,1,2].map(axis=>R[axis][0]*sourceAtom.x+R[axis][1]*sourceAtom.y+R[axis][2]*sourceAtom.z+t[axis]);
                    if(!point.every(Number.isFinite))throw new Error('Invalid source atom coordinates for '+result.c1);
                    rows.push([sourceAtom.groupPdb==='HETATM'?'HETATM':'ATOM',rows.length+1,sourceAtom.element||'C',sourceAtom.atomName||'CA',atom.resName||'UNK',result.c1,i+1,...point.map(v=>v.toFixed(3)),Number.isFinite(sourceAtom.occupancy)?sourceAtom.occupancy:1]);
                }
            }
            chains[result.c1]=chain;
        }
        const headers=['group_PDB','id','type_symbol','label_atom_id','label_comp_id','label_asym_id','label_seq_id','Cartn_x','Cartn_y','Cartn_z','occupancy'];
        const cif='data_unrefined_sequence_matched_draft\n#\nloop_\n'+headers.map(h=>'_atom_site.'+h).join('\n')+'\n'+rows.map(row=>row.map(token).join(' ')).join('\n')+'\n#\n';
        return {chains,count,referenceOnly,cif};
    }
    root.CanvasReferencePreview = { project, draw, draft };
    if (typeof module !== 'undefined') module.exports = root.CanvasReferencePreview;
})(typeof globalThis !== 'undefined' ? globalThis : this);
