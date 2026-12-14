/* Definitions and row filtering for residue-variable JSON exports. */
(function(root){
    'use strict';
    const descriptions={
        'chain':'Chain identifier in the displayed model.','chain-random':'Chain identifier; the viewer assigns a random colour per chain.',
        'molecule-type':'Molecule class assigned by the modeller.','protein-id':'Source protein identifier, when known.','uniform':'Uniform-colour grouping.',
        'residue-index':'Zero-based position in the source chain.','pattern-variance':'Pattern deviation assigned to this chain, in Å.',
        'rotational-symmetry':'Deviation from the fitted rotational pattern, in Å.','equivalent-protein-shape':'Deviation from the equivalent-protein shape, in Å.',
        'keyframe-difference':'Distance from the selected keyframe conformation, in Å.','backbone-issues':'Worst adjacent backbone distance deviation, in Å.',
        'steric-clashes':'Maximum fractional steric overlap involving the residue, from 0 to 1.','running-simulation':'Current simulation group status.',
        'residue-speed':'Current residue speed, in Å/s.','ted-domains':'Assigned TED domain, when loaded.','structure-domains':'Structure-derived domain colour identifier.',
        'binding-sites':'Detected binding-site identifier.','binding-site-type':'Molecule-type category of the detected binding site.',
        'pdbe-annotations':'Number of loaded PDBe literature annotations for the residue.','reference-modified':'Whether the model contains a modified residue from the reference structure.','mutations':'Number of loaded UniProt mutation or variant annotations for the residue.',
        'pdbe-sim-rsa':'Loaded simulated solvent accessibility annotations.','pdbe-sim-lipid':'Loaded simulated lipid interaction annotations.',
        'pdbe-sim-solvent':'Loaded simulated solvent interaction annotations.','pdbe-sim-pore':'Loaded simulated pore-facing annotations.',
        'mutation-effect-basic':'Heuristic structural priority for mutation effects, 0–1; not a measured effect.',
        'constraint-confidence':'Mean confidence of incident restraints, 0–1.','spring-strain':'Mean signed compression or stretch of incident springs, as a fraction of target length.',
        'model-confidence':'Model confidence, 0–1, from the app’s reference and AlphaFold evidence; null when unavailable.',
        'local-confidence':'Estimated local structure confidence, 0–1.','placement-2':'Estimated placement confidence at 2 Å, 0–1.',
        'placement-5':'Estimated placement confidence at 5 Å, 0–1.','alpha-pae':'Mean AlphaFold predicted aligned error against represented residues in the same AlphaFold chain, in Å.',
        'plddt':'AlphaFold per-residue pLDDT, 0–100.',
        'membrane-score':'Mean membrane evidence of incident restraints, 0–1.',
        'element':'Elements of the included atoms in this residue, with their atom names.',
        'side-chains':'Names of included protein side-chain atoms.',
        'origin':'Origin colour category: reference PDB is blue; AlphaFold or template AlphaFold is teal when no reference is present; sequence-only residues absent from both template and reference are yellow-green when pseudo-AlphaFolds are used. Reference takes priority when sources overlap. Unknown template mappings are grey. Without pseudo-AlphaFolds, sequence-only fallback residues use teal in the two-colour view.',
        'origin-sources':'Available reference PDB, AlphaFold, template AlphaFold, or sequence-only sources for the residue. Multiple sources can be present even when reference blue takes display priority.',
        'origin-code':'Legacy numeric source blend: reference-only 1, AlphaFold or template-only 2, both interpolated by the model blend. Null for sequence-only residues without reference and for unknown template mappings. This value is not stored in the mmCIF B-factor field.',
        'aligned':'Whether the residue is aligned to the reference.','locked':'Whether the residue is locked to reference coordinates.',
        'alpha-chunks':'AlphaFold alignment chunk identifier, when available.','membrane':'Predicted membrane location category.',
        'membrane-placement':'Membrane placement residue score, 0–1.','charge':'Amino-acid charge category.',
        'hydrophobicity':'Kyte–Doolittle amino-acid hydrophobicity.','accessible-surface-area':'Residue exposure score (unitless, 0–1), estimated from open directions around the C-alpha atom and local packing. Higher values indicate greater exposure.',
        'secondary':'Secondary-structure assignment.','difference':'Distance between reference and model residue positions, in Å.',
        'af-difference':'Distance between AlphaFold and model residue positions, in Å.'
    };
    const features={topological:'topological domains',domain:'domains',transmembrane:'transmembrane regions',intramembrane:'intramembrane regions',
        'active-site':'active sites','binding-site':'binding sites',signal:'signal peptides',transit:'transit peptides',region:'regions',motif:'motifs',
        modified:'modified residues',glycosylation:'glycosylation sites',disulfide:'disulfide bonds'};
    for(const [id,label] of Object.entries(features))descriptions['uniprot-'+id]=`Loaded UniProt ${label} covering this residue.`;
    function build({nodes,entries,values,definitions,selectionOnly,visibleOnly,selected,visible,modelResidue,warnings=[]}){
        const grouped=new Map();let currentBlock=-1,resSeq=0,previous=-1;
        for(const entry of entries){
            const node=nodes[entry.nodeIndex];if(!node)continue;
            if(node.blockIdx!==currentBlock){currentBlock=node.blockIdx;resSeq=0;}
            if(entry.nodeIndex!==previous&&(node.res.entityType!=='other'||resSeq===0))resSeq++;
            previous=entry.nodeIndex;
            if((selectionOnly&&!selected(entry))||(visibleOnly&&!visible(node)))continue;
            if(!grouped.has(entry.nodeIndex))grouped.set(entry.nodeIndex,{node,index:entry.nodeIndex,residueNumber:resSeq,entries:[]});
            grouped.get(entry.nodeIndex).entries.push(entry);
        }
        const residues=[...grouped.values()].map(({node,index,residueNumber,entries:atoms})=>{
            const reference=node.idx1==null?null:node.res.atoms1?.[node.idx1],target=node.idx2==null?null:node.res.atoms2?.[node.idx2],atom=target||reference||{};
            const displayedResidue=modelResidue?.(node)||atom;
            const variables={};for(const [id,column] of Object.entries(values)){
                const value=column?.[index];variables[id]=typeof value==='number'&&!Number.isFinite(value)?null:value??null;
            }
            variables.element=atoms.map(({source})=>({atom:source.atomName||null,element:source.element||null}));
            variables['side-chains']=node.res.entityType==='protein'?atoms.filter(({source})=>!/^(N|CA|C|O|OXT|H|H[123]|HA|HA[23])$/.test(String(source.atomName||'').toUpperCase())).map(({source})=>source.atomName||null):null;
            return {chain:String(node.res.c1||node.res.c2||'A'),residueNumber,sourceResidueNumber:atom.resSeq??null,insertionCode:atom.insertionCode||null,
                residueName:displayedResidue.resName||null,oneLetterCode:displayedResidue.singleChar||null,entityType:node.res.entityType||'protein',sourceId:atom.sourcePdbId||null,variables};
        });
        return {format:'StringScape residue variable values',version:1,
            description:'The mmCIF model was built in the StringScape protein modeller by aligning AlphaFold models onto reference structures from the Protein Data Bank. When a protein has no AlphaFold model, the modeller can attempt to build and use a pseudo-AlphaFold model by aligning its sequence to an AlphaFold structure with a similar sequence.',
            website:'https://stringscape.net/protein_modeller',variables:definitions,
            notes:['Values describe the current model and may be unavailable (null).','Residue numbers match the mmCIF export; sourceResidueNumber refers to the input structure.','Selection only includes a residue if at least one of its atoms is selected; atom lists contain only included atoms.','Predicted confidence and other computed values are estimates, not experimental measurements.'],
            filters:{selectionOnly,visibleOnly},warnings,residues};
    }
    const api={descriptions,build};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ResidueVariableExport=api;
})(globalThis);
