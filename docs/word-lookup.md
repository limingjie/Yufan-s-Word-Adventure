# Word Lookup — fast parallel race, shared module

> Detail doc for [CLAUDE.md](../CLAUDE.md). The add-word dictionary lookup flow.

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
2. **dictionaryapi.dev**: IPA, real pronunciation audio URLs from `phonetics`
   (US/UK classified), definitions/example/synonyms/antonyms.
3. **MyMemory** `en|zh-CN`: Chinese translation.
4. **zh.wiktionary.org** extract: Chinese fallback line.

- **Cache:** in-memory + `localStorage` (`lookupCache:v3`, 7-day TTL, capped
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
- **Pronunciation:** dictionaryapi.dev audio first, then the
  `…/pronunciations/en/{word}-us|uk.mp3` probe pattern, else the US/UK
  buttons fall back to `speechSynthesis` TTS (en-US / en-GB). Buttons always
  show after a lookup.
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
