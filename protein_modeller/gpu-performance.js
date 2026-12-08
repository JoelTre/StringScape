(function(root){
    'use strict';
    const records=[];
    function start(details){
        const record={...details,startedAt:new Date().toISOString(),status:'Running',gpu:{status:'Not attempted',batches:[]},cpu:null};
        if(records.length>=100)records.shift();records.push(record);return record;
    }
    function report(){
        const timeline=root.BuildTimeline?.state;
        return {version:1,generatedAt:new Date().toISOString(),browser:root.navigator?.userAgent||null,
            secureContext:root.isSecureContext??null,webgpuAvailable:!!root.navigator?.gpu,
            notes:['Times are wall-clock milliseconds, not GPU execution timestamps; GPU batch time includes submission, scheduling and readback.',
                'GPU and CPU runs may have different inputs; timings alone do not establish a speedup. GPU validation is included in total preparation time.',
                'Conflict details include chain, residue and component identifiers. No coordinates, sequences or AI dialogue are included. Measurements cover this page session only.',
                'Clashes are residue-level distance checks; fixed-fixed clashes and locked backbone deviations are reported separately and are not solver convergence counts.',
                'Each conflict stage lists up to 1000 most severe clashes and backbone deviations; presentInitially compares the same node pair with the initial stage.',
                'Checkpoint objective is the sum of squared movable clash overlaps plus four times the sum of squared movable backbone distance errors, in square angstroms.',
                'GPU cross-check comparisons include CPU counts of movable pairs within 0.0001, 0.001 and 0.01 Å of the clash cutoff. A pair probe checks GPU distance classification for up to 5000 pairs within 0.001 Å; it does not test grid visitation or exclude discrepancies outside that window.'],
            preparations:records,timeline:timeline?{startedAtMs:timeline.startedAt,finishedAtMs:timeline.finishedAt,rows:timeline.rows.map(r=>({label:r.label,status:r.status,elapsedMs:r.elapsed+(r.end===null?performance.now()-r.start:0)}))}:null,
            optionalPerformanceRecording:root.AppPerformanceDiagnostics?.started?root.AppPerformanceDiagnostics.report():null};
    }
    function download(){
        const blob=new Blob([JSON.stringify(report(),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
        link.href=url;link.download='stringscape-gpu-performance.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    const api={start,report,download};root.GpuPerformance=api;
    if(typeof module!=='undefined'&&module.exports)module.exports=api;
    document.getElementById('downloadGpuPerformance')?.addEventListener('click',download);
})(typeof globalThis!=='undefined'?globalThis:this);
