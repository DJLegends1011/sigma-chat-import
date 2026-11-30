// Chat Import, client half: "Import Chats" on a chat card's menu (the chats view) picks .jsonl/.json chat files and hands
// each to the server half, which stores it on that character.

let picker = null;

/** One line per file for the summary toast. */
export function describeResult(fileName, r) {
    if (r.error) return `${fileName}: ${r.error}`;
    const notes = [];
    if (r.linesDropped) notes.push(`${r.linesDropped} unreadable line${r.linesDropped === 1 ? '' : 's'} skipped`);
    if (r.worldDropped) notes.push(`lorebook "${r.worldDropped}" isn't in your library, so it was not linked`);
    if (r.otherCharacter) notes.push(`written with "${r.otherCharacter}"`);
    const base = `"${r.name}": ${r.messages} message${r.messages === 1 ? '' : 's'}`;
    return notes.length ? `${base} (${notes.join('; ')})` : base;
}

// a toast is plain text on one line (showToast sets textContent): with many files, the failures and
// the noteworthy imports are named, the rest counted
const SUMMARY_NAMED = 4;

/** The toast's text for one run. */
export function summarize(characterName, results) {
    const ok = results.filter(r => !r.error);
    const failed = results.length - ok.length;
    const head = ok.length
        ? `Imported ${ok.length} chat${ok.length === 1 ? '' : 's'} into ${characterName || 'the character'}${failed ? `, ${failed} failed` : ''}`
        : 'No chats imported';
    const worth = results.filter(r => r.error || r.linesDropped || r.worldDropped || r.otherCharacter || results.length === 1);
    const named = worth.slice(0, SUMMARY_NAMED).map(r => describeResult(r.file, r));
    if (worth.length > SUMMARY_NAMED) named.push(`and ${worth.length - SUMMARY_NAMED} more`);
    return named.length ? `${head}. ${named.join('. ')}` : head;
}

export function createImporter(ctx, { readText = f => f.text() } = {}) {
    const api = ctx.CoreAPI;

    async function importFiles(character, files) {
        const clean = ctx.settings.get('cleanMetadata') !== false;
        const results = [];
        for (const file of files) {
            let r;
            try {
                const text = await readText(file);
                r = await ctx.server.call('/import', 'POST', { charId: character.id, fileName: file.name, text, clean });
            } catch (err) {
                const why = err?.data?.error || err?.message || String(err);
                ctx.log('import failed', file.name, err?.status ?? '', err?.data ?? err);
                r = { error: err?.status ? `${why} (${err.status})` : why };
            }
            results.push({ file: file.name, ...r });
        }
        const ok = results.filter(r => !r.error);
        const failed = results.length - ok.length;
        api.showToast(summarize(character.name, results), failed ? (ok.length ? 'warning' : 'error') : 'success', 9000);
        if (ok.length === 1 && results.length === 1) {
            try { await ctx.chats.open(ok[0].id); } catch (err) { ctx.log('open failed', err); }
        }
        return results;
    }

    function pick(character) {
        picker?.remove();
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.jsonl,.json,application/json,application/jsonl';
        input.multiple = true;
        input.hidden = true;
        input.addEventListener('change', () => {
            const files = [...(input.files || [])];
            input.remove();
            if (picker === input) picker = null;
            if (files.length) importFiles(character, files);
        }, { once: true });
        document.body.appendChild(input);
        picker = input;
        input.click();
    }

    return { pick, importFiles };
}

export default {
    init(ctx) {
        const importer = createImporter(ctx);

        // a chat card's menu in the chats view: the files land on that chat's character
        ctx.ui.addAction('chatCard', {
            id: 'import-chats',
            label: 'Import Chats',
            icon: 'fa-file-import',
            when: ({ charId } = {}) => Boolean(charId),
            run: ({ charId, chat }) => importer.pick({ id: charId, name: chat?.charName || '' }),
        });

        ctx.commands.register('import', async ({ charId, files } = {}) => {
            if (!charId || !Array.isArray(files)) throw new Error('charId and files required');
            return importer.importFiles({ id: charId, name: '' }, files);
        });

        ctx.ui.addSettingsSection((body) => {
            const root = document.createElement('div');
            body.innerHTML = '';
            body.appendChild(root);
            const clean = ctx.settings.get('cleanMetadata') !== false;
            root.innerHTML = `
                <div class="settings-row">
                    <label>
                        <input type="checkbox" class="cl-switch-input" data-k="cleanMetadata" ${clean ? 'checked' : ''}><span class="cl-switch" aria-hidden="true"></span> Keep only what Sigma uses
                    </label>
                    <span class="settings-hint">On: an imported chat keeps its messages, Author's Note, chat variables, lorebook link and Chat Character Settings Override; data other SillyTavern extensions left in the chat's metadata is dropped. Off: the metadata is kept whole. A lorebook your library doesn't have is never linked.</span>
                </div>`;
            root.addEventListener('change', (ev) => {
                if (ev.target.dataset.k === 'cleanMetadata') ctx.settings.set('cleanMetadata', ev.target.checked);
            });
        });

        ctx.events.emit('ready');
    },

    dispose() {
        picker?.remove();
        picker = null;
    },
};
