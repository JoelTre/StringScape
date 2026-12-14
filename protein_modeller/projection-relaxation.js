(function(root){
    'use strict';
    // Damped gradient descent on coupled residue overlaps and backbone lengths.
    // Non-protein groups stay fixed in this pass; the existing solver moves them.
    // This function is serialized into the preparation worker.
    function optimize(nodes,radius,minRadius,options={}){
        const start=performance.now(),maxIterations=options.maxIterations??80,timeLimit=options.timeLimitMs??1000;
        const reach=Math.max(radius,radius*2.2/minRadius),otherRadius=radius*2.2/minRadius;
        const original=nodes.map(n=>({x:n.x,y:n.y,z:n.z})),movable=n=>!n.locked&&n.res.entityType!=='other';
        const evaluate=(gradient)=>{
            const forces=gradient?Array.from(nodes,()=>[0,0,0]):null,grid=new Map();let clashes=0,overlapSquared=0,backboneSquared=0,maxError=0;
            const add=(i,x,y,z)=>{if(gradient&&movable(nodes[i])){forces[i][0]+=x;forces[i][1]+=y;forces[i][2]+=z;}};
            const key=(x,y,z)=>`${x},${y},${z}`;
            for(let i=0;i<nodes.length;i++){
                const a=nodes[i],x=Math.floor(a.x/reach),y=Math.floor(a.y/reach),z=Math.floor(a.z/reach);
                for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(const j of grid.get(key(x+dx,y+dy,z+dz))||[]){
                    const b=nodes[j],other=a.res.entityType==='other'||b.res.entityType==='other';
                    if((a.locked&&b.locked)||(a.blockIdx===b.blockIdx&&(i-j===1||other)))continue;
                    const limit=other?otherRadius:radius,vx=a.x-b.x,vy=a.y-b.y,vz=a.z-b.z,d=Math.hypot(vx,vy,vz);
                    if(d>=limit-.001)continue;const overlap=limit-d;clashes++;overlapSquared+=overlap*overlap;
                    const scale=2*overlap/(d||1),fx=d>1e-9?vx*scale:2*overlap,fy=vy*scale,fz=vz*scale;add(i,fx,fy,fz);add(j,-fx,-fy,-fz);
                }
                const cell=key(x,y,z);if(!grid.has(cell))grid.set(cell,[]);grid.get(cell).push(i);
            }
            for(let i=0;i+1<nodes.length;i++){
                const a=nodes[i],b=nodes[i+1];if(a.blockIdx!==b.blockIdx||a.res.entityType==='other'||(a.locked&&b.locked))continue;
                const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,d=Math.hypot(dx,dy,dz),error=d-a.target;backboneSquared+=error*error;maxError=Math.max(maxError,Math.abs(error));
                const scale=8*error/(d||1),fx=d>1e-9?dx*scale:8*error,fy=dy*scale,fz=dz*scale;add(i,fx,fy,fz);add(i+1,-fx,-fy,-fz);
            }
            return {clashes,overlapSquared,backboneSquared,maxError,objective:overlapSquared+4*backboneSquared,forces};
        };
        const initial=evaluate(false);let current=initial,iterations=0,reason='Iteration limit';
        const maxError=initial.maxError+0.005,maxClashes=initial.clashes+Math.max(3,Math.ceil(initial.clashes*.05));
        for(let step=0;step<maxIterations;step++){
            if(performance.now()-start>timeLimit){reason='Time limit';break;}
            const state=evaluate(true);let maxForce=0;for(const f of state.forces)maxForce=Math.max(maxForce,Math.hypot(...f));
            if(maxForce<1e-8){reason='No movable gradient';break;}
            const before=nodes.map(n=>[n.x,n.y,n.z]);let scale=Math.min(.03,.2/maxForce),accepted=false;
            for(let attempt=0;attempt<10;attempt++){
                for(let i=0;i<nodes.length;i++)if(movable(nodes[i])){const f=state.forces[i];nodes[i].x=before[i][0]+scale*f[0];nodes[i].y=before[i][1]+scale*f[1];nodes[i].z=before[i][2]+scale*f[2];}
                const next=evaluate(false);
                if(next.objective<current.objective-1e-6&&next.maxError<=maxError&&next.clashes<=maxClashes){current=next;accepted=true;break;}
                scale*=.5;
            }
            if(!accepted){for(let i=0;i<nodes.length;i++){nodes[i].x=before[i][0];nodes[i].y=before[i][1];nodes[i].z=before[i][2];}reason='No improving step';break;}
            iterations++;
        }
        return {iterations,reason,wallMs:performance.now()-start,initial,current,changed:iterations>0,
            maxDisplacementAngstrom:nodes.reduce((m,n,i)=>Math.max(m,Math.hypot(n.x-original[i].x,n.y-original[i].y,n.z-original[i].z)),0)};
    }
    // Resolve incompatible fixed C-alpha anchors, spreading corrections into
    // neighbouring residues only when a correction makes their bond invalid.
    function releaseBackboneConflicts(nodes,targetAt){
        const valid=i=>i>=0&&i+1<nodes.length&&nodes[i].blockIdx===nodes[i+1].blockIdx&&nodes[i].res.entityType==='protein'&&nodes[i+1].res.entityType==='protein';
        const error=i=>Math.hypot(nodes[i+1].x-nodes[i].x,nodes[i+1].y-nodes[i].y,nodes[i+1].z-nodes[i].z)-targetAt(i);
        // Preserve short C-alpha separations observed in reference structures
        // as well as ordinary variation around 3.8 Å.
        const invalid=e=>e < -1.1 || e > .2;
        const queue=[],queued=new Set(),affected=new Set();
        const enqueue=i=>{if(valid(i)&&!queued.has(i)){queued.add(i);queue.push(i);}};
        for(let i=0;i+1<nodes.length;i++)if(valid(i)&&nodes[i].referenceLockTarget&&nodes[i+1].referenceLockTarget&&invalid(error(i)))enqueue(i);
        let cursor=0,steps=0;const maxSteps=Math.max(100000,nodes.length*2000);
        while(cursor<queue.length&&steps++<maxSteps){
            const i=queue[cursor++];queued.delete(i);const a=nodes[i],b=nodes[i+1],e=error(i);
            if(cursor>4096&&cursor*2>queue.length){queue.splice(0,cursor);cursor=0;}
            if(!invalid(e))continue;
            const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,d=Math.hypot(dx,dy,dz),scale=e/(2*(d||1));
            for(const n of [a,b]){n.referenceLockTarget=null;n.referenceLockAtoms=null;}
            affected.add(i);affected.add(i+1);
            const x=d?dx*scale:e/2,y=dy*scale,z=dz*scale;
            a.x+=x;a.y+=y;a.z+=z;b.x-=x;b.y-=y;b.z-=z;
            enqueue(i-1);enqueue(i+1);
        }
        return {released:affected.size,converged:cursor===queue.length};
    }
    const api={optimize,releaseBackboneConflicts};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ProjectionRelaxation=api;
})(typeof globalThis!=='undefined'?globalThis:this);
