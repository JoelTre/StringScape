// Wall-clock stage timings; concurrent work may overlap in the timeline.
(function(root){
    const state={startedAt:null,finishedAt:null,pausedAt:null,pausedDuration:0,rows:[],details:[],preparing:false,lastRender:0};
    function reset(preparing=false){root.DeveloperLog?.record(preparing?'Preparing model build':'Starting model build');Object.assign(state,{startedAt:performance.now(),finishedAt:null,pausedAt:null,pausedDuration:0,rows:[],details:[],preparing,lastRender:0});render();}
    function start(label,aggregate=false){
        if(state.startedAt===null)reset();
        if(state.finishedAt!==null)return null;
        let row=aggregate?state.rows.find(item=>item.label===label):null;
        if(row){if(row.end!==null){row.start=performance.now();row.end=null;}row.depth++;row.status='Running';}
        else {row={label,start:performance.now(),end:null,status:'Running',elapsed:0,depth:1};state.rows.push(row);}
        root.DeveloperLog?.record(`Started: ${label}`);render();return row;
    }
    function end(row,status='Done'){if(!row||row.end!==null)return;if(--row.depth>0)return;row.end=performance.now();row.elapsed+=row.end-row.start;row.status=status;root.DeveloperLog?.record(`${status}: ${row.label} (${(row.elapsed/1000).toFixed(2)} s)`);render();}
    function finish(status='Done'){resume();root.DeveloperLog?.record(`Build ${status.toLowerCase()}`);completeCalculations(status);for(const row of state.rows)if(row.end===null){row.depth=1;end(row,status);}state.finishedAt=performance.now();state.preparing=false;render();}
    function pause(){if(state.startedAt===null||state.finishedAt!==null||state.pausedAt!==null)return;state.pausedAt=performance.now();render();}
    function resume(){if(state.pausedAt===null)return;state.pausedDuration+=performance.now()-state.pausedAt;state.pausedAt=null;render();}
    function beginBuild(){if(!state.preparing||state.finishedAt!==null)reset();state.preparing=false;}
    function prepare(){if(!state.preparing||state.finishedAt!==null)reset(true);}
    function render(){
        const host=document.getElementById('buildTimelineRows'),total=document.getElementById('buildTimelineTotal');
        if(!host||!total)return;
        const now=performance.now();state.lastRender=now;
        // Always use seconds, including sub-second stages.
        total.textContent=state.startedAt===null?'—':`${(((state.finishedAt??state.pausedAt??now)-state.startedAt-state.pausedDuration)/1000).toFixed(1)} s`;
        host.replaceChildren();
        if(!state.rows.length){const empty=document.createElement('li');empty.textContent='Stage timings appear when a search or build starts.';host.append(empty);}
        for(const row of state.rows){
            const item=document.createElement('li'),label=document.createElement('span'),value=document.createElement('span');
            label.textContent=row.label;value.textContent=`${((row.elapsed+(row.end===null?now-row.start:0))/1000).toFixed(1)} s · ${row.status}`;
            item.className=row.end===null||row.calculation&&!row.sealed?'build-timeline-running':'';item.append(label,value);host.append(item);
        }
    }
    function wrap(label,fn){return function(...args){
        if(state.startedAt===null||state.finishedAt!==null)return fn.apply(this,args);
        const row=start(typeof label==='function'?label():label,true);
        try{const result=fn.apply(this,args);if(result&&typeof result.then==='function')return result.then(value=>{end(row);return value;},error=>{end(row,'Failed');throw error;});end(row);return result;}
        catch(error){end(row,'Failed');throw error;}
    };}
    const calculationStack=[];
    function recordCalculation(label,duration){
        if(state.startedAt===null||state.finishedAt!==null)return;
        let row=state.rows.find(item=>item.label===label);
        if(!row){root.DeveloperLog?.record(`Calculating: ${label}`);row={label,start:performance.now(),end:performance.now(),status:'Calculating (on demand)',elapsed:0,depth:0,calculation:true,sealed:false};state.rows.push(row);}
        if(row.sealed)return;
        row.elapsed+=Math.max(0,duration);
    }
    function recordDuration(label,duration){
        if(state.startedAt===null||state.finishedAt!==null||!Number.isFinite(duration))return;
        let row=state.rows.find(item=>item.label===label&&item.durationOnly);
        if(!row){row={label,start:performance.now(),end:performance.now(),status:'Done',elapsed:0,depth:0,durationOnly:true};state.rows.push(row);}
        row.elapsed+=Math.max(0,duration);root.DeveloperLog?.record(`${label}: ${(duration/1000).toFixed(3)} s`);render();
    }
    function completeCalculations(status='Done'){
        for(const row of state.rows)if(row.calculation&&!row.sealed){row.sealed=true;row.status=status;row.end=performance.now();}
        render();
    }
    function wrapCalculation(label,fn){return function(...args){
        if(state.startedAt===null||state.finishedAt!==null)return fn.apply(this,args);
        const name=typeof label==='function'?label(...args):label;
        if(!name)return fn.apply(this,args);
        const sample={start:performance.now(),children:0};calculationStack.push(sample);
        try{return fn.apply(this,args);}
        finally{
            const elapsed=performance.now()-sample.start;calculationStack.pop();
            if(calculationStack.length)calculationStack[calculationStack.length-1].children+=elapsed;
            recordCalculation(name,elapsed-sample.children);
        }
    };}
    // Detail samples are independent wall-clock intervals and may overlap.
    function detailStart(group,label,metadata={}){
        if(state.startedAt===null||state.finishedAt!==null)return null;
        return {group,label,metadata,start:performance.now(),details:state.details};
    }
    function detailEnd(sample,status='Done'){
        if(!sample||sample.details!==state.details)return;
        sample.details.push({group:sample.group,label:sample.label,...sample.metadata,status,
            startOffsetMs:sample.start-state.startedAt,durationMs:performance.now()-sample.start});
    }
    function detailDuration(group,label,durationMs,metadata={}){
        if(state.startedAt===null||state.finishedAt!==null||!Number.isFinite(durationMs))return;
        state.details.push({group,label,...metadata,status:metadata.status||'Done',durationMs});
    }
    function detailWrap(group,label,fn){return function(...args){
        const sample=detailStart(group,typeof label==='function'?label(...args):label);
        try{const result=fn.apply(this,args);
            if(result&&typeof result.then==='function')return result.then(value=>{detailEnd(sample);return value;},error=>{detailEnd(sample,'Failed');throw error;});
            detailEnd(sample);return result;
        }catch(error){detailEnd(sample,'Failed');throw error;}
    };}
    function report(){
        const now=performance.now(),end=state.finishedAt??state.pausedAt??now;
        return {version:1,generatedAt:new Date().toISOString(),browser:root.navigator?.userAgent||null,
            secureContext:root.isSecureContext??null,webgpuAvailable:!!root.navigator?.gpu,
            totalElapsedMs:state.startedAt===null?null:end-state.startedAt-state.pausedDuration,
            notes:['Durations are wall-clock milliseconds. Intervals can overlap or contain other intervals; do not add them to obtain total elapsed time.',
                'Worker phase durations are measured inside the worker; input and output delivery include message serialization, scheduling and startup. Long-task durations may overlap this observation window and can include work unrelated to the build.',
                'Reference lock active time includes its measured subphases; yield wait includes browser scheduling and other main-thread work. Install active time excludes the generator call that first enters the install phase.',
                'Loading samples identify structure inputs. No coordinates or sequences are included.',
                'Geometry GPU and CPU backend details are available in the GPU performance report.'],
            stages:state.rows.map(row=>({label:row.label,status:row.status,elapsedMs:row.elapsed+(row.end===null?now-row.start:0)})),
            details:state.details.slice(),gpuPreparations:root.GpuPerformance?.report().preparations??[]};
    }
    function download(){
        const url=URL.createObjectURL(new Blob([JSON.stringify(report(),null,2)],{type:'application/json'}));
        const link=document.createElement('a');link.href=url;link.download='stringscape-build-timeline-stats.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    root.BuildTimeline={state,reset,start,end,finish,pause,resume,beginBuild,prepare,render,wrap,wrapCalculation,recordDuration,completeCalculations,detailStart,detailEnd,detailDuration,detailWrap,report,download};
    document.getElementById('downloadBuildTimelineStats')?.addEventListener?.('click',download);
    setInterval(()=>{if(state.startedAt!==null&&state.finishedAt===null)render();},250);
})(globalThis);
