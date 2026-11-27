'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const source = readFileSync(require('node:path').join(__dirname, '../script.js'), 'utf8');
const start = source.indexOf('    async function sendAiMessage() {');
const end = source.indexOf('    // This function initializes the AI panel', start);
assert.ok(start >= 0 && end > start);

function setup() {
    const requests = [], pending = [], bubbles = [];
    const input = { value: 'First', style: {} };
    const chatbox = { querySelectorAll: () => bubbles.filter(b => b.classList.contains('ai-queued-message')), appendChild(bubble) { bubbles.splice(bubbles.indexOf(bubble), 1); bubbles.push(bubble); }, insertBefore(bubble) { this.appendChild(bubble); } };
    const elements = { 'ai-user-input': input, 'ai-glow-container': {style:{}}, 'ai-preview-area': {innerHTML:''}, 'ai-chatbox': chatbox };
    const context = {
        AbortController, Date, Math, Set, JSON, String, Array, console,
        document: { getElementById: id => elements[id], querySelectorAll: () => bubbles.filter(b => b.classList.contains('ai-queued-message')) },
        aiPanelMode: 'agent', aiIsProcessing: false, aiConnected: true, aiActiveConnection: {apiBase:'http://test', model:'test'},
        aiQueuedMessages: [], aiAttachedItems: [], aiChatHistory: [], aiChatTranscript: [], aiAgentRunVersion: 0,
        aiProcessingAbortController: null, aiStopMessagePending: false, aiSelectedNodesAttachmentSuppressed: false,
        AI_MAIN_SYSTEM_PROMPT:'system', aiToolDiscoveryPrompt:'', aiLastSentSelectedNodes: new Set(),
        aiClearSuggestedReply(){}, aiAutoExpand(){}, updateAiSendButton(){}, aiChatIsAtBottom:()=>true, aiScrollChatIfFollowing(){}, aiArchiveCurrentChat(){}, aiGenerateFollowUp(){},
        aiCloneAttachment: item => ({...item}), aiRecordTranscript: item => context.aiChatTranscript.push(item),
        aiAppendChatMessageToActionHistory(){}, aiRecordRawExchange(){}, aiRepairToolCallHistory(){}, aiGetNetworkPromptContext:()=>'', aiGetRequestTools:()=>[], aiRequestHeaders:()=>({}),
        getEffectiveSelectedNodesSet:()=>new Set(), aiHandleServerErrorPayload(){}, aiUpdateContextUsage(){},
        aiAddLog:()=>({remove(){}}), aiAppendMessage(text, role){ const classes = new Set(); const bubble={text, role, dataset:{}, classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)},removeAttribute(){}}; bubbles.push(bubble); return bubble; },
        aiFetch: (url, options) => { requests.push(JSON.parse(options.body)); return new Promise((resolve, reject) => pending.push({resolve, reject})); },
        aiReadResponseError: async ()=>'failure',
    };
    const send = runInNewContext(source.slice(start,end) + '\nsendAiMessage', context);
    const reply = text => ({ok:true, body:null, headers:{get:()=> 'application/json'}, json:async()=>({choices:[{message:{content:text}}]})});
    return {context, send, input, requests, pending, bubbles, reply};
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('queues multiple messages and attachments until the next request after a reply', async () => {
    const x = setup();
    const active = x.send();
    x.input.value = 'Second'; x.context.aiAttachedItems = [{type:'file',name:'data.txt',data:'content'}]; await x.send();
    x.input.value = 'Third'; await x.send();
    assert.equal(x.context.aiQueuedMessages.length, 2);
    assert.equal(x.bubbles.filter(b=>b.classList.contains('ai-queued-message')).length, 2);
    x.pending[0].resolve(x.reply('First reply')); await tick();
    assert.equal(x.requests.length, 2);
    assert.equal(x.requests[1].messages[0].content.includes('while you were still working'), false);
    assert.equal(x.requests[1].messages.at(-2).content[0].text.includes('content'), true);
    assert.equal(x.requests[1].messages.at(-1).content[0].text, 'Third');
    x.pending[1].resolve(x.reply('Second reply')); await active;
    assert.equal(x.context.aiQueuedMessages.length, 0);
    assert.equal(x.bubbles.filter(b=>b.classList.contains('ai-queued-message')).length, 0);
});

test('keeps queued messages after a request fails and retries in order', async () => {
    const x = setup();
    const active = x.send();
    x.input.value = 'Waiting'; await x.send();
    x.pending[0].reject(new Error('offline')); await active;
    assert.equal(x.context.aiQueuedMessages.length, 1);
    x.input.value = 'Newer'; const retry = x.send();
    assert.equal(x.requests[1].messages.at(-2).content[0].text, 'Waiting');
    assert.equal(x.requests[1].messages.at(-1).content[0].text, 'Newer');
    x.pending[1].resolve(x.reply('Done')); await retry;
    assert.equal(x.context.aiQueuedMessages.length, 0);
});

test('sends queued text after tool results on the next request', async () => {
    const x = setup();
    let finishTool;
    x.context.aiExecuteToolCall = () => new Promise(resolve => { finishTool = resolve; });
    x.context.aiAppendHistoryCommentBlock = () => {};
    const active = x.send();
    x.pending[0].resolve({ok:true, body:null, headers:{get:()=> 'application/json'}, json:async()=>({choices:[{message:{content:'',tool_calls:[{id:'call-1',function:{name:'calculate_math',arguments:'{}'}}]}}]})});
    await tick();
    x.input.value = 'Use a different value'; await x.send();
    finishTool('42'); await tick();
    const messages = x.requests[1].messages;
    const entries = x.context.aiChatTranscript;
    assert.ok(entries.findIndex(entry => entry.kind === 'tool') < entries.findIndex(entry => entry.content === 'Use a different value'));
    assert.equal(messages.at(-2).role, 'tool');
    assert.equal(messages.at(-1).content[0].text, 'Use a different value');
    assert.match(messages[0].content, /user sent the new message or messages at the end of this conversation while you were still working/);
    assert.match(messages[0].content, /unless the user asks you to stop or change it/);
    assert.equal(x.bubbles.find(b => b.text === 'Use a different value').text, 'Use a different value');
    x.pending[1].resolve(x.reply('Done')); await active;
    assert.equal(x.context.aiQueuedMessages.length, 0);
});
