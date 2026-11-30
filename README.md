# Chat Import

A Project Σ extension that imports SillyTavern chat files onto a character, one chat at a time. It's for bringing in the chats you care about without migrating the rest of your SillyTavern setup.

## Use

1. In the chats view, right-click any chat of the character (long-press on a phone) and choose **Import Chats**. The files go onto that chat's character.
2. Pick one or more `.jsonl` chat files. `.json` also works when it holds a chat: an array of message rows, or `{ "header": …, "messages": [...] }`.
3. Each file becomes a new chat on that character, named after the file. If that name is taken, the chat is named `<name> (imported)`, and nothing is ever replaced. When you import a single file, it opens.

The toast lists anything worth knowing: unreadable lines that were skipped, a lorebook that wasn't linked, or a chat that was written with a different character name. Character cards, presets and other JSON files are refused with a reason.

## What is kept

The messages are kept as written, including swipes, reasoning and the rest of each message's `extra`. Two things are removed: the wire-only keys `raw`/`seq`, and `extra.attachments`, which are picture ids from another library.

**Settings > Extensions > Chat Import > Keep only what Sigma uses** is on by default. With it on, the chat's metadata keeps only the keys Sigma reads:

| Key | What it is in Sigma |
|---|---|
| `note_prompt`, `note_interval`, `note_depth`, `note_position`, `note_role` | Author's Note |
| `world_info` | The chat's lorebook, linked only when your library has a book by that name |
| `variables`, `chat_id_hash` | Chat variables and the pick hash used by macros |
| `main_chat` | A branch's parent chat |
| `timedWorldInfo` | Sticky/cooldown state for timed lore |
| `scenario`, `mes_example`, `system_prompt` | Chat Character Settings Override |

Everything else is dropped. That includes leftovers from SillyTavern itself and from its extensions, such as `integrity`, `tainted`, `lastInContextMessageId`, `st_copilot`, `stwii*`, `STMemoryBooks`, `objective` and `script_injects`. Turn the setting off to keep the metadata whole. A lorebook your library doesn't have is never linked either way.

## How it writes

The server half stores each chat through `ctx.stores.chats.upsertChat` under a name that isn't taken yet, so every import creates a new chat: it passes the store guards and open tabs see a created chat. ST JSONL is read with Sigma's own `ctx.stores.chats.parseStChatJsonl`.

## Tests

```
node --test test/chat-import.test.mjs
```

These cover the format readers, metadata cleaning and naming, `lintExtension`, and a real import into a throwaway Sigma through `tools/extension-kit` (`SIGMA_DIR` defaults to `D:/ProjectSigma-main`).

## Next steps

- Drag and drop onto the character's chat list (there is no drop slot yet; the menu item covers it).
- Optional ST `.txt` export import (plain transcripts have no roles, so it would need a name-matching step).

## License

MIT
