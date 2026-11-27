'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const source = readFileSync(require('node:path').join(__dirname, '../script.js'), 'utf8');
const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const indicator = { style: { setProperty(key, value) { this[key] = value; } }, classList: { toggle(key, value) { this[key] = value; } }, dataset: {}, setAttribute(key, value) { this[key] = value; } };
const context = { document: { getElementById: () => indicator }, aiContextWindowSize: null, aiContextUsageTokens: null };
runInNewContext(extract('    function aiGetModelContextWindow(', '    async function aiFetchAvailableModels(') + extract('    function aiUpdateContextUsage(', '    function aiHandleServerErrorPayload('), context);

test('uses reported limits and makes missing values explicit', () => {
    assert.equal(context.aiGetModelContextWindow({inputTokenLimit: 100000}), 100000);
    assert.equal(context.aiGetModelContextWindow({}), null);
    context.aiUpdateContextUsage({prompt_tokens: 1995, completion_tokens: 60, total_tokens: 2055});
    assert.match(indicator.dataset.title, /size unavailable.*2,055/);
    context.aiContextWindowSize = 32768;
    context.aiUpdateContextUsage({total_tokens: null});
    assert.match(indicator.dataset.title, /^6\.27%/);
    assert.equal(indicator.style['--context-used'], '6.2713623046875%');
    context.aiContextUsageTokens = null;
    context.aiUpdateContextUsage();
    assert.match(indicator.dataset.title, /unavailable/);
});

test('accepts a context error and warns above 90 percent', () => {
    context.aiUpdateContextFromErrorMessage('request (950 tokens) exceeds available context size: 1000');
    assert.match(indicator.dataset.title, /^95\.00%/);
    assert.equal(indicator.classList['context-warning'], true);
});


test('Free AI uses the supplied GPT-6 Luna context window', () => {
    const freeConnection = extract('    function aiConnectFree()', '    function aiRequestHeaders(');
    assert.match(freeConnection, /model:'gpt-6-luna'/);
    assert.match(freeConnection, /aiContextWindowSize = 1050000/);
    context.aiContextWindowSize = 1050000;
    context.aiUpdateContextUsage({total_tokens: 2055});
    assert.match(indicator.dataset.title, /^0\.20%.*2,055 \/ 1,050,000/);
});
