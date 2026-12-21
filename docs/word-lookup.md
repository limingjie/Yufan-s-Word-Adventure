# Word Lookup — fast parallel race, shared module

> Detail doc for [AGENTS.md](../AGENTS.md). The add-word dictionary lookup flow.

`js/lib/lookup.js` is the single lookup implementation used by both add-word
drawers (`pages/word-list.js`, `pages/parent-words.js`). All APIs are called
directly from the browser (CORS, no keys, no backend).

## How it works

`lookupWord(word, { onProgress, knownWords, preferredChinese,
preferredExample })` races four sources concurrently (each
AbortController-limited to 2.5 s). `onProgress(snapshot)` fires as each
source lands, so the drawer fills in without waiting for the slowest
source:

1. **freedictionaryapi.com** (Wiktionary): US/UK IPA, per-sense
   definitions with that sense's Chinese translation, example,
   synonyms/antonyms and quotes, word forms per POS entry.
2. **dictionaryapi.dev**: IPA, per-definition example/synonyms/antonyms
   (meaning-level synonym lists are POS-wide and are not used). Its
   `phonetics` audio URLs are dropped — its media host 404s them.
3. **MyMemory** `en|zh-CN`: whole-word Chinese translation (fallback).
4. **zh.wiktionary.org** extract: Chinese fallback line.

- **Same-sense bundles (atomic):** every dictionary sense becomes one
  candidate carrying only its own POS, definition, Chinese, example,
  synonyms/antonyms and quotes (`fromFreeDictionary` /
  `fromDictionaryApi` in `lookup.js`, validation in pure
  `js/lib/sense.js`). The best candidate is applied as a unit —
  sense fields are never merged field-by-field across sources or
  senses, which used to produce e.g. noun POS + adjective definition +
  verb example for polysemes like *content/credit/integrity/absorb*.
  `english_definition` is therefore the single chosen sense,
  `(pos)`-prefixed. Scoring (`scoreSenseCandidate`): a candidate whose
  Chinese matches `preferredChinese` (the curated pack meaning, passed
  by Library add) wins outright, so the English side teaches the same
  sense as the curated Chinese/example; otherwise completeness (own
  Chinese, own example) beats raw source order, and a whole-word
  fallback translation aligning with a candidate's own Chinese prefers
  that candidate. Whole-word translation (MyMemory/zh.wiktionary) only
  fills Chinese when the chosen sense has no translation of its own.
  Non-sense fields (IPA, audio, word forms for the chosen POS) still
  fill gaps progressively. Lemma/compound fallbacks replace the sense
  bundle atomically too.
- **Sense rejection:** archaic/obsolete/dated senses (tag or
  `(archaic)`-style label) and form-of definitions ("Plural of …",
  "Alternative form of …") are dropped; thesaurus-list examples
  ("Near-synonym: …", "Holonyms: …", comma term lists) never become
  the example sentence; Chinese candidates must be clean CJK (below).
  Synthetic coverage: `node scripts/test-sense.mjs`.
- **Cache:** in-memory + `localStorage` (`lookupCache:v6`, 7-day TTL, capped
  300 entries; v6 purged v5's mixed-sense bundles). The preferred
  Chinese meaning is part of the cache key, so a noun-sense bundle
  cached for one pack cannot serve an adjective-sense pack entry. Repeat lookups are instant. Typing pause (500 ms) or blur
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
  first-word dictionary hint, labelled `(firstword) definition`. The
  phrase's POS is not claimed to be the first word's POS — it stays
  unset for the learner/parent to choose.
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
- **Chinese sanity (`js/lib/sense.js`):** lookup/import candidates
  (`cleanChinese`) must be CJK with Chinese punctuation only — non-CJK
  garbage (Latin/kana/hangul, mixed-script fragments, Wiktionary meta
  lines) is rejected whole so another source can supply a clean
  meaning; `Traditional /Simplified` keeps the simplified part and a
  trailing parenthesised pinyin note is stripped. At save,
  `sanitizeChinese` enforces Chinese-only in both drawers and in
  `db.js` `addWord`/`updateWord` (the parent drawer previously had no
  such check), and `cleanExample` turns thesaurus-junk examples into
  no example. Import paths (`custom-packs.js` `normalizeEntries`, hence
  community packs too) drop garbage Chinese/example fields to empty so
  lookup fills them, and report the drop; Library add sanitizes curated
  values the same way and passes them as the sense preference.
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
