'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const source=readFileSync(join(__dirname,'../script.js'),'utf8');
const start=source.indexOf('    async function refreshSessionProteinModels()');
const end=source.indexOf('    async function openSessionProteinModel(',start);

test('listing models checks folder entries without loading model files',async()=>{
    const checked=[];
    const model={kind:'directory',async getFileHandle(name){checked.push(name);if(name==='model-title.json')return {async getFile(){return {async text(){return JSON.stringify({title:'ATP synthase'});}};}};return {getFile(){throw Error('Model contents should not be read');}};}};
    const partial={kind:'directory',async getFileHandle(){throw Object.assign(Error('missing'),{name:'NotFoundError'});}};
    const root={async *entries(){yield ['complete',model];yield ['partial',partial];yield ['file',{kind:'file'}];}};
    let renders=0;
    const ctx={openedSessionDirectory:{async getDirectoryHandle(name){assert.equal(name,'Protein_models');return root;}},sessionProteinModels:[],renderOpenFilesList(){renders++;},console};
    const refresh=runInNewContext(source.slice(start,end)+'\nrefreshSessionProteinModels',ctx);
    await refresh();
    assert.deepEqual(Array.from(ctx.sessionProteinModels,x=>x.name),['complete']);
    assert.equal(ctx.sessionProteinModels[0].title,'ATP synthase');
    assert.deepEqual(checked,['result.json','session.json','model-title.json']);
    assert.equal(renders,1);
});
