# Word Lookup — fast parallel race, shared module

> Detail doc for [AGENTS.md](../AGENTS.md). The add-word dictionary lookup flow.

`js/lib/lookup.js` is the single lookup implementation used by both add-word
drawers (`pages/word-list.js`, `pages/parent-words.js`). All APIs are called
directly from the browser (CORS, no keys, no backend).

## How it works

`lookupWord(word, { onProgress, knownWords })` races four sources concurrently
(each AbortController-limited to 2.5 s) and merges fields progressively —
first good value wins, later sources only fill gaps. `onProgress(snapshot)`
fires as each source lands, so the drawer fills in without waiting for the
slowest source:

1. **freedictionaryapi.com** (Wiktionary): US/UK IPA, definitions (≤2 per POS,
   ≤8 total, `(pos)`-prefixed), example, synonyms/antonyms, quotes, word
   forms, built-in Chinese translation.
2. **dictionaryapi.dev**: IPA, definitions/example/synonyms/antonyms. Its
   `phonetics` audio URLs are dropped — its media host 404s them.
3. **MyMemory** `en|zh-CN`: Chinese translation.
4. **zh.wiktionary.org** extract: Chinese fallback line.

- **Cache:** in-memory + `localStorage` (`lookupCache:v5`, 7-day TTL, capped
  300 entries). Repeat lookups are instant. Typing pause (500 ms) or blur
  prefetches into cache without touching the form; Enter / Look Up runs it.
- **Stale guard:** each drawer keeps a lookup serial; editing the word or
  starting a newer lookup invalidates in-flight results, which are dropped.
  Every lookup first clears all lookup-derived fields (IPA/POS/definitions/
  example/synonyms/antonyms/quotes/forms/audio/pronunciation chips), so a
  field the new word lacks never shows the previous word's value (coma's
  "pl.: comas" under ticktock). Hand-edited fields survive a re-lookup of
  the same word only; a different word starts completely fresh.
- **Compound variants:** a missed compound tries hyphenated splits in
  parallel (`ticktock` → `tick-tock`) and notes the found variant.
- **Lemma fallback:** if the exact word 404s everywhere, base-form candidates
  are tried (irregular map + `-ies/-ves/-ing/-ed/-er/-est/-es/-s/-ly`
  stripping, doubled-letter stems first). The drawer notes
  `Found base form "run"`.
- **Suggestions:** on not-found, Datamuse (`sp=` spelled-like + `sl=`
  sounds-like) merged with local edit-distance ≤2 against known words;
  tapping a chip re-looks-up that spelling.
- **Phrases:** multiword input races translation for the whole phrase plus a
  first-word dictionary hint.
- **Pronunciation:** real-voice chain **Wiktionary/Wikimedia Commons →
  Google Dictionary gstatic → `speechSynthesis` TTS**. Wiktionary audio is
  resolved via OpenDictionary (`api.opendictionary.dev` v3, CORS `*`, no
  key): exact US/UK accent match only (AU is not US), Wikimedia transcoded
  **mp3** preferred (Safari ogg support is unreliable), with author/license/
  Commons source URL cached per word+accent in `localStorage`
  (`pronAudio:v1`, 30-day TTL, 7-day negative cache, 500 cap) and shown as a
  small "Wiktionary · CC …" credit by the chips; full credits in Settings +
  help. Lookup races the resolver in parallel and stores the Wikimedia mp3
  in `audio_url_us/uk`; saved words resolve on first tap (prefetched on
  pointerdown/focus and for small button sets). dictionaryapi.dev's media
  host 404s its own mp3s (verified 2026-12-20), so those URLs are dropped.
  Google gstatic (`…/{word}--_us_1.mp3` / `--_gb_1.mp3`) is probed only when
  Wiktionary lacks that accent. One attempt per source, 2.2 s resolver /
  2.5 s playback timeouts, dead URLs remembered for the session — no retry
  loops. Playback is deduped in-flight per word+accent (duplicate click
  handlers on first tap previously played twice), a newer tap supersedes a
  still-resolving one, timed-out audio is killed so it cannot start late
  over the TTS fallback, and the chip stays disabled until playback ends.
  Longman (LDOCE) is an external reference link in the drawer only;
  its audio is never embedded (no reuse license).
- **Chinese sanity:** must contain CJK, must not equal the English word or be
  mostly Latin; `Traditional /Simplified` keeps the simplified part; Latin
  fragments are stripped (spelling anti-cheat). The drawer additionally
  strips ASCII on save.
- **Offline / failure:** every source failure is non-fatal; the form stays
  manually editable, and saving a not-found word still asks for confirmation.
- **Dirty drawer:** closing with unsaved edits asks to confirm discard;
  editing the word keeps the details panel (with a "tap Look Up again" note)
  instead of hiding it; the "✓ saved" message shows in the status line
  outside the details panel so it is actually visible after reset.

Mocked-delay harness (dictionaryapi 200 ms, MyMemory 400 ms, Wiktionary
600 ms, freedictionary 800 ms): first fields filled ~200 ms, complete
~800 ms, cached repeat 0 ms.
- **Pronunciation everywhere:** reusable `pronButtonsHtml()`/`bindPronButtons()`
  US+UK chips (single 🔊 in Library pick rows) in Review, Quiz
  meaning/spelling/cloze feedback, listening, say-it, My Words cards +
  List/Today table, Library pick, garden plant popup, Parent Words.
  Leaderboard has no words, so no buttons there.
- **Today / All dates:** My Words scope toggle (📅 Today / All dates) +
  🃏 Cards / ☰ List view with search, level/category filters, sort,
  50/page pagination; Today rows show review/meaning/spelling status.
  Home priority card's 📅 Today's Words link opens the Today scope.

Say-it trial pronunciation evaluation lives in `js/lib/sayit.js` (recognition → fuzzy score; record/playback fallback; privacy notice in UI/Settings).
