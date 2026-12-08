(function(root){
    'use strict';
    // Jacobi projection: each invocation owns one output coordinate. Separate
    // dispatches make neighbouring backbone bonds safe to update in parallel.
    const shader=`
struct Params { count:u32, phase:u32, radius:f32, otherRadius:f32, }
@group(0) @binding(0) var<storage,read> positionsIn:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> positionsOut:array<vec4f>;
@group(0) @binding(2) var<storage,read> nodeData:array<vec4f>;
@group(0) @binding(3) var<uniform> p:Params;
fn clashCorrection(i:u32)->vec4f {
 let a=positionsIn[i].xyz; var delta=vec3f(0.0); var count=0.0;
 for(var j=0u;j<p.count;j++){
   if(j==i || (nodeData[i].x==nodeData[j].x && (nodeData[i].w>0.5 || nodeData[j].w>0.5 || j+1u==i || i+1u==j))){continue;}
   var limit=p.radius; if(nodeData[i].w>0.5 || nodeData[j].w>0.5){limit=p.otherRadius;}
   let d=a-positionsIn[j].xyz; let squared=dot(d,d);let cutoff=limit-0.001;
   if(squared<cutoff*cutoff){let len=sqrt(squared);
     var dir=vec3f(1.0,0.0,0.0); if(len>0.000001){dir=d/len;} else if(j>i){dir=-dir;}
     var share=0.5; if(nodeData[j].y>0.5){share=1.0;}
     delta+=dir*(limit-len+0.001)*share; count+=1.0;
   }
 }
 return vec4f(delta,count);
}
fn coupledCorrection(i:u32)->vec3f {
 let a=positionsIn[i].xyz; var force=vec3f(0.0);
 for(var j=0u;j<p.count;j++){
   if(j==i || (nodeData[i].x==nodeData[j].x && (nodeData[i].w>0.5 || nodeData[j].w>0.5 || j+1u==i || i+1u==j))){continue;}
   var limit=p.radius; if(nodeData[j].w>0.5){limit=p.otherRadius;}
   let d=a-positionsIn[j].xyz;let squared=dot(d,d);let cutoff=limit-0.001;
   if(squared<cutoff*cutoff){let len=sqrt(squared);var dir=vec3f(1.0,0.0,0.0);if(len>0.000001){dir=d/len;}else if(j>i){dir=-dir;}force+=2.0*(limit-len)*dir;}
 }
 if(i>0u && nodeData[i-1u].x==nodeData[i].x && nodeData[i-1u].w<0.5){
   let d=positionsIn[i-1u].xyz-a;let len=length(d);var dir=vec3f(-1.0,0.0,0.0);if(len>0.000001){dir=d/len;}
   force+=8.0*(len-nodeData[i-1u].z)*dir;
 }
 if(i+1u<p.count && nodeData[i+1u].x==nodeData[i].x && nodeData[i+1u].w<0.5){
   let d=positionsIn[i+1u].xyz-a;let len=length(d);var dir=vec3f(1.0,0.0,0.0);if(len>0.000001){dir=d/len;}
   force+=8.0*(len-nodeData[i].z)*dir;
 }
 let displacement=force*0.015;let magnitude=length(displacement);
 if(magnitude>0.1){return displacement*(0.1/magnitude);}return displacement;
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u) {
 let i=id.x; if(i>=p.count){return;} let a=positionsIn[i].xyz;
 if(nodeData[i].y>0.5){positionsOut[i]=positionsIn[i];return;}
 var delta=vec3f(0.0);
 if(p.phase<2u){
   var j=i+1u; if(i%2u!=p.phase){if(i==0u){positionsOut[i]=positionsIn[i];return;} j=i-1u;}
   if(j<p.count && nodeData[i].x==nodeData[j].x && nodeData[i].w<0.5 && nodeData[j].w<0.5){
     let d=positionsIn[j].xyz-a; let len=length(d); var dir=vec3f(1.0,0.0,0.0);
     if(len>0.000001){dir=d/len;} else if(j<i){dir=-dir;}
     let desiredLength=nodeData[min(i,j)].z; var share=0.5; if(nodeData[j].y>0.5){share=1.0;}
     delta=dir*(len-desiredLength)*share;
   }
 } else if(p.phase==2u) {
   var correction=vec4f(0.0);
   if(nodeData[i].w>0.5){
     // All members independently calculate the same group translation.
     for(var member=0u;member<p.count;member++){
       if(nodeData[member].x==nodeData[i].x){correction+=clashCorrection(member);}
     }
   }else{correction=clashCorrection(i);}
   if(correction.w>0.0){delta=correction.xyz/max(1.0,correction.w)*0.8;}
 } else if(nodeData[i].w<0.5){delta=coupledCorrection(i);if(p.phase==4u){delta*=2.0;}else if(p.phase==5u){delta*=3.0;}else if(p.phase==6u){delta*=4.0;}else if(p.phase==7u){delta*=5.0;}
 }
 positionsOut[i]=vec4f(a+delta,0.0);
}`;
    // Per-node statistics are reduced in JavaScript after readback. Pair counts
    // are assigned to the lower index; per-node worst overlaps include both ends.
    const geometryShader=`
struct Params { count:u32, phase:u32, radius:f32, otherRadius:f32, }
@group(0) @binding(0) var<storage,read> coordinates:array<vec4f>;
@group(0) @binding(1) var<storage,read> nodeData:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4f>;
@group(0) @binding(3) var<uniform> p:Params;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=p.count){return;}let a=coordinates[i].xyz;
 var movableClashes=0.0;var allClashes=0.0;var overlapSquared=0.0;var worst=0.0;
 for(var j=0u;j<p.count;j++){
  let other=nodeData[i].w>0.5||nodeData[j].w>0.5;
  if(i==j||(nodeData[i].x==nodeData[j].x&&(other||i+1u==j||j+1u==i))){continue;}
  var limit=p.radius;if(other){limit=p.otherRadius;}let d=a-coordinates[j].xyz;let squared=dot(d,d);let cutoff=limit-0.001;
  if(squared<cutoff*cutoff){let overlap=limit-sqrt(squared);worst=max(worst,clamp(overlap/limit,0.0,1.0));
   if(i<j){allClashes+=1.0;if(!(nodeData[i].y==1.0&&nodeData[j].y==1.0)){movableClashes+=1.0;overlapSquared+=overlap*overlap;}}
  }
 }
 var backboneSquared=0.0;var maxError=0.0;var deviations=0.0;
 if(i+1u<p.count&&nodeData[i].x==nodeData[i+1u].x&&nodeData[i].w<0.5&&!(nodeData[i].y==1.0&&nodeData[i+1u].y==1.0)){
  let error=abs(length(coordinates[i+1u].xyz-a)-nodeData[i].z);backboneSquared=error*error;maxError=error;if(error>=0.005){deviations=1.0;}
 }
 results[i*2u]=vec4f(movableClashes,overlapSquared,backboneSquared,maxError);
 results[i*2u+1u]=vec4f(allClashes,worst,deviations,0.0);
}`;

    // Hash buckets hold linked lists of node indices. Cell coordinates are
    // checked after lookup, so hash collisions cannot introduce duplicate or
    // unrelated neighbours. Zero is the empty-list sentinel.
    const spatialHelpers=`
@group(0) @binding(4) var<storage,read_write> gridHeads:array<atomic<u32>>;
@group(0) @binding(5) var<storage,read> gridLinks:array<u32>;
fn cellHash(cell:vec3i)->u32 {
 return ((bitcast<u32>(cell.x)*73856093u)^(bitcast<u32>(cell.y)*19349663u)^(bitcast<u32>(cell.z)*83492791u))&(arrayLength(&gridHeads)-1u);
}
`;
    const gridBuildShader=`
struct Params { count:u32, phase:u32, radius:f32, otherRadius:f32, }
@group(0) @binding(0) var<storage,read> coordinates:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> gridHeads:array<atomic<u32>>;
@group(0) @binding(2) var<storage,read_write> gridLinks:array<u32>;
@group(0) @binding(3) var<uniform> p:Params;
fn cellHash(cell:vec3i)->u32 {
 return ((bitcast<u32>(cell.x)*73856093u)^(bitcast<u32>(cell.y)*19349663u)^(bitcast<u32>(cell.z)*83492791u))&(arrayLength(&gridHeads)-1u);
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=p.count){return;}
 let cell=vec3i(floor(coordinates[i].xyz/max(p.radius,p.otherRadius)));
 let old=atomicExchange(&gridHeads[cellHash(cell)],i+1u);gridLinks[i]=old;
}`;

    // Probe only CPU-identified near-cutoff pairs on the actual GPU positions.
    // This tests distance classification, not whether the hash grid visited a pair.
    const pairProbeShader=`
struct Params { count:u32, phase:u32, radius:f32, otherRadius:f32, }
@group(0) @binding(0) var<storage,read> coordinates:array<vec4f>;
@group(0) @binding(1) var<storage,read> nodeData:array<vec4f>;
@group(0) @binding(2) var<storage,read> pairs:array<vec2u>;
@group(0) @binding(3) var<storage,read_write> results:array<vec2f>;
@group(0) @binding(4) var<uniform> p:Params;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
 let k=id.x;if(k>=arrayLength(&pairs)){return;}let pair=pairs[k];
 var limit=p.radius;if(nodeData[pair.x].w>0.5||nodeData[pair.y].w>0.5){limit=p.otherRadius;}
 let d=coordinates[pair.x].xyz-coordinates[pair.y].xyz;let squared=dot(d,d);let cutoff=limit-0.001;
 var clash=0.0;if(squared<cutoff*cutoff){clash=1.0;}results[k]=vec2f(clash,sqrt(squared));
}`;

    function spatialize(source,positionsName){
        const marker='for(var j=0u;j<p.count;j++){';let at=0,result='';
        while(true){const start=source.indexOf(marker,at);if(start<0){result+=source.slice(at);break;}
            let depth=1,end=start+marker.length;for(;end<source.length&&depth;end++){if(source[end]==='{')depth++;else if(source[end]==='}')depth--;}
            if(depth)throw Error('Invalid neighbour shader');
            const body=source.slice(start+marker.length,end-1);
            result+=source.slice(at,start)+`let baseCell=vec3i(floor(a/max(p.radius,p.otherRadius)));
for(var gx:i32=-1;gx<=1;gx++){for(var gy:i32=-1;gy<=1;gy++){for(var gz:i32=-1;gz<=1;gz++){
 let wanted=baseCell+vec3i(gx,gy,gz);var link=atomicLoad(&gridHeads[cellHash(wanted)]);
 loop {if(link==0u){break;}let j=link-1u;link=gridLinks[j];
 if(any(vec3i(floor(${positionsName}[j].xyz/max(p.radius,p.otherRadius)))!=wanted)){continue;}
 ${body}
}}}}`;
            at=end;
        }
        return spatialHelpers+result;
    }

    function reduceGeometry(values,count){
        let clashes=0,overlapSquared=0,backboneSquared=0,maxError=0,allClashes=0,backboneDeviations=0;
        const scores=new Float32Array(count),bins=new Uint32Array(20);
        for(let i=0;i<count;i++){const k=i*8;clashes+=values[k];overlapSquared+=values[k+1];backboneSquared+=values[k+2];maxError=Math.max(maxError,values[k+3]);
            allClashes+=values[k+4];scores[i]=values[k+5];backboneDeviations+=values[k+6];if(scores[i]>0)bins[Math.min(19,Math.floor(scores[i]*20))]++;}
        return {clashes,overlapSquared,backboneSquared,maxError,backboneDeviations,objective:overlapSquared+4*backboneSquared,distribution:{clashes:allClashes,bins:Array.from(bins),scores}};
    }

    async function prepare(nodes,radius,options={}){
        const metrics=options.metrics||{},attemptStart=performance.now();
        const skip=reason=>{metrics.status='Skipped';metrics.reason=reason;metrics.totalWallMs=performance.now()-attemptStart;return null;};
        if(!root.navigator?.gpu)return skip('WebGPU unavailable');
        if(!nodes.length)return skip('No nodes');
        const useSpatial=nodes.length>8192;
        const blockTypes=new Map();for(const n of nodes){const isOther=n.res.entityType==='other';if(blockTypes.has(n.blockIdx)&&blockTypes.get(n.blockIdx)!==isOther)return skip('Mixed rigid and polymer block');blockTypes.set(n.blockIdx,isOther);}
        metrics.status='Running';
        let device, buffers=[];
        try{
            let adapter;try{adapter=await root.navigator.gpu.requestAdapter({powerPreference:'high-performance'});}catch(_error){adapter=null;}
            if(!adapter)adapter=await root.navigator.gpu.requestAdapter();
            if(!adapter){metrics.status='Fallback';metrics.reason='No WebGPU adapter';return null;}
            if(adapter.info)metrics.adapter={vendor:adapter.info.vendor||null,architecture:adapter.info.architecture||null,device:adapter.info.device||null,description:adapter.info.description||null,isFallbackAdapter:adapter.info.isFallbackAdapter??null};
            device=await adapter.requestDevice();
            const count=nodes.length, size=count*16;
            if(size>device.limits.maxStorageBufferBindingSize || size>device.limits.maxBufferSize){metrics.status='Fallback';metrics.reason='Device buffer limit';return null;}
            if(Math.ceil(count/64)>device.limits.maxComputeWorkgroupsPerDimension){metrics.status='Fallback';metrics.reason='Device dispatch limit';return null;}
            const make=(size,usage)=>{const b=device.createBuffer({size,usage});buffers.push(b);return b;};
            const pos=new Float32Array(count*4), meta=new Float32Array(count*4),blocks=new Map(),rigidBlocks=new Map();
            nodes.forEach((n,i)=>{if(!blocks.has(n.blockIdx))blocks.set(n.blockIdx,blocks.size+1);if(n.res.entityType==='other'){let group=rigidBlocks.get(n.blockIdx);if(!group)rigidBlocks.set(n.blockIdx,group=[]);group.push(i);}});
            // A single locked member anchors its entire rigid block.
            const anchored=new Set();for(const [block,members] of rigidBlocks)if(nodes.some(n=>n.blockIdx===block&&n.locked))anchored.add(block);
            nodes.forEach((n,i)=>{pos.set([n.x,n.y,n.z,0],i*4);meta.set([blocks.get(n.blockIdx),n.locked?1:anchored.has(n.blockIdx)?2:0,n.target,n.res.entityType==='other'?1:0],i*4);});
            const usage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
            const positions=[make(size,usage),make(size,usage)], metadata=make(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
            const readback=make(size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
            device.queue.writeBuffer(positions[0],0,pos);device.queue.writeBuffer(metadata,0,meta);
            let gridHeads=null,gridLinks=null,gridPipeline=null,gridGroups=null;
            if(useSpatial){
                let buckets=1;while(buckets<count*2)buckets*=2;
                if(buckets*4>device.limits.maxStorageBufferBindingSize||buckets*4>device.limits.maxBufferSize){metrics.status='Fallback';metrics.reason='Spatial grid buffer limit';return null;}
                if((device.limits.maxStorageBuffersPerShaderStage??8)<5){metrics.status='Fallback';metrics.reason='Spatial grid storage binding limit';return null;}
                gridHeads=make(buckets*4,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);gridLinks=make(count*4,GPUBufferUsage.STORAGE);
                const gridModule=device.createShaderModule({code:gridBuildShader});
                if(gridModule.getCompilationInfo){const info=await gridModule.getCompilationInfo(),errors=info.messages.filter(m=>m.type==='error');if(errors.length){metrics.shaderMessages=errors.map(m=>({type:m.type,lineNum:m.lineNum,linePos:m.linePos,message:m.message}));throw Error('GPU spatial grid shader compilation failed; see shaderMessages');}}
                gridPipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module:gridModule,entryPoint:'main'}});
                metrics.neighbourSearch='GPU spatial hash grid';metrics.spatialGridBuckets=buckets;
            }else metrics.neighbourSearch='GPU all-pairs';
            const module=device.createShaderModule({code:useSpatial?spatialize(shader,'positionsIn'):shader});
            if(module.getCompilationInfo){
                const info=await module.getCompilationInfo(),messages=info.messages.map(message=>({type:message.type,lineNum:message.lineNum,linePos:message.linePos,message:message.message}));
                if(messages.length)metrics.shaderMessages=messages;
                if(messages.some(message=>message.type==='error'))throw new Error('GPU shader compilation failed; see shaderMessages');
            }
            const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
            let geometryPipeline=null,geometryOutput=null,geometryReadback=null,geometryGroups=null;
            if(size*2<=device.limits.maxStorageBufferBindingSize&&size*2<=device.limits.maxBufferSize){
                try{
                    const geometryModule=device.createShaderModule({code:useSpatial?spatialize(geometryShader,'coordinates'):geometryShader});
                    if(geometryModule.getCompilationInfo){const info=await geometryModule.getCompilationInfo();const errors=info.messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>m.message).join('; '));}
                    geometryPipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module:geometryModule,entryPoint:'main'}});
                    geometryOutput=make(size*2,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);geometryReadback=make(size*2,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
                }catch(error){metrics.geometryValidationFallback=String(error.message||error);geometryPipeline=null;}
            }
            const params=[0,1,2,3,4,5,6,7].map(phase=>{const b=make(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),data=new ArrayBuffer(16),v=new DataView(data);v.setUint32(0,count,true);v.setUint32(4,phase,true);v.setFloat32(8,radius,true);v.setFloat32(12,options.otherRadius??radius*2.2/3.8,true);device.queue.writeBuffer(b,0,data);return b;});
            const gridBindings=useSpatial?[{binding:4,resource:{buffer:gridHeads}},{binding:5,resource:{buffer:gridLinks}}]:[];
            const groups=positions.map((src,index)=>params.map(param=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:src}},{binding:1,resource:{buffer:positions[1-index]}},{binding:2,resource:{buffer:metadata}},{binding:3,resource:{buffer:param}},...gridBindings]})));
            if(geometryPipeline)geometryGroups=positions.map(src=>device.createBindGroup({layout:geometryPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:src}},{binding:1,resource:{buffer:metadata}},{binding:2,resource:{buffer:geometryOutput}},{binding:3,resource:{buffer:params[0]}},...gridBindings]}));
            if(useSpatial)gridGroups=positions.map(src=>device.createBindGroup({layout:gridPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:src}},{binding:1,resource:{buffer:gridHeads}},{binding:2,resource:{buffer:gridLinks}},{binding:3,resource:{buffer:params[0]}}]}));
            let pairProbePipeline=null;
            const inspectPairs=async(probe,position)=>{
                if(!probe.pairs.length)return {status:'complete',differences:[]};
                let input,output,staging,scopeOpen=false;
                try{
                    if(device.pushErrorScope){device.pushErrorScope('validation');scopeOpen=true;}
                    if(!pairProbePipeline){
                        const module=device.createShaderModule({code:pairProbeShader});
                        if(module.getCompilationInfo){const info=await module.getCompilationInfo(),errors=info.messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>m.message).join('; '));}
                        pairProbePipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
                    }
                    const size=probe.pairs.length*8,packed=new Uint32Array(probe.pairs.length*2);
                    probe.pairs.forEach((pair,i)=>{packed[2*i]=pair.i;packed[2*i+1]=pair.j;});
                    input=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
                    output=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
                    staging=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
                    device.queue.writeBuffer(input,0,packed);
                    const group=device.createBindGroup({layout:pairProbePipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:position}},{binding:1,resource:{buffer:metadata}},{binding:2,resource:{buffer:input}},{binding:3,resource:{buffer:output}},{binding:4,resource:{buffer:params[0]}}]});
                    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pairProbePipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(probe.pairs.length/64));pass.end();encoder.copyBufferToBuffer(output,0,staging,0,size);device.queue.submit([encoder.finish()]);
                    await staging.mapAsync(GPUMapMode.READ);const values=new Float32Array(staging.getMappedRange().slice(0));staging.unmap();
                    if(scopeOpen){const error=await device.popErrorScope();scopeOpen=false;if(error)throw Error(error.message);}
                    if(values.length!==probe.pairs.length*2||Array.from(values).some(value=>!Number.isFinite(value)))throw Error('Invalid GPU pair-probe result');
                    for(let i=0;i<probe.pairs.length;i++)if((values[i*2]!==0&&values[i*2]!==1)||values[i*2+1]<0)throw Error('Invalid GPU pair-probe classification');
                    const differences=[];probe.pairs.forEach((pair,i)=>{const gpuClash=values[i*2]===1;if(gpuClash!==pair.cpuClash)differences.push({...pair,gpuClash,gpuDistanceAngstrom:values[i*2+1]});});
                    return {status:'complete',differences};
                }catch(error){return {status:'unavailable',reason:String(error.message||error),differences:[]};}
                finally{if(scopeOpen)await device.popErrorScope();input?.destroy();output?.destroy();staging?.destroy();}
            };
            let current=0,mode='projection',coupledStart=0,iteration=0,stepScale=1,maxStepScale=5,acceptedAtScale=0;const started=performance.now();metrics.setupWallMs=started-attemptStart;
            while(iteration<960){
                if(options.cancelled?.())throw new DOMException('Build superseded','AbortError');
                if(performance.now()-started>(useSpatial?30000:10000)){metrics.status='Fallback';metrics.reason='GPU time budget';return null;}
                const batchStart=performance.now();
                const encoder=device.createCommandEncoder();
                const phases=mode==='projection'?[0,1,0,1,0,1,0,1,2]:[stepScale===5?7:stepScale===4?6:stepScale===3?5:stepScale===2?4:3];
                const batchSize=mode==='projection'?8:24;
                const buildGrid=()=>{encoder.clearBuffer(gridHeads);const pass=encoder.beginComputePass();pass.setPipeline(gridPipeline);pass.setBindGroup(0,gridGroups[current]);pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();};
                for(let step=0;step<batchSize;step++)for(const phase of phases){if(useSpatial&&phase>=2)buildGrid();const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,groups[current][phase]);pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();current=1-current;}
                iteration+=batchSize;
                if(geometryPipeline){if(useSpatial)buildGrid();const pass=encoder.beginComputePass();pass.setPipeline(geometryPipeline);pass.setBindGroup(0,geometryGroups[current]);pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();encoder.copyBufferToBuffer(geometryOutput,0,geometryReadback,0,size*2);}
                encoder.copyBufferToBuffer(positions[current],0,readback,0,size);device.queue.submit([encoder.finish()]);
                await Promise.all([readback.mapAsync(GPUMapMode.READ),...(geometryPipeline?[geometryReadback.mapAsync(GPUMapMode.READ)]:[])]);
                const result=new Float32Array(readback.getMappedRange().slice(0));readback.unmap();
                let gpuGeometry=null;if(geometryPipeline){gpuGeometry=reduceGeometry(new Float32Array(geometryReadback.getMappedRange().slice(0)),count);geometryReadback.unmap();}
                if(options.cancelled?.())throw new DOMException('Build superseded','AbortError');
                const coordinates=new Float64Array(count*3);
                for(let i=0;i<count;i++){coordinates.set(result.subarray(i*4,i*4+3),i*3);if(!Number.isFinite(coordinates[i*3])||!Number.isFinite(coordinates[i*3+1])||!Number.isFinite(coordinates[i*3+2]))throw Error('Invalid GPU coordinates');}
                // Preserve the exact original internal geometry despite float32
                // rounding: every rigid member receives one common translation.
                for(const [block,members] of rigidBlocks){const first=members[0],base=nodes[first],dx=anchored.has(block)?0:coordinates[first*3]-base.x,dy=anchored.has(block)?0:coordinates[first*3+1]-base.y,dz=anchored.has(block)?0:coordinates[first*3+2]-base.z;
                    for(const i of members){coordinates[i*3]=nodes[i].x+dx;coordinates[i*3+1]=nodes[i].y+dy;coordinates[i*3+2]=nodes[i].z+dz;}}
                const validationStart=performance.now(),converged=options.check(coordinates,iteration,mode,gpuGeometry);
                const probe=options.takePairProbe?.();if(probe){const result=await inspectPairs(probe,positions[current]);options.receivePairProbe?.(probe,result);}
                const finished=performance.now();
                const selected=options.candidateSelected?.()??null;
                (metrics.batches||(metrics.batches=[])).push({iteration,phase:mode,step:stepScale>1?'accelerated':'standard',stepScale,selected,batchAndReadbackWallMs:validationStart-batchStart,validationWallMs:finished-validationStart,converged,...metrics.lastValidation});
                delete metrics.lastValidation;
                if(converged){metrics.status='Converged';metrics.iterations=iteration;return {coordinates,iteration};}
                if(stepScale>1&&selected===false){
                    const checkpoint=options.currentCheckpoint?.();
                    if(checkpoint){const packed=new Float32Array(count*4);for(let i=0;i<count;i++)packed.set(checkpoint.subarray(i*3,i*3+3),i*4);device.queue.writeBuffer(positions[current],0,packed);}
                    if(stepScale===5){stepScale=4;maxStepScale=4;metrics.fastestStepRevertedAt=iteration;}
                    else if(stepScale===4){stepScale=3;maxStepScale=3;metrics.largestStepRevertedAt=iteration;}
                    else if(stepScale===3){stepScale=2;maxStepScale=2;metrics.largerStepRevertedAt=iteration;}
                    else{stepScale=1;maxStepScale=1;metrics.accelerationRevertedAt=iteration;}
                    acceptedAtScale=0;
                }
                else if(stepScale>1&&selected===true)acceptedAtScale++;
                if(mode==='projection'&&(options.stalled?.(iteration,mode)||iteration>=192)){
                    mode='coupled';coupledStart=iteration;metrics.coupledStartedAtIteration=iteration;
                    const checkpoint=options.phaseChanged?.(iteration,mode);
                    if(checkpoint){const packed=new Float32Array(count*4);for(let i=0;i<count;i++)packed.set(checkpoint.subarray(i*3,i*3+3),i*4);device.queue.writeBuffer(positions[current],0,packed);}
                }
                else if(mode==='coupled'&&(options.stalled?.(iteration,mode)||iteration-coupledStart>=768)){metrics.status='Fallback';metrics.reason=iteration-coupledStart>=768?'Coupled iteration limit':'Progress stalled';metrics.iterations=iteration;return null;}
                if(mode==='coupled'&&maxStepScale>=2&&stepScale===1&&iteration-coupledStart>=96){stepScale=2;acceptedAtScale=0;metrics.accelerationStartedAt=iteration;}
                else if(mode==='coupled'&&maxStepScale>=3&&stepScale===2&&acceptedAtScale>=2){stepScale=3;acceptedAtScale=0;metrics.largerStepStartedAt=iteration;}
                else if(mode==='coupled'&&maxStepScale>=4&&stepScale===3&&acceptedAtScale>=2){stepScale=4;acceptedAtScale=0;metrics.largestStepStartedAt=iteration;}
                else if(mode==='coupled'&&maxStepScale>=5&&stepScale===4&&acceptedAtScale>=2){stepScale=5;acceptedAtScale=0;metrics.fastestStepStartedAt=iteration;}
            }
            metrics.status='Fallback';metrics.reason='Iteration limit';
            return null;
        }catch(error){metrics.status=error.name==='AbortError'?'Cancelled':'Fallback';metrics.reason=error.name==='AbortError'?'Build superseded':`${error.name}: ${error.message}`;if(error.name==='AbortError')throw error;console.warn('GPU preparation unavailable; using CPU worker.',error);return null;}
        finally{metrics.totalWallMs=performance.now()-attemptStart;for(const buffer of buffers)buffer.destroy();device?.destroy();}
    }
    const api={prepare,reduceGeometry};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GpuPreparation=api;
})(typeof globalThis!=='undefined'?globalThis:this);
