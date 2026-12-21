# UI: Word Card, Rules & Responsiveness

> Detail doc for [AGENTS.md](../AGENTS.md). The word-list card UI plus the global
> UI rules and responsive requirements.

## Word Card UI (`word-list.js`)

### Sort & Filter controls

- **Word count:** nowrap count pill beside the "My Words" heading (`N words`).
- **Scope vs view:** scope toggle 📅 Today / All dates is separate from view toggle 🃏 Cards / ☰ List; changing scope never forces a view.
- **Sort:** one compact select (Newest first / A–Z / By level).
- **Date filter:** `📅 Pick a date` opens an inline calendar picker; selecting a date filters words by `created_at`; active filter shown as a chip with ✕ to clear
- Calendar picker computes word activity from already-loaded `allWords` — no extra DB call

### Home contribution calendar

- GitHub-style grid on learner Home; shade = **learning activity that day
  (words added + tests done)**, labelled under the grid, tooltip breaks
  down words/tests, counts bucketed by **local** day (same as missions/streak).
- Data via `getContributionCalendar()` in `js/db.js`, which **paginates**
  (`fetchAllRows`, stable timestamp+id order). An unpaginated select caps
  at 1000 rows and, through the `created_at DESC` index, returned only the
  newest ~1000 words — earlier months rendered grey for big learners
  (fixed 2026-12-20; streak + parent month calendar paginated too).

### Word card layout

Cards are rich study cards, visible without a tap: word + part of speech +
level badge, US/UK IPA pronunciation chips (`pronButtonsHtml()` /
`bindPronButtons()` in `js/lib/lookup.js`, preferred accent first per
Settings), 🇨🇳 Chinese, English meaning, example, category/date/today-status
chips, Edit/Delete; forms/extra definitions/synonyms/quotes sit behind
"More ▾". List view is the dense paginated table (word/IPA, pronounce, 中文,
level, category, added, today status, actions). Pronunciation attribution
is one footer line for the page, not per row.

### Word card body order

1. Word forms chips (past, past part., 3rd, -ing, pl., comp., superl.) — **top**
2. English definitions (numbered list if multi-line, plain text if single)
3. Chinese definition
4. Synonyms / Antonyms (comma-separated, small text)
5. Example sentence (italic) — sits directly **above** quotes
6. Quotes (up to 2, blockquote style)
7. Category (if not "general")

The add-word drawer matches this order (Example directly above Quotes in the "More details" section). It also puts **Part of speech above the definitions and always visible** (no longer inside "More details"), and **Part of speech, Definitions and Chinese are mandatory** on save. The Chinese field accepts **Chinese characters only**: the field is *not* filtered while typing (so an IME's in-progress pinyin isn't destroyed) — instead `zhOnly()` strips all ASCII (Latin letters/digits/punctuation) at **save/update** time. So an English word can't leak in to give away spelling-quiz answers; if a learner typed only ASCII it's stripped to empty and the mandatory-Chinese check blocks the save.

---

## UI Rules

- **Learner-facing views:** large text, large touch targets (min 44px), friendly empty states; dense tables only as the opt-in My Words List view
- **Parent dashboard:** can be more information-dense; use Chart.js from CDN for charts
- **Empty states:** always show a prompt to act, never a blank screen (e.g. "No words yet — add your first word!")
- **Errors:** plain language, never technical (e.g. "That word wasn't found. You can type the definition yourself.")
- **Language:** all UI in English; Chinese appears only in word definition fields
- **No purple in links/buttons.** `--secondary-color` is slate blue-gray (`#64748b`, hover `#475569`) — drives every `.btn-secondary` and many text labels (IPA, stat labels, leaderboard rank, review POS). The XP/Sunlight chip is light green (`.xp-chip`) and its progress bar (`.xp-mini-fill`) is a green gradient; the `meaning` mission accent is rose. (The lone purple confetti sparkle in `celebrate.js` is decorative and intentionally kept.)
- **Round icon chips.** The `?` help button (`.help-btn`, home + garden) is a fixed 30px perfect circle — it opts out of the global button padding and the mobile `min-height:44px` rule so it stays round on phones. Avatar-picker cells (`.cell-box`) likewise opt out of the mobile min-height rule and use `align-items:start` so every emoji/color block is an equal square.

### Responsiveness

The app must be fully usable on a smartphone. Apply these rules everywhere:

- `index.html` must include `<meta name="viewport" content="width=device-width, initial-scale=1">`
- Write CSS mobile-first: base styles target narrow screens, `@media (min-width: 640px)` for wider layouts
- Use `max-width` + `margin: auto` on a single `.container` wrapper — never fixed pixel widths on layout elements
- Flex and grid layouts only; no absolute positioning for flow elements
- Tap targets (buttons, links, inputs) must be at least 44×44px
- Font sizes: minimum 16px for body text (prevents iOS auto-zoom on input focus), 20px+ for primary actions
- Avoid hover-only interactions — all interactions must work with touch
- Quiz answer buttons and review cards must be full-width on mobile, multi-column on desktop
- IPA text may use a smaller font (14px) but must remain readable

### Tiny Lander iPad-First Controls (`pages/tiny-lander.js`)

- Designed for iPad Safari landscape first (`1024×768` to `1366×1024`), with portrait showing a non-blocking rotate hint above a scaled 16:9 canvas, plus phone and desktop support.
- Thumb controls use Pointer Events with per-`pointerId` tracking (`pointerdown` / `pointerup` / `pointercancel` / `lostpointercapture` + `setPointerCapture`) so holding `THRUST` (bottom-right, `>= 72px`) and tapping/holding `◀`/`▶` (bottom-left, `>= 72px`) works simultaneously in any press/release order.
- `.tl-stage` uses `touch-action: none`, `overscroll-behavior: none`, `user-select: none`, `-webkit-touch-callout: none`, and passive-false `touchstart`/`touchmove` `preventDefault()` on the playfield to prevent Safari scrolling, double-tap zoom, or pull-to-refresh while keeping overlays clickable.
- All menu/top-bar/overlay buttons are `>= 48px` touch targets, and `:hover` effects are scoped to `@media (hover: hover)` so touch taps never stick.

### Garden Squishy Touch (`js/lib/garden3d.js`)

- Squishies are tapped directly in the 3D garden (whole footprint cell is the
  fallback target, like plants/structures — no small hit areas).
- A tap is <6px movement and <400ms; moving ≥6px hands the gesture to camera
  orbit, and Arrange mode taps select/move instead of squishing.
- Press-and-hold (≥420ms, still) squashes a squishy until release; holding
  the Giant Cat makes it purr. Sounds respect the garden 🔊 mute toggle and
  only start after a user gesture (iPad Safari autoplay rules).

### Shop Dense Blocks + Settings Entry

- Garden Shop goods are dense square-ish blocks: 3 columns on iPhone, 4–5 on
  iPad, 6–8 on desktop, square thumbnail, compact name/price/footprint/Owned
  badges, Buy/stepper targets at least 40px; search + category chips stay
  sticky, unaffordable items show "Need N more 🪙".
- Settings lives in the avatar menu for both roles (Profile / Settings /
  Privacy / Pronunciation / Sound / Help / quiet two-step Logout); there is
  no Settings tab and no loud Logout button. See Navbar note at the end.

Onboarding/topic UI (2026-12-20): welcome cards are a centered modal
(44px+ targets, dots, Skip, Back/Next); topic packs are a 2-column
grid on iPhone (4 on wider screens) with progress bars and 44px add
buttons; no purple.

Library tab (2026-12-20, Mingjie): the full word library (57 packs)
moved off Home to its own learner tab 📚 Library (`#/learner/library`)
so Home stays focused on missions; Decision 9 amended accordingly.
Home keeps one compact prompt card (recommended pack + progress).
The Add mission, My Words, and the Add Word drawer all prompt
"Pick from Word Library" with the learner's recommended pack; after a
manual save below today's goal the drawer suggests a Library top-up.
Nav fit: iPhone collapses to the hamburger menu (<=699px); iPad portrait
(700–1024px, incl. 768×1024) always shows the five tabs in one
scrollable row (never hidden behind the hamburger), <=900px hides the
username, and the avatar stays on the same row.
Library extend (2026-12-20): My Words header has
"📚 Add from Library" beside + Add Word. Library tab gains an
"Extend the library" panel (Create/import + Template), ⭐ My Packs
group first, custom cards with Edit/Export/Delete, and a pack editor
sheet (name/icon/subtitle/level, paste list or JSON, file import,
AI-prompt copy helper), all 44px+ and iPhone-stacked.

My Words redesign (2026-12-20): one toolbar — title + count pill,
single "📚 Add from Library" button (recommended pack + tiny progress
bar as subtitle, no duplicate prompt card), + Add Word; search;
scope toggle (📅 Today / All dates) separate from view toggle
(🃏 Cards / ☰ List); compact Sort select (Newest/A–Z/Level),
"📅 Pick a date" calendar filter, Level/Category selects inline.
Cards are rich study cards (word, part of speech, US/UK IPA
pronunciation, Chinese, English meaning, example, level/category/
date/today-status chips, Edit/Delete; forms/extra definitions/
synonyms/quotes behind "More ▾"), 2-column on iPad. List is a dense
paginated table with the same actions. Pronunciation attribution is
one footer line, not per row.

### Rich Leaderboard

- Learner progress cards (2 columns on wider screens, 1 column on iPhone)
  show avatar/name, gardener rank + Sunlight progress, coins, total/mastered
  words, streak, today's added words and mission completion, Retention 7d+,
  garden plants/items, badges/latest badge names, last-active day, accuracy,
  and paired new-vs-review 7-day bars on separate scales (🌱 new / 🔁 reviews,
  never a combined total). Coins show remaining balance and earned total;
  sort covers coins left and coins earned. 🏡 Visit garden appears only when
  the learner opted in (`garden_public`), otherwise 🔒 Private garden and
  garden-derived numbers are masked.
- Period tabs are All time / This week / Today; the sort menu can rank by
  Sunlight, week/today activity, words, mastered, streak, coins, missions,
  or retention. Tabs and sort controls are at least 44px tall.
- Privacy: learners see public learners plus themselves; parents see all.
  No email is selected. Daily goals are own/parent-only in RLS, so another
  learner's mission count is labelled as an estimate using standard goals.

Home priority card (2026-12-20, Mingjie): Today's Words, Add from
Library, and the mission list merge into ONE card. Primary CTA is the
next best action in priority order — add words (Open Library with the
recommended pack, Add manually secondary) until the daily target,
then review today's words, meaning/spelling/bonus quiz, older-word
practice, and finally Tiny Lander / Garden / bonus words when all
missions are done. All missions stay visible as a compact checklist
(status, current/target, accuracy, mini bar; locked rows inert,
unlocked rows tappable). 📅 Today's Words (N) is retained as a
secondary link. Separate Tiny Lander / first-squishy cards are gone;
their state is the primary CTA or a footer note inside the card.

- Navbar (2026-12-20): brand + tabs (Home / My Words / Library / Garden /
  Leaderboard) + avatar only. Settings, Privacy, Pronunciation accent,
  Sound, Help and quiet two-step Logout live in the avatar dropdown;
  no Settings tab, no loud Logout button. Settings page sections:
  Profile / Pronunciation / Sound / Appearance (garden climate) /
  Daily goals (learner read-only) / Privacy / Account password / Help /
  Credits. Pronunciation accent preference is device-local
  (`js/lib/prefs.js`, US default, preferred chip first); Sound and
  climate reuse garden storage (`audio.js` / `sky.js`) so controls sync.

- Avatar picker (emoji + background color, `js/lib/avatar-picker.js`) lives
  inline in Settings → Profile; Home avatar and the navbar avatar menu
  (👤 Profile) deep-link there. Navbar avatar click opens the menu only.

- Settings toggles (2026-12-20): Privacy, Sound and Appearance all use
  one switch component (`input.setting-switch`, native checkbox with
  `role="switch"`, 52×32, green when on). Rows top-align so a long
  description never pushes its switch to mid-paragraph; volume sliders
  sit outside the switch label so dragging cannot toggle sound.

Flow/delight (deferred #3a/#4): shop purchases of placeables show an
"Added to tray · Place now → / Keep shopping" card (Place now closes
the shop into Arrange, bought item preselected, tap a square to place;
bulk chains with the remaining count in the tray; squishy/bun
customise prompt after placing; arrival bounce + sparkle + soft pop in
the garden — see docs/garden.md). On Home, completing all missions
celebrates **once per day per learner** (localStorage-gated confetti +
"All done today" toast + Tiny Lander entry pulse), and reaching a
**7/30/100-day streak** shows a badge-style milestone celebration once
per streak with the streak days gold-ringed on the activity calendar
(milestone day stronger-ringed). Confetti/pulse respect
prefers-reduced-motion; no new currency or badges.

Chrome quick wins (2026-12-20): login background and logo/favicon are
slate→teal gradients (no purple anywhere in login/logo; the decorative
confetti sparkle above is the only purple kept). Garden topbar/toolbar,
arrange tray, item panel and nav pad use pastel cream/teal chrome in
day mode and deep teal-slate at night, with AA text contrast both ways.
Home shows the priority/missions card above the activity calendar.
Awards is also linked from the avatar menu (learner) and from the
leaderboard badge count on your own card. Main pages (Home, My Words,
Library, Leaderboard, Garden, Parent dashboard) show a shared
skeleton/spinner (`js/lib/loading.js` `showLoading`) while loading;
after 15s still loading it offers plain-language error + Retry instead
of a blank screen.
