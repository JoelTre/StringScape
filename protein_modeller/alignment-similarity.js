/* Shared BLOSUM62 colour scale for aligned amino-acid substitutions. */
(function(root){
    'use strict';
    function color(score,light=false){
        const t=Number.isFinite(score)?Math.max(0,Math.min(1,(score-1)/3)):0;
        const start=light?[8,127,119]:[0,201,183],end=light?[7,102,156]:[0,160,232];
        return '#'+start.map((value,i)=>Math.round(value+(end[i]-value)*t).toString(16).padStart(2,'0')).join('');
    }
    function nonpositive(score,light=false){
        const t=Number.isFinite(score)?Math.max(0,Math.min(1,(score+4)/4)):0.5;
        const start=light?[139,114,0]:[217,200,41],end=light?[70,117,13]:[126,189,48];
        return '#'+start.map((value,i)=>Math.round(value+(end[i]-value)*t).toString(16).padStart(2,'0')).join('');
    }
    const api={color,nonpositive};
    if(typeof module!=='undefined'&&module.exports)module.exports=api;
    else root.AlignmentSimilarity=api;
})(globalThis);
