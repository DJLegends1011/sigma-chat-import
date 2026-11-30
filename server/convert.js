// Chat Import: turns a chat file into the ST-shaped parts the chats store writes. DOM- and Sigma-free,
// so the tests run it without a server; the JSONL reader is handed in (ctx.stores.chats.parseStChatJsonl).

/**
 * The chat_metadata keys Sigma reads, so a clean import keeps them and drops what other ST extensions left
 * (st_copilot, stwii*, tainted, integrity, ...). Each named where Sigma reads it:
 * - note_*: Author's Note (server/llm/authors-note.js NOTE_KEYS)
 * - world_info: the chat's lorebook (server/db/chats-store.js upsertChat), kept only when that book exists
 * - variables, chat_id_hash: chat variables and the pick hash (server/llm/prompt.js, server/llm/macros.js)
 * - main_chat: the branch's parent (server/db/chat-branch.js)
 * - scenario, mes_example, system_prompt: Chat Character Settings Override (chats-store.js CHAT_CARD_OVERRIDES)
 * - timedWorldInfo: sticky/cooldown timed lore state, which branches carry with them
 */
export const KEPT_META_KEYS = Object.freeze([
    'note_prompt', 'note_interval', 'note_depth', 'note_position', 'note_role',
    'world_info', 'variables', 'chat_id_hash', 'main_chat', 'timedWorldInfo',
    'scenario', 'mes_example', 'system_prompt',
]);

// the keys the store refuses on a supplied message (chats-store.js RESERVED_MESSAGE_KEYS)
const RESERVED_MESSAGE_KEYS = ['raw', 'seq'];
// cap on a chat name, so a long file name does not become an unwieldy title
const NAME_MAX = 200;

const isObject = v => v && typeof v === 'object' && !Array.isArray(v);
const isMessage = m => isObject(m) && (typeof m.mes === 'string' || Array.isArray(m.swipes));
const looksLikeCard = o => isObject(o) && (/^chara_card_v[23]$/.test(String(o.spec || ''))
    || (isObject(o.data) && typeof o.data.name === 'string' && ('first_mes' in o.data || 'description' in o.data))
    || (typeof o.first_mes === 'string' && typeof o.name === 'string' && !('mes' in o)));

/** Line 0 is the header when it has chat_metadata and no mes (the same rule as parseStChatJsonl). */
function splitRows(rows) {
    const hasHeader = rows.length > 0 && isObject(rows[0]) && rows[0].chat_metadata !== undefined && rows[0].mes === undefined;
    return { header: hasHeader ? rows[0] : {}, rows: hasHeader ? rows.slice(1) : rows };
}

/**
 * Read a chat file: ST .jsonl, or .json holding an array of rows or { header?, messages|chat }.
 * @param {string} text
 * @param {(text: string) => ({ header: object, messages: object[], dropped: number } | null)} parseJsonl
 * @returns {{ header: object, messages: object[], dropped: number }}
 * @throws {Error} with a message for the user when the file is not a chat
 */
export function parseChatFile(text, parseJsonl) {
    const body = String(text ?? '').replace(/^\uFEFF/, '');
    if (!body.trim()) throw new Error('the file is empty');
    let whole;
    try { whole = JSON.parse(body); } catch { whole = undefined; }

    let header = {};
    let rows;
    let dropped = 0;
    if (Array.isArray(whole)) {
        ({ header, rows } = splitRows(whole));
    } else if (isObject(whole) && (Array.isArray(whole.messages) || Array.isArray(whole.chat))) {
        const list = Array.isArray(whole.messages) ? whole.messages : whole.chat;
        const split = splitRows(list);
        header = isObject(whole.header) ? whole.header : split.header;
        rows = split.rows;
    } else if (looksLikeCard(whole)) {
        throw new Error('this is a character card, not a chat: import it from the library instead');
    } else if (isObject(whole) && !isMessage(whole) && whole.chat_metadata === undefined) {
        // valid JSON of another kind (a preset, settings, a lorebook)
        throw new Error("this JSON file isn't a SillyTavern chat");
    } else {
        // JSONL (a one-line file parses whole too, as its header or one message)
        const parsed = parseJsonl(body);
        if (!parsed) throw new Error('no chat lines found in the file');
        header = parsed.header;
        rows = parsed.messages;
        dropped = parsed.dropped || 0;
    }
    const messages = [];
    for (const row of rows) {
        if (isMessage(row)) messages.push(row);
        else dropped++;
    }
    if (!messages.length) throw new Error('the file holds no chat messages');
    return { header: isObject(header) ? header : {}, messages, dropped };
}

/**
 * The message as the store takes it: the wire-only keys and Sigma picture ids (extra.attachments) removed,
 * since a picture id from another library points at nothing here.
 */
export function cleanMessage(msg) {
    const out = { ...msg };
    for (const k of RESERVED_MESSAGE_KEYS) delete out[k];
    if (isObject(out.extra) && 'attachments' in out.extra) {
        const { attachments, ...rest } = out.extra;
        out.extra = rest;
    }
    return out;
}

/**
 * The header as stored: user/character names, the create date and the chat_metadata Sigma reads.
 * @param {object} header
 * @param {{ clean?: boolean, worldExists?: (name: string) => boolean, firstSendDate?: unknown }} opts
 * @returns {{ header: object, droppedKeys: string[], droppedWorld: string | null }}
 */
export function cleanHeader(header, { clean = true, worldExists = () => false, firstSendDate = null } = {}) {
    const meta = isObject(header.chat_metadata) ? header.chat_metadata : {};
    const kept = {};
    const droppedKeys = [];
    for (const [k, v] of Object.entries(meta)) {
        // an own __proto__ key from JSON.parse would hit the setter here, not be stored
        if (k === '__proto__') { droppedKeys.push(k); continue; }
        if (!clean || KEPT_META_KEYS.includes(k)) kept[k] = v;
        else droppedKeys.push(k);
    }
    // a link to a book this library does not have would bind the chat to nothing
    let droppedWorld = null;
    if ('world_info' in kept) {
        const name = typeof kept.world_info === 'string' ? kept.world_info.trim() : '';
        if (!name || !worldExists(name)) {
            if (name) droppedWorld = name;
            delete kept.world_info;
        }
    }
    const out = { chat_metadata: kept };
    const userName = headerName(header.user_name);
    const charName = headerName(header.character_name);
    if (userName) out.user_name = userName;
    if (charName) out.character_name = charName;
    // a header without a date (newer ST writes none) dates the chat by its first message, not the import
    const date = header.create_date ?? firstSendDate;
    if (date !== undefined && date !== null && date !== '') out.create_date = date;
    return { header: out, droppedKeys, droppedWorld };
}

// newer ST writes "unused" for both header names, a placeholder rather than a name
function headerName(v) {
    const s = typeof v === 'string' ? v.trim() : '';
    return s && s.toLowerCase() !== 'unused' ? s : '';
}

/**
 * The character the chat was written with, when it isn't the one it is imported onto: the header's name,
 * else the AI side's most frequent speaker. null when they match or nothing names one.
 */
export function otherCharacterOf(header, messages, cardName) {
    const card = String(cardName || '').trim();
    if (!card) return null;
    let name = headerName(header?.character_name);
    if (!name) {
        const counts = new Map();
        for (const m of messages) {
            if (m.is_user || m.is_system) continue;
            const n = typeof m.name === 'string' ? m.name.trim() : '';
            if (n) counts.set(n, (counts.get(n) || 0) + 1);
        }
        name = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    }
    return name && name.toLowerCase() !== card.toLowerCase() ? name : null;
}

/** The chat's name from its file name: the extension dropped, trimmed, capped. */
export function nameFromFile(fileName) {
    const base = String(fileName || '').split(/[\\/]/).pop().replace(/\.(jsonl|json)$/i, '').trim();
    return (base || 'Imported chat').slice(0, NAME_MAX).trim();
}

/** The first free name: the name itself, then "<name> (imported)", "<name> (imported 2)", ... */
export function freeName(name, taken) {
    if (!taken(name)) return name;
    for (let n = 1; n < 1000; n++) {
        const candidate = `${name} (imported${n === 1 ? '' : ` ${n}`})`;
        if (!taken(candidate)) return candidate;
    }
    throw new Error('no free chat name left for this file');
}
