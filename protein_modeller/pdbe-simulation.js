/* PDBe simulation annotations use UniProt coordinates, not PDB numbering. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PdbeSimulation=api;})(globalThis,function(){
    const labels={tail:'membrane lipid acyl-tail interacting residue',head:'membrane lipid head-group interacting residue',solvent:'solvent interacting residue',pore:'pore facing residue'};
    function parse(data,accession,kind){
        const entry=data?.[accession];if(!entry||typeof entry.sequence!=='string'||!Array.isArray(entry.data))throw Error('Unexpected PDBe simulation response');
        const positions=new Map();
        const add=(segment,value)=>{
            const start=segment.startIndex,end=segment.endIndex;
            if(segment.indexType!=='UNIPROT'||!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start||end>entry.sequence.length)return;
            for(let i=start;i<=end;i++){if(!positions.has(i))positions.set(i,new Set());positions.get(i).add(value);}
        };
        if(kind==='rsa')for(const group of entry.data){if(!Array.isArray(group.residues))throw Error('Unexpected PDBe RSA response');for(const segment of group.residues)add(segment,String(group.name||'').toLowerCase());}
        else for(const segment of entry.data){if(!Array.isArray(segment.annotations))throw Error('Unexpected PDBe membrane response');for(const annotation of segment.annotations){const label=String(annotation.label||'').toLowerCase();for(const [key,expected] of Object.entries(labels))if(label===expected||key==='pore'&&label.includes('pore')&&label.includes('facing'))add(segment,key);}}
        return {sequence:entry.sequence.toUpperCase(),positions};
    }
    function at(record,position,letter){if(!record||!(record.positions instanceof Map)||!Number.isInteger(position)||!letter||record.sequence[position-1]!==String(letter).toUpperCase())return null;return record.positions.get(position)||null;}
    function lipidColor(values){if(!values)return '#94a3b8';const head=values.has('head'),tail=values.has('tail');return head&&tail?'#a855f7':head?'#ef4444':tail?'#2563eb':'#94a3b8';}
    return {parse,at,lipidColor};
});
