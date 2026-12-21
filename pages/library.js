// Word Library tab — full pack grid lives here so Home stays uncrowded.
import { getCurrentUser } from "../js/auth.js";
import { getDailyProgress, getLearnerSettings } from "../js/db.js";
import { mountWordLibrary } from "../js/lib/library-ui.js";
import { ALL_PACKS } from "../js/lib/topics.js";
import { loadCustomPacks } from "../js/lib/custom-packs.js";
import { loadCachedCommunityPacks } from "../js/lib/community-packs.js";
import { showLoading } from "../js/lib/loading.js";

export async function render(container) {
    showLoading(container, { label: "Loading the library…", onRetry: () => render(container) });
    const [user, settings] = await Promise.all([getCurrentUser(), getLearnerSettings()]);
    const daily = await getDailyProgress(user?.id, settings);
    const allPacks = [...loadCachedCommunityPacks(user?.id), ...loadCustomPacks(user?.id), ...ALL_PACKS];
    const totalWords = allPacks.reduce((n, p) => n + p.words.length, 0);
    const leftToday = Math.max(0, settings.dailyNewWords - daily.wordsAdded);

    container.innerHTML = `
        <div style="max-width:900px;margin:0 auto">
            <div class="library-head">
                <h2 style="margin:0">📚 Word Library</h2>
                <span class="library-head-sub" id="libraryCounts">${allPacks.length} packs · ${totalWords} words · goal ${settings.dailyNewWords}/day</span>
            </div>
            <p class="library-intro">
                ${leftToday > 0
                    ? `You need <strong>${leftToday} more word${leftToday === 1 ? "" : "s"}</strong> to reach today's goal. One tap adds today's words with Chinese meanings — or browse a pack and pick your own. The rest waits for tomorrow.`
                    : `Today's goal is met 🎉 — anything you add now is bonus ⭐ and earns extra coins and Sunlight.`}
            </p>
            <div id="libraryRoot"></div>
            <p class="library-foot">Prefer your own words? <a href="#/learner/words">Add a word manually →</a> · Extend the library with <strong>👥 Community Lists</strong> above: paste a list, import a file, copy the AI topic prompt, or create a list from your words — shared with everyone by default.</p>
        </div>`;

    await mountWordLibrary(container.querySelector("#libraryRoot"), { user, settings, daily });
}
