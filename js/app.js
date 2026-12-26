(() => {
    "use strict";

    const STORAGE_KEY_SETTINGS = "moses-says:settings:v1";
    const STORAGE_KEY_BEST_PREFIX = "moses-says:best:";

// Difficulty presets mapping directly to pad counts.
    const DIFFICULTIES = {
        easy: {label: "Easy", padCount: 4},
        medium: {label: "Medium", padCount: 6},
        hard: {label: "Hard", padCount: 9},
    };

// Valid speed & score multipliers.
    const SPEED_LEVELS = [1, 2, 3];

// Base timings match MosesSaysGui.java; divided by the active speed multiplier (1x / 2x / 3x).
    const BASE_TIMING = {
        baseTone: 460,
        minTone: 220,
        stepDrop: 20,
        gap: 140,
        goodWait: 700,
        startWait: 550,
    };

// 9 maximally distinct pastel colors, always applied in this exact order (1..9).
// Easy uses 1-4, Medium uses 1-6, Hard uses 1-9.
    const DEFAULT_PALETTE = [
        "#F79AA0", // 1: Pastel Watermelon Red
        "#8CC4F8", // 2: Pastel Sky Blue
        "#8EE5B0", // 3: Pastel Mint Green
        "#F9E485", // 4: Pastel Butter Yellow
        "#C3A6F7", // 5: Pastel Lavender
        "#F8B986", // 6: Pastel Apricot Orange
        "#7EE4E8", // 7: Pastel Aqua Cyan
        "#F6A8DC", // 8: Pastel Bubblegum Pink
        "#C5E88A", // 9: Pastel Soft Lime
    ];

    const DEFAULT_SETTINGS = {
        difficulty: "easy",
        speed: 1,
        volume: 70,
    };

    const MAX_VISIBLE_DOTS = 16;

// --- Color helpers ---

    function hexToRgb(hex) {
        const clean = hex.replace("#", "");
        const num = parseInt(clean, 16);
        return {
            r: (num >> 16) & 255,
            g: (num >> 8) & 255,
            b: num & 255,
        };
    }

    function rgbToHex(r, g, b) {
        const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
        return (
            "#" +
            [clamp(r), clamp(g), clamp(b)]
                .map((v) => v.toString(16).padStart(2, "0"))
                .join("")
        );
    }

    function shadeHex(hex, factor) {
        const {r, g, b} = hexToRgb(hex);
        if (factor >= 0) {
            return rgbToHex(r + (255 - r) * factor, g + (255 - g) * factor, b + (255 - b) * factor);
        }
        const mul = 1 + factor;
        return rgbToHex(r * mul, g * mul, b * mul);
    }

    function getContrastColor(hex) {
        const {r, g, b} = hexToRgb(hex);
        const y = 299 * r + 587 * g + 114 * b;
        return y >= 158000 ? "#1e293b" : "#ffffff";
    }

// --- Storage helpers ---

    function hasDifficulty(key) {
        return Object.prototype.hasOwnProperty.call(DIFFICULTIES, key);
    }

    function writeStorage(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch {
            // Ignore storage quota / privacy mode errors.
        }
    }

    function loadSettings() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
            if (!raw) return {...DEFAULT_SETTINGS};
            const parsed = JSON.parse(raw);
            const difficulty = hasDifficulty(parsed.difficulty)
                ? parsed.difficulty
                : DEFAULT_SETTINGS.difficulty;
            const speed = SPEED_LEVELS.includes(parsed.speed)
                ? parsed.speed
                : parsed.fastMode === true
                    ? 2
                    : DEFAULT_SETTINGS.speed;
            const volume =
                typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
                    ? Math.max(0, Math.min(100, Math.round(parsed.volume)))
                    : parsed.muted === true
                        ? 0
                        : DEFAULT_SETTINGS.volume;
            return {difficulty, speed, volume};
        } catch {
            return {...DEFAULT_SETTINGS};
        }
    }

    const saveSettings = (settings) => writeStorage(STORAGE_KEY_SETTINGS, JSON.stringify(settings));

    function loadBestScore(modeKey) {
        try {
            const raw = localStorage.getItem(`${STORAGE_KEY_BEST_PREFIX}${modeKey}`);
            const val = parseInt(raw || "0", 10);
            return Number.isFinite(val) && val > 0 ? val : 0;
        } catch {
            return 0;
        }
    }

    const saveBestScore = (modeKey, score) => writeStorage(`${STORAGE_KEY_BEST_PREFIX}${modeKey}`, String(score));

// --- Game Controller ---

    const dom = {
        stage: document.getElementById("stage"),
        padGrid: document.getElementById("padGrid"),
        roundValue: document.getElementById("roundValue"),
        scoreValue: document.getElementById("scoreValue"),
        bestValue: document.getElementById("bestValue"),
        modeBadge: document.getElementById("modeBadge"),
        statusPill: document.getElementById("statusPill"),
        statusText: document.getElementById("statusText"),
        progressTrack: document.getElementById("progressTrack"),
        maxKeyHint: document.getElementById("maxKeyHint"),

        startOverlay: document.getElementById("startOverlay"),
        startDifficultyControl: document.getElementById("startDifficultyControl"),
        startSpeedControl: document.getElementById("startSpeedControl"),
        playBtn: document.getElementById("playBtn"),

        gameOverOverlay: document.getElementById("gameOverOverlay"),
        newBestBadge: document.getElementById("newBestBadge"),
        gameOverSubtitle: document.getElementById("gameOverSubtitle"),
        summaryScore: document.getElementById("summaryScore"),
        summaryCompleted: document.getElementById("summaryCompleted"),
        summaryBest: document.getElementById("summaryBest"),
        replaySeqBtn: document.getElementById("replaySeqBtn"),
        playAgainBtn: document.getElementById("playAgainBtn"),

        speedControl: document.getElementById("speedControl"),
        volumeControl: document.getElementById("volumeControl"),
        volumeSlider: document.getElementById("volumeSlider"),
        muteBtn: document.getElementById("muteBtn"),
        soundOnIcon: document.getElementById("soundOnIcon"),
        soundOffIcon: document.getElementById("soundOffIcon"),
        restartBtn: document.getElementById("restartBtn"),
        controlsToggleBtn: document.getElementById("controlsToggleBtn"),
        controlsPanel: document.getElementById("controlsPanel"),
        difficultyControl: document.getElementById("difficultyControl"),
    };

    const state = {
        settings: loadSettings(),
        engine: null,
        sound: new SoundEngine(),
        playerInput: [],
        acceptingInput: false,
        phase: "idle", // "idle" | "watching" | "input" | "transition" | "gameover" | "replaying"
        runId: 0,
        score: 0,
        pendingPoints: 0,
        bestScore: 0,
        isNewBest: false,
        lastFailedAt: -1,
        padButtons: [],
        padTimers: new Map(),
        wrongFlashTimer: null,
        lastNonZeroVolume: 70,
    };

    function currentDifficulty() {
        return DIFFICULTIES[state.settings.difficulty] || DIFFICULTIES.easy;
    }

    function currentPadCount() {
        return currentDifficulty().padCount;
    }

    function bestScoreKey() {
        return state.settings.difficulty;
    }

    function activeTiming() {
        const divisor = state.settings.speed || 1;
        return {
            baseTone: Math.round(BASE_TIMING.baseTone / divisor),
            minTone: Math.round(BASE_TIMING.minTone / divisor),
            stepDrop: Math.round(BASE_TIMING.stepDrop / divisor),
            gap: Math.round(BASE_TIMING.gap / divisor),
            goodWait: Math.round(BASE_TIMING.goodWait / divisor),
            startWait: Math.round(BASE_TIMING.startWait / divisor),
        };
    }

    state.engine = new MosesSaysEngine(currentPadCount());
    state.sound.setVolume(state.settings.volume);
    if (state.settings.volume > 0) {
        state.lastNonZeroVolume = state.settings.volume;
    }
    state.bestScore = loadBestScore(bestScoreKey());

    function sleep(ms, expectedRunId) {
        return new Promise((resolve) => {
            window.setTimeout(() => {
                resolve(state.runId === expectedRunId);
            }, ms);
        });
    }

    function cancelActiveRun() {
        state.runId += 1;
        state.acceptingInput = false;
        state.sound.cancelFail();
        for (const timer of state.padTimers.values()) {
            window.clearTimeout(timer);
        }
        state.padTimers.clear();
        if (state.wrongFlashTimer !== null) {
            window.clearTimeout(state.wrongFlashTimer);
            state.wrongFlashTimer = null;
        }
        for (const btn of state.padButtons) {
            btn.classList.remove("lit", "wrong-flash");
        }
        return state.runId;
    }

    function setStatus(text, visualState = "idle") {
        dom.statusText.textContent = text;
        dom.statusPill.dataset.state = visualState;
    }

    function updateHeader() {
        const diff = currentDifficulty();
        const speedTag = state.settings.speed > 1 ? ` \u00b7 ${state.settings.speed}\u00d7` : "";
        dom.modeBadge.textContent = `${diff.label} \u00b7 ${diff.padCount} Pads${speedTag}`;
        dom.roundValue.textContent = String(state.engine.getSizeOfSequence());
        dom.scoreValue.textContent = String(state.score);
        dom.bestValue.textContent = String(state.bestScore);
        dom.maxKeyHint.textContent = String(diff.padCount);

        const isMuted = state.settings.volume === 0;
        dom.volumeControl.classList.toggle("is-muted", isMuted);
        dom.volumeSlider.value = String(state.settings.volume);
        dom.volumeSlider.style.setProperty("--vol-pct", `${state.settings.volume}%`);
        dom.muteBtn.setAttribute("aria-pressed", String(isMuted));
        dom.soundOnIcon.classList.toggle("hidden", isMuted);
        dom.soundOffIcon.classList.toggle("hidden", !isMuted);

        dom.restartBtn.disabled = state.phase === "idle";
    }

    function updateProgressDots() {
        const total = state.engine.getSizeOfSequence();
        const done = state.playerInput.length;

        if (state.phase === "idle" || total === 0) {
            dom.progressTrack.replaceChildren();
            return;
        }

        const frag = document.createDocumentFragment();
        const startIndex = Math.max(0, total - Math.min(total, MAX_VISIBLE_DOTS));

        if (startIndex > 0) {
            const label = document.createElement("span");
            label.className = "progress-overflow";
            label.textContent = `${done}/${total}`;
            frag.appendChild(label);
        }

        for (let i = startIndex; i < total; i++) {
            const dot = document.createElement("span");
            dot.className = "progress-dot";
            if (i === state.lastFailedAt) {
                dot.classList.add("wrong");
            } else if (i < done) {
                dot.classList.add("done");
            } else if (i === done && state.phase === "input") {
                dot.classList.add("current");
            }
            frag.appendChild(dot);
        }

        dom.progressTrack.replaceChildren(frag);
    }

    const GRID_DIMENSIONS = {
        4: {cols: 2, rows: 2},
        9: {cols: 3, rows: 3},
    };

    function applyGridLayout() {
        const count = currentPadCount();
        const dims = GRID_DIMENSIONS[count];
        if (!dims) {
            dom.padGrid.style.gridTemplateColumns = "";
            dom.padGrid.style.gridTemplateRows = "";
            return;
        }
        dom.padGrid.style.gridTemplateColumns = `repeat(${dims.cols}, minmax(0, 1fr))`;
        dom.padGrid.style.gridTemplateRows = `repeat(${dims.rows}, minmax(0, 1fr))`;
    }

    function buildPizzaSlicePath(cx, cy, innerR, outerR, startDeg, endDeg) {
        const toRad = (deg) => (deg * Math.PI) / 180;
        const x1 = cx + outerR * Math.cos(toRad(startDeg));
        const y1 = cy + outerR * Math.sin(toRad(startDeg));
        const x2 = cx + outerR * Math.cos(toRad(endDeg));
        const y2 = cy + outerR * Math.sin(toRad(endDeg));
        const x3 = cx + innerR * Math.cos(toRad(endDeg));
        const y3 = cy + innerR * Math.sin(toRad(endDeg));
        const x4 = cx + innerR * Math.cos(toRad(startDeg));
        const y4 = cy + innerR * Math.sin(toRad(startDeg));
        const largeArc = endDeg - startDeg > 180 ? 1 : 0;

        return [
            `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
            `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
            `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
            `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
            "Z",
        ].join(" ");
    }

    function svgEl(tag, attrs, parent) {
        const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
        if (attrs) {
            for (const [k, v] of Object.entries(attrs)) {
                el.setAttribute(k, String(v));
            }
        }
        if (parent) parent.appendChild(el);
        return el;
    }

    function bindPadPointer(el, id) {
        el.addEventListener("pointerdown", (e) => {
            if (e.button !== 0 && e.pointerType === "mouse") return;
            handlePlayerPress(id, e);
        });
    }

    function renderPizzaWheel(count) {
        const size = 600;
        const cx = size / 2;
        const cy = size / 2;
        const outerR = 278;
        const innerR = 46;
        const gapDeg = 3.2;
        const sliceDeg = 360 / count;
        const startOffset = -90; // Slice 1 starts at 12 o'clock

        const svg = svgEl("svg", {
            viewBox: `0 0 ${size} ${size}`,
            class: "pizza-wheel",
            role: "group",
            "aria-label": "Moses Says pizza slice pads",
        });

        const defs = svgEl("defs", null, svg);

        // Subtle dark outer tray circle
        svgEl("circle", {cx, cy, r: outerR + 12, class: "pizza-tray"}, svg);

        for (let id = 1; id <= count; id++) {
            const baseColor = DEFAULT_PALETTE[(id - 1) % DEFAULT_PALETTE.length];
            const inkColor = getContrastColor(baseColor);
            const noteName = NOTE_NAMES[id - 1] || "";
            const gradId = `slice-grad-${id}`;

            const grad = svgEl("radialGradient", {
                id: gradId,
                cx: "50%",
                cy: "50%",
                r: "55%",
                gradientUnits: "userSpaceOnUse",
                fx: cx,
                fy: cy,
            }, defs);
            svgEl("stop", {offset: "15%", "stop-color": shadeHex(baseColor, 0.24)}, grad);
            svgEl("stop", {offset: "85%", "stop-color": baseColor}, grad);
            svgEl("stop", {offset: "100%", "stop-color": shadeHex(baseColor, -0.09)}, grad);

            const a0 = startOffset + (id - 1) * sliceDeg + gapDeg / 2;
            const a1 = startOffset + id * sliceDeg - gapDeg / 2;
            const midRad = (((a0 + a1) / 2) * Math.PI) / 180;
            const labelR = (innerR + outerR) * 0.56;
            const lx = cx + labelR * Math.cos(midRad);
            const ly = cy + labelR * Math.sin(midRad);

            const group = svgEl("g", {
                class: "pad pizza-slice",
                role: "button",
                tabindex: "0",
                "aria-label": `Pad ${id}${noteName ? `, note ${noteName}` : ""}`,
            }, svg);
            group.dataset.id = String(id);
            group.style.setProperty("--pad-base", baseColor);
            group.style.setProperty("--pad-glow", shadeHex(baseColor, 0.15));
            group.style.setProperty("--pad-ink", inkColor);

            svgEl("path", {
                d: buildPizzaSlicePath(cx, cy, innerR, outerR, a0, a1),
                fill: `url(#${gradId})`,
                class: "slice-shape",
            }, group);

            const label = svgEl("text", {
                x: lx.toFixed(2),
                y: (ly - (noteName ? 8 : 0)).toFixed(2),
                class: "pad-label slice-label",
                fill: inkColor,
            }, group);
            label.textContent = String(id);

            if (noteName) {
                const note = svgEl("text", {
                    x: lx.toFixed(2),
                    y: (ly + 24).toFixed(2),
                    class: "pad-note slice-note",
                    fill: inkColor,
                }, group);
                note.textContent = noteName;
            }

            bindPadPointer(group, id);
            group.addEventListener("keydown", (e) => {
                if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    handlePlayerPress(id, null);
                }
            });

            state.padButtons.push(group);
        }

        // Subtle center hub button accent
        svgEl("circle", {cx, cy, r: innerR - 6, class: "pizza-hub"}, svg);
        dom.padGrid.replaceChildren(svg);
    }

    function renderPads() {
        const count = currentPadCount();
        const isPizza = count === 6;

        dom.padGrid.classList.toggle("pizza-mode", isPizza);
        state.padButtons = [];

        if (isPizza) {
            renderPizzaWheel(count);
            applyGridLayout();
            updateGridInteractiveState();
            return;
        }

        const frag = document.createDocumentFragment();
        for (let id = 1; id <= count; id++) {
            const baseColor = DEFAULT_PALETTE[(id - 1) % DEFAULT_PALETTE.length];
            const inkColor = getContrastColor(baseColor);
            const noteName = NOTE_NAMES[id - 1] || "";

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "pad";
            btn.dataset.id = String(id);
            btn.setAttribute("aria-label", `Pad ${id}${noteName ? `, note ${noteName}` : ""}`);
            btn.style.setProperty("--pad-base", baseColor);
            btn.style.setProperty("--pad-light", shadeHex(baseColor, 0.22));
            btn.style.setProperty("--pad-dark", shadeHex(baseColor, -0.1));
            btn.style.setProperty("--pad-glow", shadeHex(baseColor, 0.15));
            btn.style.setProperty("--pad-ink", inkColor);

            const label = document.createElement("span");
            label.className = "pad-label";
            label.textContent = String(id);
            btn.appendChild(label);

            if (noteName) {
                const note = document.createElement("span");
                note.className = "pad-note";
                note.textContent = noteName;
                btn.appendChild(note);
            }

            bindPadPointer(btn, id);
            btn.addEventListener("click", (e) => {
                // Allow keyboard Enter/Space activation when pad itself is focused.
                if (e.detail === 0) {
                    handlePlayerPress(id, null);
                }
            });

            state.padButtons.push(btn);
            frag.appendChild(btn);
        }

        dom.padGrid.replaceChildren(frag);
        applyGridLayout();
        updateGridInteractiveState();
    }

    function updateGridInteractiveState() {
        dom.padGrid.classList.toggle("disabled", !state.acceptingInput);
    }

    function spawnRipple(btn, pointerEvent) {
        if (btn.classList.contains("pizza-slice")) return;
        const rect = btn.getBoundingClientRect();
        const x = pointerEvent ? pointerEvent.clientX - rect.left : rect.width / 2;
        const y = pointerEvent ? pointerEvent.clientY - rect.top : rect.height / 2;

        const ripple = document.createElement("span");
        ripple.className = "pad-ripple";
        ripple.style.left = `${x}px`;
        ripple.style.top = `${y}px`;
        btn.appendChild(ripple);
        ripple.addEventListener("animationend", () => ripple.remove(), {once: true});
    }

    function flashPad(id, durationMs, pointerEvent = null) {
        const btn = state.padButtons[id - 1];
        if (!btn) return;
        const prevTimer = state.padTimers.get(btn);
        if (prevTimer !== undefined) {
            window.clearTimeout(prevTimer);
        }
        btn.classList.add("lit");
        spawnRipple(btn, pointerEvent);
        state.sound.playPad(id, durationMs);
        const timer = window.setTimeout(() => {
            state.padTimers.delete(btn);
            btn.classList.remove("lit");
        }, durationMs);
        state.padTimers.set(btn, timer);
    }

    async function flashPadBlocking(id, durationMs, expectedRunId) {
        const btn = state.padButtons[id - 1];
        if (!btn || state.runId !== expectedRunId) return false;
        btn.classList.add("lit");
        spawnRipple(btn, null);
        state.sound.playPad(id, durationMs);
        const alive = await sleep(durationMs, expectedRunId);
        btn.classList.remove("lit");
        return alive;
    }

    async function startNewGame(waitForSound = null) {
        state.sound.unlock();
        dom.startOverlay.classList.add("hidden");
        dom.gameOverOverlay.classList.add("hidden");

        const runId = cancelActiveRun();
        state.engine.setNumberOfOptions(currentPadCount());
        state.playerInput = [];
        state.score = 0;
        state.pendingPoints = 0;
        state.isNewBest = false;
        state.lastFailedAt = -1;
        state.phase = "watching";
        updateHeader();
        updateGridInteractiveState();
        updateProgressDots();
        setStatus("Get Ready...", "watching");

        await state.sound.ensureReady();
        if (waitForSound) {
            await waitForSound;
            if (state.runId !== runId) return;
        }
        const alive = await sleep(activeTiming().startWait, runId);
        if (!alive) return;
        await playCurrentRound(runId);
    }

    async function playSequence(sequence, toneMs, gapMs, expectedRunId, onStep = null) {
        for (let i = 0; i < sequence.length; i++) {
            if (onStep) onStep();
            if (!(await flashPadBlocking(sequence[i], toneMs, expectedRunId))) return false;
            if (!(await sleep(gapMs, expectedRunId))) return false;
        }
        return state.runId === expectedRunId;
    }

    async function playCurrentRound(expectedRunId) {
        if (state.runId !== expectedRunId) return;

        state.acceptingInput = false;
        state.phase = "watching";
        updateGridInteractiveState();

        const sequence = state.engine.getSequence();
        const round = sequence.length;
        const speed = activeTiming();
        const toneMs = Math.max(speed.minTone, speed.baseTone - (round - 1) * speed.stepDrop);

        state.pendingPoints = 0;
        updateHeader();
        updateProgressDots();
        setStatus("Watch Carefully...", "watching");

        let minSpeedShown = state.settings.speed;
        const finished = await playSequence(sequence, toneMs, speed.gap, expectedRunId, () => {
            minSpeedShown = Math.min(minSpeedShown, state.settings.speed);
        });
        if (!finished) return;

        // Lock points based on the speed actually shown, released only on round clear.
        state.pendingPoints = minSpeedShown;
        state.phase = "input";
        state.acceptingInput = true;
        updateGridInteractiveState();
        updateProgressDots();
        setStatus(`Your Turn! (${round} to Go)`, "input");
    }

    async function replayMissedSequence() {
        if (state.phase !== "gameover" && state.phase !== "replaying") return;
        state.sound.unlock();
        dom.gameOverOverlay.classList.add("hidden");

        const runId = cancelActiveRun();
        state.phase = "replaying";
        updateGridInteractiveState();
        setStatus("Replaying Sequence...", "watching");

        const speed = activeTiming();
        const toneMs = Math.max(speed.minTone, Math.round(360 / (state.settings.speed || 1)));

        if (!(await sleep(320, runId))) return;
        if (!(await playSequence(state.engine.getSequence(), toneMs, speed.gap, runId))) return;

        state.phase = "gameover";
        setStatus("Wrong Button!", "error");
        dom.gameOverOverlay.classList.remove("hidden");
    }

    async function handlePlayerPress(id, pointerEvent) {
        if (!state.acceptingInput || state.phase !== "input") return;

        state.sound.unlock();
        state.playerInput.push(id);
        const ok = state.engine.checkSequenceSoFar(state.playerInput);

        if (!ok) {
            const runId = cancelActiveRun();
            state.phase = "gameover";
            state.pendingPoints = 0;
            state.lastFailedAt = state.playerInput.length - 1;
            updateGridInteractiveState();
            updateProgressDots();

            const btn = state.padButtons[id - 1];
            if (btn) {
                btn.classList.add("wrong-flash");
                state.wrongFlashTimer = window.setTimeout(() => {
                    state.wrongFlashTimer = null;
                    btn.classList.remove("wrong-flash");
                }, 420);
            }

            const reachedRound = state.engine.getSizeOfSequence();
            const completed = Math.max(0, reachedRound - 1);
            if (state.score > state.bestScore) {
                state.bestScore = state.score;
                state.isNewBest = true;
                saveBestScore(bestScoreKey(), state.bestScore);
            }
            const isNewBest = state.isNewBest;

            state.sound.playFail();
            updateHeader();
            setStatus("Wrong Button!", "error");

            dom.summaryScore.textContent = String(state.score);
            dom.summaryCompleted.textContent = String(completed);
            dom.summaryBest.textContent = String(state.bestScore);
            dom.newBestBadge.classList.toggle("hidden", !isNewBest);
            dom.gameOverSubtitle.textContent =
                completed === 0
                    ? "So close! Give it another try."
                    : `Cleared ${completed} round${completed === 1 ? "" : "s"} for ${state.score} pt${state.score === 1 ? "" : "s"}.`;

            const alive = await sleep(360, runId);
            if (!alive) return;
            dom.gameOverOverlay.classList.remove("hidden");
            dom.playAgainBtn.focus();
            return;
        }

        // Valid press!
        const targetLength = state.engine.getSizeOfSequence();
        if (state.playerInput.length === targetLength) {
            const runId = cancelActiveRun();
            flashPad(id, 240, pointerEvent);
            state.phase = "transition";
            updateGridInteractiveState();

            const pointsEarned = state.pendingPoints;
            state.pendingPoints = 0;
            state.score += pointsEarned;
            if (state.score > state.bestScore) {
                state.bestScore = state.score;
                state.isNewBest = true;
                saveBestScore(bestScoreKey(), state.bestScore);
            }

            updateProgressDots();
            state.playerInput = [];
            state.engine.rollNext();
            updateHeader();
            setStatus(`Nice! +${pointsEarned} Pt${pointsEarned === 1 ? "" : "s"}`, "success");

            dom.stage.classList.remove("round-clear");
            // Reflow to retrigger round-clear animation cleanly
            void dom.stage.offsetWidth;
            dom.stage.classList.add("round-clear");

            const alive = await sleep(activeTiming().goodWait, runId);
            if (!alive) return;
            await playCurrentRound(runId);
        } else {
            updateProgressDots();
            const remaining = targetLength - state.playerInput.length;
            setStatus(`Your Turn! (${remaining} Left)`, "input");
            flashPad(id, 240, pointerEvent);
        }
    }

    function setVolumeLevel(val) {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
        if (clamped > 0) {
            state.lastNonZeroVolume = clamped;
        }
        state.settings.volume = clamped;
        state.sound.setVolume(clamped);
        saveSettings(state.settings);
        updateHeader();
    }

    function toggleMute() {
        if (state.settings.volume > 0) {
            state.lastNonZeroVolume = state.settings.volume;
            setVolumeLevel(0);
        } else {
            setVolumeLevel(state.lastNonZeroVolume || 70);
        }
    }

    function syncSegGroup(groups, isMatch) {
        groups.forEach((group) => {
            group.querySelectorAll(".seg-btn").forEach((btn) => {
                const isSelected = isMatch(btn.dataset.value);
                btn.classList.toggle("active", isSelected);
                btn.setAttribute("aria-checked", String(isSelected));
            });
        });
    }

    function syncSettingsControls() {
        syncSegGroup([dom.difficultyControl, dom.startDifficultyControl], (v) => v === state.settings.difficulty);
        syncSegGroup([dom.speedControl, dom.startSpeedControl], (v) => Number(v) === state.settings.speed);
    }

    function applyDifficulty(difficultyKey) {
        if (!hasDifficulty(difficultyKey)) return;
        if (difficultyKey === state.settings.difficulty) return;
        const wasInGame = state.phase !== "idle";
        state.settings.difficulty = difficultyKey;
        saveSettings(state.settings);
        state.bestScore = loadBestScore(bestScoreKey());

        cancelActiveRun();
        state.engine.setNumberOfOptions(currentPadCount());
        state.playerInput = [];
        state.score = 0;
        state.pendingPoints = 0;
        state.isNewBest = false;
        state.lastFailedAt = -1;

        renderPads();
        syncSettingsControls();

        if (wasInGame) {
            startNewGame();
        } else {
            state.phase = "idle";
            updateHeader();
            updateProgressDots();
            setStatus("Press Play to Begin", "idle");
            dom.gameOverOverlay.classList.add("hidden");
            dom.startOverlay.classList.remove("hidden");
        }
    }

    function applySpeed(level) {
        const num = Number(level);
        if (!SPEED_LEVELS.includes(num)) return;
        if (num === state.settings.speed) return;
        state.settings.speed = num;
        saveSettings(state.settings);
        updateHeader();
        syncSettingsControls();
    }

    function setControlsOpen(isOpen) {
        if (!dom.controlsPanel || !dom.controlsToggleBtn) return;
        dom.controlsPanel.classList.toggle("is-open", isOpen);
        dom.controlsToggleBtn.setAttribute("aria-expanded", String(isOpen));
    }

    function handleKeyDown(e) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;

        const key = e.key.toLowerCase();

        if (key === "escape" && dom.controlsPanel && dom.controlsPanel.classList.contains("is-open")) {
            setControlsOpen(false);
            return;
        }

        if (key === "m") {
            toggleMute();
            return;
        }

        if (key === "r" && state.phase !== "idle") {
            startNewGame();
            return;
        }

        if (key === " " || key === "enter") {
            const target = e.target;
            const onInteractive = target && typeof target.closest === "function" && target.closest("button, input, select, textarea, a, [role='button']");
            if (!onInteractive && (!dom.startOverlay.classList.contains("hidden") || !dom.gameOverOverlay.classList.contains("hidden"))) {
                e.preventDefault();
                startNewGame();
                return;
            }
        }

        if (key >= "1" && key <= "9") {
            const id = Number(key);
            if (id <= currentPadCount() && state.acceptingInput) {
                e.preventDefault();
                handlePlayerPress(id, null);
            }
        }
    }

// --- Event wiring ---

    dom.playBtn.addEventListener("click", () => {
        const startSoundDone = state.sound.initSoundHackForPlayer();
        startNewGame(startSoundDone);
    });
    dom.playAgainBtn.addEventListener("click", () => startNewGame());
    dom.replaySeqBtn.addEventListener("click", () => replayMissedSequence());
    dom.restartBtn.addEventListener("click", () => {
        if (state.phase === "idle") return;
        startNewGame();
    });
    if (dom.controlsToggleBtn && dom.controlsPanel) {
        dom.controlsToggleBtn.addEventListener("click", () => {
            setControlsOpen(!dom.controlsPanel.classList.contains("is-open"));
        });
    }

    function bindSegGroup(groups, handler) {
        groups.forEach((group) => {
            group.addEventListener("click", (e) => {
                const btn = e.target.closest(".seg-btn");
                if (btn) handler(btn.dataset.value);
            });
        });
    }

    bindSegGroup([dom.speedControl, dom.startSpeedControl], applySpeed);
    bindSegGroup([dom.difficultyControl, dom.startDifficultyControl], applyDifficulty);

    dom.muteBtn.addEventListener("click", () => toggleMute());
    dom.volumeSlider.addEventListener("input", (e) => setVolumeLevel(e.target.value));

    window.addEventListener("keydown", handleKeyDown);

// --- Boot ---
    syncSettingsControls();
    updateHeader();
    renderPads();
    updateProgressDots();
})();
