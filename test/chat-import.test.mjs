// node --test test/chat-import.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseChatFile, cleanMessage, cleanHeader, nameFromFile, freeName, otherCharacterOf, KEPT_META_KEYS } from '../server/convert.js';
import { describeResult, summarize } from '../client/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.resolve(here, '..');
const sigmaDir = process.env.SIGMA_DIR || 'D:/ProjectSigma-main';
const fixture = fs.readFileSync(path.join(here, 'fixtures', 'st-chat.jsonl'), 'utf8');

// the same rule as Sigma's parseStChatJsonl, for the tests that run without a Sigma checkout
function jsonl(text) {
    const lines = [];
    let dropped = 0;
    for (const line of String(text).split('\n')) {
        if (!line.trim()) continue;
        let row;
        try { row = JSON.parse(line); } catch { dropped++; continue; }
        if (row && typeof row === 'object' && !Array.isArray(row)) lines.push(row); else dropped++;
    }
    if (!lines.length) return null;
    const hasHeader = lines[0].chat_metadata !== undefined && lines[0].mes === undefined;
    return { header: hasHeader ? lines[0] : {}, messages: hasHeader ? lines.slice(1) : lines, dropped };
}

test('an ST .jsonl reads as header + messages, the torn line counted', () => {
    const r = parseChatFile(fixture, jsonl);
    assert.equal(r.messages.length, 3);
    assert.equal(r.header.character_name, 'Mira');
    assert.equal(r.dropped, 1);
});

test('a .json array, and a { header, messages } object, read the same way', () => {
    const rows = fixture.split('\n').filter(l => l.trim().startsWith('{"')).map(l => JSON.parse(l));
    const a = parseChatFile(JSON.stringify(rows), jsonl);
    assert.equal(a.messages.length, 3);
    assert.equal(a.header.user_name, 'Dee');
    const b = parseChatFile(JSON.stringify({ header: rows[0], messages: rows.slice(1) }), jsonl);
    assert.equal(b.messages.length, 3);
    assert.equal(b.header.character_name, 'Mira');
    const c = parseChatFile(JSON.stringify({ chat: rows.slice(1) }), jsonl);
    assert.equal(c.messages.length, 3);
});

test('a BOM is ignored; a one-line chat (one message, no header) imports', () => {
    const r = parseChatFile('\uFEFF' + JSON.stringify({ name: 'A', is_user: false, mes: 'Hi' }), jsonl);
    assert.equal(r.messages.length, 1);
});

test('a character card, an empty file and a header-only file are refused with a reason', () => {
    assert.throws(() => parseChatFile(JSON.stringify({ spec: 'chara_card_v3', data: { name: 'X', first_mes: 'hi' } }), jsonl), /character card/);
    assert.throws(() => parseChatFile(JSON.stringify({ data: { name: 'X', description: 'd' } }), jsonl), /character card/);
    assert.throws(() => parseChatFile('   \n', jsonl), /empty/);
    assert.throws(() => parseChatFile(JSON.stringify({ chat_metadata: {} }), jsonl), /no chat messages/);
    assert.throws(() => parseChatFile('not json at all', jsonl), /no chat lines/);
    assert.throws(() => parseChatFile(JSON.stringify({ extensions: { SPreset: {} }, temperature: 1 }, null, 4), jsonl), /isn't a SillyTavern chat/);
});

test('cleanHeader keeps the keys Sigma reads, drops the rest, and links only a lorebook that exists', () => {
    const { header } = parseChatFile(fixture, jsonl);
    const gone = cleanHeader(header, { worldExists: () => false });
    assert.deepEqual(Object.keys(gone.header.chat_metadata).sort(),
        ['note_depth', 'note_interval', 'note_position', 'note_prompt', 'note_role', 'timedWorldInfo', 'variables']);
    assert.ok(gone.droppedKeys.includes('st_copilot') && gone.droppedKeys.includes('tainted') && gone.droppedKeys.includes('integrity'));
    assert.equal(gone.droppedWorld, "Mira's Town");
    assert.equal(gone.header.user_name, 'Dee');
    assert.equal(gone.header.create_date, '2026-3-12 @22h 26m 21s 770ms');

    const kept = cleanHeader(header, { worldExists: n => n === "Mira's Town" });
    assert.equal(kept.header.chat_metadata.world_info, "Mira's Town");
    assert.equal(kept.droppedWorld, null);

    const whole = cleanHeader(header, { clean: false, worldExists: () => false });
    assert.ok('st_copilot' in whole.header.chat_metadata);
    assert.ok(!('world_info' in whole.header.chat_metadata), 'a missing book is unlinked even with clean off');
    assert.deepEqual(whole.droppedKeys, []);
    assert.ok(KEPT_META_KEYS.every(k => typeof k === 'string'));

    const evil = JSON.parse('{"chat_metadata":{"__proto__":{"polluted":true},"note_prompt":"n"}}');
    const safe = cleanHeader(evil, { clean: false });
    assert.equal(Object.getPrototypeOf(safe.header.chat_metadata), Object.prototype);
    assert.equal(safe.header.chat_metadata.polluted, undefined);
    assert.ok(safe.droppedKeys.includes('__proto__'));
});

test('newer ST headers: "unused" names are dropped, the date comes from the first message', () => {
    const h = { user_name: 'unused', character_name: 'unused', chat_metadata: { note_prompt: '' } };
    const r = cleanHeader(h, { firstSendDate: 'March 13, 2026 9:54am' });
    assert.ok(!('user_name' in r.header) && !('character_name' in r.header));
    assert.equal(r.header.create_date, 'March 13, 2026 9:54am');
    assert.equal(cleanHeader({ create_date: 'x', chat_metadata: {} }, { firstSendDate: 'y' }).header.create_date, 'x', 'the header date wins');
});

test('otherCharacterOf: the header name, else the AI side\'s main speaker; "unused" is not a name', () => {
    const msgs = [{ name: 'Vanilla', is_user: false, mes: 'a' }, { name: 'Dee', is_user: true, mes: 'b' }, { name: 'Vanilla', is_user: false, mes: 'c' }];
    assert.equal(otherCharacterOf({ character_name: 'unused' }, msgs, 'Narrator'), 'Vanilla');
    assert.equal(otherCharacterOf({ character_name: 'unused' }, msgs, 'vanilla'), null);
    assert.equal(otherCharacterOf({ character_name: 'Mira' }, msgs, 'Mira'), null);
    assert.equal(otherCharacterOf({}, [{ name: 'Dee', is_user: true, mes: 'x' }], 'Mira'), null);
});

test('cleanMessage drops the store-reserved keys and stale picture ids, keeps the rest', () => {
    const m = cleanMessage({ mes: 'x', seq: 4, raw: {}, extra: { attachments: ['a'], reasoning: 'r' }, swipes: ['x'] });
    assert.deepEqual(m, { mes: 'x', extra: { reasoning: 'r' }, swipes: ['x'] });
});

test('names: from the file, and the first free one when taken', () => {
    assert.equal(nameFromFile('C:\\x\\Mira - 2026-03-12@22h26m21s770ms.jsonl'), 'Mira - 2026-03-12@22h26m21s770ms');
    assert.equal(nameFromFile('chat.JSON'), 'chat');
    assert.equal(nameFromFile(''), 'Imported chat');
    const taken = new Set(['A', 'A (imported)']);
    assert.equal(freeName('B', n => taken.has(n)), 'B');
    assert.equal(freeName('A', n => taken.has(n)), 'A (imported 2)');
});

test('the toast names failures and notes, and counts the rest', () => {
    assert.equal(describeResult('f.jsonl', { error: 'bad' }), 'f.jsonl: bad');
    assert.match(describeResult('f', { name: 'C', messages: 1, worldDropped: 'W' }), /"C": 1 message \(lorebook "W"/);
    const many = Array.from({ length: 6 }, (_, i) => ({ file: `f${i}`, name: `c${i}`, messages: 2, ...(i < 5 ? { linesDropped: 1 } : {}) }));
    const s = summarize('Mira', many);
    assert.match(s, /^Imported 6 chats into Mira\./);
    assert.match(s, /and 1 more$/);
    assert.equal(summarize('Mira', [{ file: 'a', name: 'a', messages: 2 }, { file: 'b', name: 'b', messages: 3 }]), 'Imported 2 chats into Mira');
    assert.match(summarize('Mira', [{ file: 'a', error: 'nope' }]), /^No chats imported\. a: nope$/);
});

test('lintExtension passes', async (t) => {
    const lint = path.join(sigmaDir, 'tools', 'extension-kit', 'lint.mjs');
    if (!fs.existsSync(lint)) return t.skip('no Sigma checkout');
    const { lintExtension } = await import(pathToFileURL(lint).href);
    assert.deepEqual(lintExtension(extDir), []);
});

// ---------- in Σ: the route stores the chat on the character through the chats store ----------
const kit = path.join(sigmaDir, 'tools', 'extension-kit', 'index.mjs');

test('in Σ: import stores the chat, cleans it, never replaces, and refuses what is not a chat', { skip: !fs.existsSync(kit) && 'no Σ checkout' }, async () => {
    const { startSigma } = await import(pathToFileURL(kit).href);
    const sigma = await startSigma({ extensions: [extDir] });
    try {
        const s = sigma.session;
        const ok = r => { if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
        ok(await s.enable('chat-import', true));
        const ext = s.ext('chat-import');
        const char = await s.importCard({ name: 'Mira', description: 'A barista.', first_mes: 'Hi {{user}}' });

        const first = ok(await ext('/import', 'POST', { charId: char.id, fileName: 'Mira - old chat.jsonl', text: fixture }));
        assert.equal(first.name, 'Mira - old chat');
        assert.equal(first.messages, 3);
        assert.equal(first.linesDropped, 1);
        assert.equal(first.worldDropped, "Mira's Town");
        assert.equal(first.otherCharacter, null);
        assert.ok(first.metadataDropped.includes('st_copilot'));

        const chat = ok(await s.api(`/chats/${first.id}`));
        assert.equal(chat.charId, char.id);
        assert.equal(chat.messages.length, 3);
        assert.equal(chat.messages[0].raw.mes, 'Hello, {{user}}! Welcome back.', 'an imported greeting is stored as written');
        assert.deepEqual(chat.messages[0].raw.swipes, ['Hello, {{user}}! Welcome back.', "Oh, it's you again."]);
        assert.equal(chat.messages[2].raw.extra.reasoning, 'She offers tea.');
        assert.ok(!('seq' in chat.messages[2].raw));
        assert.equal(chat.chatMetadata.note_prompt, 'Keep it cozy.');
        assert.deepEqual(chat.chatMetadata.variables, { mood: 'calm' });
        assert.ok(!('st_copilot' in chat.chatMetadata) && !('tainted' in chat.chatMetadata));
        assert.deepEqual(chat.worlds, []);
        assert.equal(chat.userName, 'Dee');

        // the same file again lands beside it; with the book present it is linked; clean off keeps the rest
        ok(await s.api(`/worlds/${encodeURIComponent("Mira's Town")}`, 'PUT', { entries: {} }));
        const second = ok(await ext('/import', 'POST', { charId: char.id, fileName: 'Mira - old chat.jsonl', text: fixture, clean: false }));
        assert.equal(second.name, 'Mira - old chat (imported)');
        assert.notEqual(second.id, first.id);
        assert.equal(second.worldDropped, null);
        const chat2 = ok(await s.api(`/chats/${second.id}`));
        assert.deepEqual(chat2.worlds, ["Mira's Town"]);
        assert.ok('st_copilot' in chat2.chatMetadata);
        assert.equal(ok(await s.api(`/chats/${first.id}`)).messages.length, 3, 'the first import is untouched');

        // a chat written with another character imports, and says so
        const other = fixture.replace('"character_name": "Mira"', '"character_name": "Someone Else"');
        assert.equal(ok(await ext('/import', 'POST', { charId: char.id, fileName: 'x.jsonl', text: other })).otherCharacter, 'Someone Else');

        const card = await ext('/import', 'POST', { charId: char.id, fileName: 'card.json', text: JSON.stringify({ spec: 'chara_card_v3', data: { name: 'X', first_mes: 'hi' } }) });
        assert.equal(card.status, 422);
        assert.match(card.body.error, /character card/);
        assert.equal((await ext('/import', 'POST', { charId: 'nope', fileName: 'a.jsonl', text: fixture })).status, 404);
        assert.equal((await ext('/import', 'POST', { charId: char.id, fileName: 'a.jsonl' })).status, 400);

        // a newer-ST header ("unused", no date): the chat is dated by its first message, the names left unset
        const newer = [JSON.stringify({ user_name: 'unused', character_name: 'unused', chat_metadata: {} }),
            JSON.stringify({ name: 'Mira', is_user: false, mes: 'hi', send_date: 'March 13, 2026 9:54am' })].join('\n');
        const n = ok(await ext('/import', 'POST', { charId: char.id, fileName: 'newer.jsonl', text: newer }));
        assert.equal(n.otherCharacter, null);
        const nc = ok(await s.api(`/chats/${n.id}`));
        assert.equal(new Date(nc.createDate).getFullYear(), 2026);
        assert.equal(new Date(nc.createDate).getMonth(), 2);
        assert.notEqual(nc.userName, 'unused');

        // the page: the verb sits on a chat card's menu (for a chat with a character), not the character menu
        const page = await s.page();
        try {
            await page.boot();
            const ids = acts => (acts || []).map(a => a.id || a.spec?.id).join(',');
            const card = { chatId: n.id, charId: char.id, chat: { id: n.id, name: n.name, charId: char.id, charName: 'Mira', messageCount: 1, lastMesAt: null } };
            assert.match(ids(page.host.actionsFor('chatCard', card)), /import-chats/);
            assert.doesNotMatch(ids(page.host.actionsFor('chatCard', { ...card, charId: null })), /import-chats/);
            assert.doesNotMatch(ids(page.host.actionsFor('character', { character: { id: char.id, name: 'Mira' } })), /import-chats/);
        } finally {
            page.close?.();
        }
    } finally {
        await sigma.close();
    }
});
