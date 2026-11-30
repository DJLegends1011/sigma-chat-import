// Chat Import, server half: POST /import stores one chat file on one character through ctx.stores.chats,
// so the write passes the store guards and reaches open tabs as a created chat.
import { parseChatFile, cleanMessage, cleanHeader, nameFromFile, freeName, otherCharacterOf } from './convert.js';

// the app's JSON body limit is 50 MB (server/index.js express.json); a larger file is refused before parsing
const MAX_TEXT_CHARS = 48 * 1024 * 1024;

export function register(router, ctx) {
    const chats = ctx.stores.chats;
    const characters = ctx.stores.characters;
    const worlds = ctx.stores.worlds;

    router.post('/import', (req, res) => {
        const db = req.db;
        const { charId, fileName, text } = req.body || {};
        const clean = req.body?.clean !== false;
        if (typeof charId !== 'string' || !charId) return res.status(400).json({ error: 'charId required' });
        if (typeof text !== 'string') return res.status(400).json({ error: 'text required' });
        if (text.length > MAX_TEXT_CHARS) return res.status(413).json({ error: 'the file is too large to import' });
        const character = characters.getCharacter(db, charId);
        if (!character) return res.status(404).json({ error: 'character not found' });

        let parsed;
        try {
            parsed = parseChatFile(text, t => chats.parseStChatJsonl(t));
        } catch (err) {
            return res.status(422).json({ error: err.message });
        }
        const { header, droppedKeys, droppedWorld } = cleanHeader(parsed.header, {
            clean,
            worldExists: name => Boolean(worlds.getWorld(db, name)),
            firstSendDate: parsed.messages[0]?.send_date ?? null,
        });
        const messages = parsed.messages.map(cleanMessage);
        let name;
        let id;
        try {
            name = freeName(nameFromFile(fileName), n => chats.chatNameTaken(db, charId, n));
            // a free name, so this creates a chat and never replaces one
            ({ id } = chats.upsertChat(db, { charId, name, header, messages, imported: true }));
        } catch (err) {
            return res.status(422).json({ error: `the chat could not be stored: ${err.message}` });
        }

        const cardName = character.card?.data?.name || character.name || '';
        return res.json({
            id,
            name,
            messages: messages.length,
            linesDropped: parsed.dropped,
            metadataDropped: droppedKeys,
            worldDropped: droppedWorld,
            // the file was written with another character: still imported, the reader is told
            otherCharacter: otherCharacterOf(parsed.header, messages, cardName),
        });
    });
}
