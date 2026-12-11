(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MoleculeTypes=api;})(globalThis,function(){
 const styles={protein:['Proteins','#38bdf8'],dna:['DNA','#a78bfa'],rna:['RNA','#f472b6'],nucleic:['Nucleic acid (unknown)','#c084fc'],atp:['ATP','#f59e0b'],adp:['ADP','#f97316'],water:['Water','#60a5fa'],ion:['Ions','#4ade80'],ligand:['Other ligands','#e879f9']};
 const ions=new Set(['LI','NA','K','RB','CS','MG','CA','SR','BA','MN','FE','CO','NI','CU','ZN','CD','HG','CL','BR','IOD','F']);
 function classify(res,atom){
  if(res?.entityType==='protein')return 'protein';
  const atoms=res?.atoms2?.length?res.atoms2:res?.atoms1||[];
  if(res?.entityType==='nucleotide'){
   const names=atoms.map(a=>String(a.resName||'').toUpperCase());
   const dna=names.some(n=>/^(D[ACGTUI]|THY)$/.test(n));
   const rna=names.some(n=>/^(A|C|G|U|I|ADE|CYT|GUA|URA)$/.test(n));
   return dna&&!rna?'dna':rna&&!dna?'rna':'nucleic';
  }
  const name=String(atom?.resName||atoms[0]?.resName||'').toUpperCase();
  if(['HOH','WAT','H2O','DOD'].includes(name))return 'water';
  if(name==='ATP')return 'atp';if(name==='ADP')return 'adp';if(ions.has(name))return 'ion';return 'ligand';
 }
 return {styles,classify};
});
