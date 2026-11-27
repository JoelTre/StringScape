'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const source=readFileSync(join(__dirname,'../../protein_modeller/complex-ai.js'),'utf8');
const start=source.indexOf('    let titleController=null'),end=source.indexOf('    function renderOverviewMarkdown(',start);

test('embedded title request is shared and does not generate an overview',async()=>{
    let resolveTitle,calls=0,resets=0;const title={textContent:'About this protein complex'};
    const ctx={AbortController,URLSearchParams,location:{search:'?stringscape=1'},generation:1,el:()=>title,reset(){resets++;},console,
        window:{isComplexAiOverviewReady:()=>true,getComplexAiContext:()=>({generation:1,references:[{pdbId:'5T4O',title:'ATP synthase'}]}),ModellerAI:{connected:()=>true,streamComplex:()=>{calls++;return new Promise(resolve=>{resolveTitle=resolve;});}}}};
    runInNewContext(source.slice(start,end),ctx);
    const one=ctx.window.ensureEmbeddedComplexTitle(),two=ctx.window.ensureEmbeddedComplexTitle();
    assert.equal(calls,1);resolveTitle({text:'ATP synthase'});
    assert.equal(await one,'ATP synthase');assert.equal(await two,'ATP synthase');
    assert.equal(title.textContent,'ATP synthase');assert.equal(resets,0);
});
