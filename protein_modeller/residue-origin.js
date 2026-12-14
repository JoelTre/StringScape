/* Source categories for the origin display and residue-variable export. */
(function(root){
    'use strict';
    const colors={reference:'#3498db',alphaFold:'#2eccbf',sequence:'#b3c935'};
    function targetKind(atom,files){
        if(!atom)return null;
        const file=(Number.isInteger(atom.fileIndex)?(files||[]).find(item=>item.fileIndex===atom.fileIndex):null)||
            (files||[]).find(item=>item.pdbId===atom.sourcePdbId);
        const pseudo=file?.pseudoAlphaFold && !file.pseudoAlphaFold.identical;
        if(pseudo || atom.pseudoAlignment){
            if(atom.pseudoAlignment==='unaligned')return 'sequence';
            if(atom.pseudoAlignment==='identical'||atom.pseudoAlignment==='substitution')return 'template';
            const position=Number(atom.afResSeq??atom.resSeq)-1,mapping=file?.pseudoAlphaFold?.mapping;
            if(Array.isArray(mapping)&&Number.isInteger(position)&&position>=0&&position<mapping.length)
                return mapping[position]==null?'sequence':'template';
            return 'unknown';
        }
        return atom.sequenceOnly?'sequence':'alphafold';
    }
    function describe({reference,atom,files,pseudoInModel,referenceOnly=false}){
        const kind=referenceOnly?null:targetKind(atom,files);
        const sequenceOnly=kind==='sequence'&&!reference;
        const displayed=reference?'Reference PDB':kind==='template'?'Template AlphaFold':kind==='sequence'?(pseudoInModel?'Sequence-only':'Sequence-only (two-colour fallback)'):kind==='alphafold'?'AlphaFold':kind==='unknown'?'Unknown template mapping':null;
        const sources=[];if(reference)sources.push('Reference PDB');
        if(kind==='template')sources.push('Template AlphaFold');else if(kind==='alphafold')sources.push('AlphaFold');else if(sequenceOnly)sources.push('Sequence-only');else if(kind==='unknown')sources.push('Unknown template mapping');
        return {kind,displayed,sources,sequenceOnly};
    }
    function color(origin,referenceVisible,pseudoInModel){
        if(referenceVisible)return colors.reference;
        if(origin.kind==='sequence'&&origin.sequenceOnly&&pseudoInModel)return colors.sequence;
        return origin.kind==='unknown'?'#64748b':colors.alphaFold;
    }
    function legacyCode(origin,alpha){
        if(origin.kind==='unknown')return null;
        const reference=origin.sources.includes('Reference PDB'),predicted=origin.kind==='template'||origin.kind==='alphafold';
        return reference?(predicted?(1-alpha)+alpha*2:1):predicted?2:null;
    }
    const api={colors,targetKind,describe,color,legacyCode};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ResidueOrigin=api;
})(globalThis);
