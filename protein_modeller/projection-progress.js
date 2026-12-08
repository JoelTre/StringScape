(function(root){
    'use strict';
    // Compare squared clash overlaps and backbone errors together. Keep a hard
    // guard on the worst backbone error and a bound on extra clashes.
    function create(initial,patience=48){
        let best={...initial},bestIteration=0,lastImprovement=0,lastDecision='initial';
        const maxBackbone=initial.maxError+0.005,maxClashes=initial.clashes+Math.max(3,Math.ceil(initial.clashes*.05));let lowestMaxError=initial.maxError;
        return {
            consider(value,iteration){
                if(!Number.isFinite(value.clashes)||!Number.isFinite(value.maxError)||!Number.isFinite(value.objective))lastDecision='invalid metrics';
                else if(value.clashes>maxClashes)lastDecision='clash count limit';
                else if(value.maxError>Math.min(maxBackbone,lowestMaxError+0.05))lastDecision='backbone error limit';
                else if(value.objective>=best.objective-0.0001)lastDecision='objective not improved';
                else {lastDecision='selected';best={...value};lowestMaxError=Math.min(lowestMaxError,value.maxError);bestIteration=iteration;lastImprovement=iteration;return true;}
                return false;
            },
            stalled(iteration,window=patience){return iteration-lastImprovement>=window;},
            resetStall(iteration){lastImprovement=iteration;},
            get best(){return best;},get bestIteration(){return bestIteration;},get lastDecision(){return lastDecision;},
            get maxAllowedBackbone(){return Math.min(maxBackbone,lowestMaxError+0.05);},get maxAllowedClashes(){return maxClashes;}
        };
    }
    const api={create};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ProjectionProgress=api;
})(typeof globalThis!=='undefined'?globalThis:this);
