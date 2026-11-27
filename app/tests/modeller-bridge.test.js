'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { join } = require('node:path');
const source = readFileSync(join(__dirname, '../script.js'), 'utf8');
const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

test('reference search works when model-chat tools are unavailable', async () => {
    let searched;
    const frame = {contentWindow:{stringScapeReady:true, StringScapeEmbed:{searchPdb:async query => {searched=query; return [{identifier:'1ABC'}];}}}};
    const context = {document:{querySelector:()=>frame}, modellerToolNames:[], Date, setTimeout, String, Array};
    const execute = runInNewContext(extract('    async function aiModellerTool(', '    async function aiViewStructures(') + '\naiModellerTool', context);
    const result = await execute('Search_RCSB_PDB',{query:'ATP synthase'});
    assert.equal(searched,'ATP synthase');
    assert.equal(result.results[0].identifier,'1ABC');
});

test('current network context overrides stale chat state', () => {
    const prompt = runInNewContext(extract('    function aiGetNetworkPromptContext(', '    function aiLinkRecord(') + '\naiGetNetworkPromptContext()', {nodes:[{},{}],isBuilding:false});
    assert.match(prompt,/current network is built and contains 2 nodes/);
    assert.match(prompt,/supersedes earlier chat messages/);
    assert.match(prompt,/View_structures/);
});

test('model build requires PDB IDs and passes only those IDs to the modeller', async () => {
    let submitted;
    const frame={contentWindow:{stringScapeReady:true,StringScapeEmbed:{submitModel:async args=>{submitted=args;return {status:'success'};}}}};
    const context={document:{querySelector:()=>frame},modellerToolNames:[],Date,setTimeout,String,Array,Object,openProteinModeller(){},syncEmbeddedModellers(){}};
    const execute=runInNewContext(extract('    async function aiModellerTool(', '    async function aiViewStructures(')+'\naiModellerTool',context);
    assert.equal((await execute('Build_protein_model',{})).status,'error');
    assert.equal((await execute('Build_protein_model',{pdb_ids:['5T4O'],general_description:'ATP synthase'})).status,'error');
    assert.equal((await execute('Build_protein_model',{pdb_ids:['invalid']})).status,'error');
    assert.equal((await execute('Build_protein_model',{pdb_ids:['5t4o']})).status,'success');
    assert.deepEqual(Object.keys(submitted),['pdbIds']);
    assert.equal(submitted.pdbIds[0],'5T4O');
});

test('PDB inspection returns sequence lengths without exposing sequences', async () => {
    const original={identifier:'5T4O',mapping:{records:[{chains:['A','B'],sequence:'ACD EF',name:'alpha'},{chains:['C'],sequence:'',name:'unknown'}],notes:['test']}};
    const frame={contentWindow:{stringScapeReady:true,StringScapeEmbed:{inspectPdb:async()=>[original]}}};
    const context={document:{querySelector:()=>frame},modellerToolNames:[],Date,setTimeout,String,Array,Object};
    const execute=runInNewContext(extract('    async function aiModellerTool(', '    async function aiViewStructures(')+'\naiModellerTool',context);
    const result=await execute('Get_PDB_reference_info',{pdb_ids:['5T4O']});
    const records=result.results[0].mapping.records;
    assert.equal(records[0].sequence_length,5);
    assert.equal(records[1].sequence_length,null);
    assert.equal('sequence' in records[0],false);
    assert.equal(records[0].name,'alpha');
    assert.equal(original.mapping.records[0].sequence,'ACD EF');
});
