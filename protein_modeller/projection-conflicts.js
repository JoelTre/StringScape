(function(root){
    'use strict';
    // Coordinates are used only while calculating the report and are never exported.
    function analyze(nodes,radius,minRadius,identities=[],baseline=null){
        const limit=1000,keyLimit=100000,otherRadius=radius*2.2/minRadius,reach=Math.max(radius,otherRadius);
        const groups=new Map(),grid=new Map(),clashes=[],backbone=[],clashKeys=new Set(),bondKeys=new Set();
        for(const n of nodes){if(n.res.entityType!=='other')continue;let group=groups.get(n.blockIdx);if(!group)groups.set(n.blockIdx,group={locked:false,size:0});group.locked ||= n.locked;group.size++;}
        for(const n of nodes)if(n.locked&&groups.has(n.blockIdx))groups.get(n.blockIdx).locked=true;
        const movable=n=>!n.locked&&!(n.res.entityType==='other'&&groups.get(n.blockIdx)?.locked);
        const describe=i=>{const n=nodes[i],identity=identities[i]||{},group=groups.get(n.blockIdx);return {index:i,block:n.blockIdx,entityType:n.res.entityType,
            chain:identity.chain??null,residueNumber:identity.residueNumber??null,insertionCode:identity.insertionCode??null,residueName:identity.residueName??null,
            locked:!!n.locked,movable:movable(n),rigidGroup:n.res.entityType==='other',rigidGroupSize:group?.size??null,rigidGroupAnchored:group?.locked??false};};
        const counts={total:0,bothMovable:0,oneFixed:0,bothFixed:0,rigidGroup:0},bondCounts={total:0,bothMovable:0,oneFixed:0,bothFixed:0};
        const addCount=(counter,a,b)=>{counter.total++;counter[movable(a)?(movable(b)?'bothMovable':'oneFixed'):(movable(b)?'oneFixed':'bothFixed')]++;};
        const remember=(set,key)=>{if(set.size<keyLimit)set.add(key);};
        const cellKey=(x,y,z)=>`${x},${y},${z}`;
        for(let i=0;i<nodes.length;i++){
            const a=nodes[i],x=Math.floor(a.x/reach),y=Math.floor(a.y/reach),z=Math.floor(a.z/reach);
            for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(const j of grid.get(cellKey(x+dx,y+dy,z+dz))||[]){
                const b=nodes[j],other=a.res.entityType==='other'||b.res.entityType==='other';
                if(a.blockIdx===b.blockIdx&&(i-j===1||other))continue;
                const threshold=other?otherRadius:radius,distance=Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
                if(distance>=threshold-.001)continue;
                const key=`${j}:${i}`;remember(clashKeys,key);addCount(counts,a,b);if(other)counts.rigidGroup++;
                clashes.push({first:describe(j),second:describe(i),distanceAngstrom:distance,limitAngstrom:threshold,overlapAngstrom:threshold-distance,
                    overlapFraction:(threshold-distance)/threshold,presentInitially:baseline?.clashKeys?(baseline.clashKeys.has(key)?true:baseline.truncated?null:false):null});
                if(clashes.length>=2*limit){clashes.sort((a,b)=>b.overlapAngstrom-a.overlapAngstrom);clashes.length=limit;}
            }
            const key=cellKey(x,y,z);if(!grid.has(key))grid.set(key,[]);grid.get(key).push(i);
        }
        for(let i=0;i+1<nodes.length;i++){
            const a=nodes[i],b=nodes[i+1];if(a.blockIdx!==b.blockIdx||a.res.entityType==='other')continue;
            const distance=Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z),error=distance-a.target;if(Math.abs(error)<.005)continue;
            const key=`${i}:${i+1}`;remember(bondKeys,key);addCount(bondCounts,a,b);
            backbone.push({first:describe(i),second:describe(i+1),distanceAngstrom:distance,targetAngstrom:a.target,signedErrorAngstrom:error,
                absoluteErrorAngstrom:Math.abs(error),presentInitially:baseline?.bondKeys?(baseline.bondKeys.has(key)?true:baseline.truncated?null:false):null});
            if(backbone.length>=2*limit){backbone.sort((a,b)=>b.absoluteErrorAngstrom-a.absoluteErrorAngstrom);backbone.length=limit;}
        }
        clashes.sort((a,b)=>b.overlapAngstrom-a.overlapAngstrom);backbone.sort((a,b)=>b.absoluteErrorAngstrom-a.absoluteErrorAngstrom);
        // A flexible segment between locked anchors cannot satisfy its bonds if
        // the anchors are farther apart than the sum of the target lengths.
        const impossibleSegments=[];let anchoredSegments=0;
        for(let i=0;i<nodes.length;i++){
            const left=nodes[i];if(!left.locked||left.res.entityType==='other')continue;
            let end=i+1;while(end<nodes.length&&nodes[end].blockIdx===left.blockIdx&&!nodes[end].locked&&nodes[end].res.entityType!=='other')end++;
            if(end<=i+1||end>=nodes.length||nodes[end].blockIdx!==left.blockIdx||!nodes[end].locked||nodes[end].res.entityType==='other')continue;
            anchoredSegments++;let available=0;for(let j=i;j<end;j++)available+=nodes[j].target;
            const right=nodes[end],distance=Math.hypot(left.x-right.x,left.y-right.y,left.z-right.z),deficit=distance-available;
            if(deficit>.005)impossibleSegments.push({firstAnchor:describe(i),secondAnchor:describe(end),movableResidues:end-i-1,anchorDistanceAngstrom:distance,availableBackboneLengthAngstrom:available,minimumExcessAngstrom:deficit});
        }
        impossibleSegments.sort((a,b)=>b.minimumExcessAngstrom-a.minimumExcessAngstrom);
        const report={clashes:{counts,reported:Math.min(limit,clashes.length),truncated:counts.total>limit,items:clashes.slice(0,limit)},
            backbone:{counts:bondCounts,reported:Math.min(limit,backbone.length),truncated:bondCounts.total>limit,items:backbone.slice(0,limit)},
            lockedAnchorFeasibility:{anchoredSegments,tooFarApart:impossibleSegments.length,reported:Math.min(limit,impossibleSegments.length),truncated:impossibleSegments.length>limit,items:impossibleSegments.slice(0,limit)},
            baselineComparisonAvailable:!!baseline,baselineKeysTruncated:!!baseline?.truncated};
        return {report,clashKeys,bondKeys,truncated:counts.total>keyLimit||bondCounts.total>keyLimit};
    }
    const api={analyze};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ProjectionConflicts=api;
})(typeof globalThis!=='undefined'?globalThis:this);
