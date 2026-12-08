(function(root){
    'use strict';
    function compare(gpu,cpu,iteration){
        const fields=['clashes','maxError','overlapSquared','backboneSquared'];
        const limits={clashes:1,maxError:.0002,overlapSquared:.01,backboneSquared:.01};
        const values={},differences={},failed=[];
        for(const field of fields){
            const g=gpu[field],c=cpu[field];values[field]={gpu:g,cpu:c};
            differences[field]=Number.isFinite(g)&&Number.isFinite(c)?g-c:null;
            if(differences[field]===null||Math.abs(differences[field])>limits[field])failed.push(field);
        }
        // The count allowance is only meaningful if a pair is close enough to
        // the cutoff to plausibly account for it; it never relaxes other limits.
        if(differences.clashes!==null&&differences.clashes!==0&&Math.abs(differences.clashes)<=1&&
            (cpu.nearClashThreshold?.within001Angstrom??0)<Math.abs(differences.clashes))failed.push('clashesNotNearCutoff');
        return {iteration,passed:failed.length===0,failed,values,differences,limits,nearClashThreshold:cpu.nearClashThreshold??null};
    }
    function explainCountDifference(expected,probe,result){
        const explained=(result.differences||[]).reduce((sum,item)=>sum+(item.gpuClash?1:0)-(item.cpuClash?1:0),0);
        return {explained,acceptable:result.status==='complete'&&!probe.truncated&&explained===expected&&(result.differences||[]).length===Math.abs(expected)};
    }
    const api={compare,explainCountDifference};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GeometryCrosscheck=api;
})(typeof globalThis!=='undefined'?globalThis:this);
