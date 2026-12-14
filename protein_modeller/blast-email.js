/* Contact details for EMBL-EBI's BLAST service, stored only in this browser. */
(function (root) {
    'use strict';
    const key = 'proteinModellerBlastEmail';
    const referenceOnlyKey = 'proteinModellerReferenceAlphaFoldOnly';
    const blastWaitKey = 'proteinModellerBlastWaitMinutes';
    let current = '';
    try { current = localStorage.getItem(key) || ''; } catch (_) { /* session only */ }
    const valid = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    function save(value) {
        current = value.trim();
        try { if (current) localStorage.setItem(key, current); else localStorage.removeItem(key); } catch (_) { /* session only */ }
        const input = document.getElementById('blastEmailSetting');
        if (input) input.value = current;
    }
    function init() {
        const container = document.getElementById('buildSettingsContent');
        if (!container) return;
        const card = document.createElement('section');
        card.className = 'build-settings-card';
        card.innerHTML = `<h3>AlphaFold template discovery</h3>
            <p class="build-card-description">Choose how the app searches for an AlphaFold template when a protein has no model of its own. These settings are saved in this browser.</p>
            <label class="nucleic-guide-switch text-sm text-slate-300">Use reference AlphaFold models only <input id="blastReferenceOnly" type="checkbox" role="switch" checked></label>
            <p class="build-card-description">Skip exact UniProt and BLAST searches and check the reference structure’s UniProt IDs instead.</p>
            <label class="build-field" for="blastWaitMinutes">Maximum BLAST wait (minutes)<input id="blastWaitMinutes" type="number" min="1" max="60" step="1" value="10"><small>The build continues with reference templates if the search exceeds this time.</small></label>
            <label class="build-field" for="blastEmailSetting">Email sent to EMBL-EBI for sequence searches<input id="blastEmailSetting" type="email" autocomplete="email" placeholder="name@example.org"><small>Saved in this browser for future visits. Clear this field to remove it.</small></label>`;
        container.prepend(card);
        const input = card.querySelector('#blastEmailSetting');
        const wait = card.querySelector('#blastWaitMinutes'), referenceOnly = card.querySelector('#blastReferenceOnly');
        try {
            const saved=localStorage.getItem(referenceOnlyKey);
            if(saved==='true'||saved==='false')referenceOnly.checked=saved==='true';
            const savedWait=localStorage.getItem(blastWaitKey);
            const minutes=Number(savedWait);
            if(savedWait!==null && Number.isInteger(minutes) && minutes>=1 && minutes<=60)wait.value=String(minutes);
        } catch (_) { /* Keep the default if storage is unavailable. */ }
        wait.disabled=referenceOnly.checked;
        wait.addEventListener('change', () => {
            const value=Number(wait.value);
            wait.value=String(Number.isInteger(value)&&value>=1&&value<=60?value:10);
            try {localStorage.setItem(blastWaitKey,wait.value);} catch (_) { /* Session only. */ }
        });
        referenceOnly.addEventListener('change', () => {
            wait.disabled=referenceOnly.checked;
            try {localStorage.setItem(referenceOnlyKey,String(referenceOnly.checked));} catch (_) { /* Session only. */ }
        });
        input.value = current;
        input.addEventListener('change', () => {
            if (input.value && !valid(input.value.trim())) { input.setCustomValidity('Enter a valid email address.'); input.reportValidity(); return; }
            input.setCustomValidity(''); save(input.value);
        });
        input.addEventListener('input', () => {
            input.setCustomValidity('');
            if (!input.value.trim() || valid(input.value.trim())) save(input.value);
        });
    }
    async function requestEmail(signal) {
        if (valid(current)) return current;
        if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
        const dialog = document.createElement('dialog');
        dialog.className = 'ai-assessment-dialog blast-email-dialog';
        dialog.setAttribute('aria-labelledby', 'blastEmailTitle');
        dialog.innerHTML = `<form>
            <div class="ai-assessment-header">
                <span class="ai-assessment-icon" aria-hidden="true"><i class="fa-solid fa-envelope"></i></span>
                <div class="ai-assessment-heading"><h2 id="blastEmailTitle">Email for UniProt BLAST</h2><p>Contact details for sequence search</p></div>
            </div>
            <div class="blast-email-body">
                <p>EMBL-EBI requires an email address to run this sequence search. Your email and protein sequence will be sent to EMBL-EBI.</p>
                <p>Your email is saved in this browser for later visits. You can change or remove it in Build settings.</p>
                <label for="blastEmailPrompt">Email address</label>
                <input id="blastEmailPrompt" type="email" autocomplete="email" required placeholder="name@example.org">
                <div class="blast-email-actions"><button type="button" id="blastEmailSkip">Skip search</button><button type="submit">Save and continue</button></div>
            </div>
        </form>`;
        document.body.appendChild(dialog);
        return new Promise((resolve, reject) => {
            const form = dialog.querySelector('form'), input = dialog.querySelector('input');
            const done = value => { signal?.removeEventListener('abort', abort); dialog.close(); dialog.remove(); resolve(value); };
            const abort = () => { dialog.close(); dialog.remove(); reject(signal.reason || new DOMException('Aborted', 'AbortError')); };
            signal?.addEventListener('abort', abort, {once:true});
            form.addEventListener('submit', event => {
                event.preventDefault();
                if (!valid(input.value.trim())) {input.setCustomValidity('Enter a valid email address.'); input.reportValidity(); return;}
                save(input.value); done(current);
            });
            input.addEventListener('input', () => input.setCustomValidity(''));
            dialog.querySelector('#blastEmailSkip').addEventListener('click', () => done(null));
            dialog.addEventListener('cancel', event => {event.preventDefault(); done(null);});
            dialog.showModal(); input.focus();
        });
    }
    root.BlastEmail = {init, requestEmail};
    init();
})(globalThis);
