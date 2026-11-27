'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const source=readFileSync(join(__dirname,'../../protein_modeller/modeller-ai.js'),'utf8');
const start=source.indexOf('    async function searchReferences('),end=source.indexOf('    async function assignReferenceGroups(',start);

test('literature candidates require inspected PDB metadata and species eligibility',async()=>{
    const replies=[
        {tool:'Find_PDBs_for_PubMed',pmid:'123'},
        {pdbIds:['1ABC'],reason:'premature'},
        {tool:'View_info_for_PDB_IDs',pdbIds:['1ABC']},
        {pdbIds:['1ABC'],reason:'inspected'},
    ];
    const requests=[];
    const context={referencePrompt:x=>x,window:{ComplexPubMed:{tool:{},search:async()=>({papers:[]})}},
        streamComplex:async opts=>{requests.push(opts.messages.map(m=>m.content));return {toolsUnavailable:true,text:JSON.stringify(replies.shift()),calls:[]};},
        JSON,Set,String,Array,Error};
    const search=runInNewContext(source.slice(start,end)+'\nsearchReferences',context);
    const result=await search({query:'complex',sequences:[],searchTaxon:'511145',signal:{aborted:false},
        searchPdb:async()=>[],lookupPubmedPdb:async()=>({pmid:'123',pdb_ids:['1ABC']}),
        viewPdbIds:async ids=>ids.map(identifier=>({identifier,mapping:{records:[{name:'protein'}]}}))});
    assert.equal(result.pdbIds[0],'1ABC');
    assert.equal(result.reason,'inspected');
    assert.match(JSON.stringify(requests[2]),/valid decision JSON/);
    assert.match(JSON.stringify(requests[0]),/511145/);
});

test('main chat retains pending and loading tool statuses',()=>{
    const app=readFileSync(join(__dirname,'../script.js'),'utf8');
    const start=app.indexOf('    function aiNormalizeToolResponse('),end=app.indexOf('    async function aiExecuteToolCall(',start);
    const normalize=runInNewContext(app.slice(start,end)+'\naiNormalizeToolResponse',{});
    assert.equal(normalize('build',{status:'pending',message:'waiting'}).status,'pending');
    assert.equal(normalize('structures',{status:'loading'}).status,'loading');
});
