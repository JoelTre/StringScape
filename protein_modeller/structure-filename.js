/* Construct short, portable names for exported structure files. */
(function(root){
    'use strict';
    function part(value){
        let name=String(value||'').trim().split(/\s+/)[0]||'';
        const uniprot=/^(?:sp|tr)\|([^|]+)\|/i.exec(name);
        if(uniprot)name=uniprot[1];
        return name.replace(/\.(?:cif|mmcif|pdb|ent)$/i,'').normalize('NFKD')
            .replace(/[^a-z0-9_-]+/gi,'-').replace(/^[-_]+|[-_]+$/g,'').slice(0,32).replace(/[-_]+$/,'');
    }
    function make({references=[],targets=[],selectionOnly=false,visibleOnly=false}={}){
        const refs=[...new Set(references.map(part).filter(Boolean))],names=[...new Set(targets.map(part).filter(Boolean))];
        const segments=['StringScape',...refs.slice(0,3)];
        if(refs.length>3)segments.push(`${refs.length-3}-more-refs`);
        segments.push(...names.slice(0,3));
        if(names.length>3)segments.push(`${names.length-3}-more-proteins`);
        if(selectionOnly)segments.push('selected');
        if(visibleOnly)segments.push('visible');
        if(segments.length===1)segments.push('model');
        return segments.join('_')+'.cif';
    }
    const api={make};
    if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.StructureFilename=api;
})(globalThis);
