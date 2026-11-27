'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { webcrypto } = require('node:crypto');
const source = readFileSync(require('node:path').join(__dirname, '../script.js'), 'utf8');
const start = source.indexOf('    function aiDecodeFreeToolMessage(');
const end = source.indexOf('    let aiPersonalReset', start);
assert.ok(start >= 0 && end > start);
const decode = runInNewContext(source.slice(start, end) + '\naiDecodeFreeToolMessage', {crypto:webcrypto});
const tools = ['See_view_options', 'Search_tools'].map(name => ({function:{name}}));

test('interprets the reported toolRequests response as a tool call', () => {
    const content = '{"toolRequests":[{"id":"free_old","type":"function","function":{"name":"See_view_options","arguments":"{}"}}]}';
    const output = decode({role:'assistant', content}, tools);
    assert.equal(output.content, '');
    assert.equal(output.tool_calls.length, 1);
    assert.equal(output.tool_calls[0].function.name, 'See_view_options');
    assert.equal(output.tool_calls[0].function.arguments, '{}');
    assert.notEqual(output.tool_calls[0].id, 'free_old');
});

test('handles the requested format, multiple calls and ordinary answers', () => {
    assert.equal(decode({content:'{"tool":"Search_tools","arguments":{"tool_names":"See_view_options"}}'}, tools).tool_calls[0].function.name, 'Search_tools');
    const multiple = decode({content:'```json\n{"toolRequests":[{"name":"Search_tools","arguments":{}},{"name":"See_view_options","arguments":{}}]}\n```'}, tools);
    assert.equal(multiple.tool_calls.length, 2);
    assert.notEqual(multiple.tool_calls[0].id, multiple.tool_calls[1].id);
    assert.equal(decode({content:'{"answer":"Available views"}'}, tools).content, 'Available views');
    assert.equal(decode({content:'A normal answer'}, tools).content, 'A normal answer');
});

test('does not execute unknown tools or malformed tool arguments', () => {
    for (const content of [
        '{"toolRequests":[{"function":{"name":"Unknown","arguments":"{}"}}]}',
        '{"toolRequests":[{"function":{"name":"See_view_options","arguments":"not json"}}]}',
        '{"tool":"See_view_options","arguments":[]}'
    ]) assert.equal(decode({content}, tools).content, content);
});

test('recovers tool calls with extra closing braces without changing arguments', () => {
    const searchTools = [...tools, {function:{name:'Search_RCSB_PDB'}}];
    const content = '{"tool":"Search_RCSB_PDB","arguments":{"query":"Escherichia coli GroES heptamer structure"}}}';
    const call = decode({content}, searchTools).tool_calls[0];
    assert.equal(call.function.name, 'Search_RCSB_PDB');
    assert.equal(JSON.parse(call.function.arguments).query, 'Escherichia coli GroES heptamer structure');
    const discover = '{"tool":"Search_tools","arguments":{"tool_names":"Search_RCSB_PDB,Get_PDB_reference_info,Build_protein_model"}}}}';
    assert.equal(decode({content:discover}, searchTools).tool_calls[0].function.name, 'Search_tools');
});

test('does not repair incomplete, unlisted, or prose-containing tool requests', () => {
    for (const content of [
        '{"tool":"See_view_options","arguments":{"x":',
        '{"tool":"Unknown","arguments":{}}}',
        '{"tool":"See_view_options","arguments":{}} trailing text',
        '{"answer":"text"}}',
        '{"tool":"See_view_options","arguments":{"x":]}}'
    ]) assert.equal(decode({content}, tools).content, content);
});
