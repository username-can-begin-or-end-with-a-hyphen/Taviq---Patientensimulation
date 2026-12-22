
"use strict";

// =========================================
// SIMULATION HUB
// =========================================

let sessions = [];
let selectedSession = null;

// Sitzungsabfragen werden serialisiert. Bei einer Aktualisierung während
// eines laufenden Requests wird genau ein weiterer Abruf vorgemerkt.
let sessionsLoadPromise = null;
let sessionsRefreshQueued = false;
let sessionsRequestSequence = 0;

// Formular- und Beitrittsaktionen dürfen pro Tab nur einmal gleichzeitig laufen.
let createInFlight = false;
let createRequestKey = null;
let joinInFlight = false;
let caseTemplateLoadSequence = 0;
let caseTemplateById = new Map();
let selectedCaseTemplateId = null;
let pendingCaseTemplateId = null;
let caseTemplateCatalogReady = false;
let caseTemplateLoadResult = null;
const setTranslatedText = (element, key, params = {}) =>
    window.TaviqI18n.setText(element, key, params);
const FAVORITE_CASE_TEMPLATES_KEY = "taviq.favoriteCaseTemplates";
const RECENT_CASE_TEMPLATES_KEY = "taviq.recentCaseTemplates";
const FAVORITE_CASE_TEMPLATES_LIMIT = 20;
const RECENT_CASE_TEMPLATES_LIMIT = 8;

// =========================================
// HTML-ELEMENTE
// =========================================

const sessionsGrid = document.getElementById("sessions-grid");
const emptyState = document.getElementById("empty-state");

const activeCount = document.getElementById("active-count");
const deviceCount = document.getElementById("device-count");
const sessionCount = document.getElementById("session-count");

const createButton = document.getElementById("create-session-btn");
const createForm = document.getElementById("create-session-form");
const createSubmitButton = createForm.querySelector('button[type="submit"]');
const createFormFields = Array.from(
    createForm.querySelectorAll("input, textarea, select")
);

const createModal = document.getElementById("create-modal");
const caseTemplateOpenButton = document.getElementById("case-template-open");
const caseTemplateClearButton = document.getElementById("case-template-clear");
const caseTemplateStatus = document.getElementById("case-template-status");
const caseTemplatePickerDialog = document.getElementById("case-template-picker");
const caseTemplateAlbumGrid = document.getElementById("case-template-album-grid");
const caseTemplatePickerStatus = document.getElementById("case-template-picker-status");
const caseTemplatePickerEmpty = document.getElementById("case-template-empty");
const caseTemplatePickerApplyButton = document.getElementById("case-template-picker-apply");
const roleModal = document.getElementById("role-modal");

const roleSessionName = document.getElementById("role-session-name");

const instructorButton = document.getElementById("join-instructor");
const monitorButton = document.getElementById("join-monitor");

const instructorStatus = document.getElementById("instructor-status");
const monitorStatus = document.getElementById("monitor-status");
const languageSelect = document.getElementById("language-select");
const languageSelectWrap = document.getElementById("language-select-wrap");
const languageSelectCurrent = document.getElementById("language-select-current");
const languageSelectMenu = document.getElementById("language-select-menu");
const languageLockNote = document.getElementById("language-lock-note");


// =========================================
// HILFSFUNKTIONEN
// =========================================

function generateIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
        return window.crypto.randomUUID();
    }

    return `taviq-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

function getTimeSince(timestamp) {
    const date = new Date(timestamp);
    const minutes = Math.floor((Date.now() - date.getTime()) / 60000);

    if (minutes < 1) return t("home.time.justNow");
    if (minutes < 60) {
        return t(minutes === 1 ? "home.time.oneMinuteAgo" : "home.time.minutesAgo", {
            count: minutes
        });
    }

    const hours = Math.floor(minutes / 60);

    if (hours < 24) {
        return t(hours === 1 ? "home.time.oneHourAgo" : "home.time.hoursAgo", {
            count: hours
        });
    }

    const days = Math.floor(hours / 24);
    return t(days === 1 ? "home.time.oneDayAgo" : "home.time.daysAgo", {
        count: days
    });
}

// =========================================
// SPRACHAUSWAHL UND SIMULATIONS-SPERRUNG
// =========================================

function getLanguageMenuItems() {
    return languageSelectMenu
        ? Array.from(languageSelectMenu.querySelectorAll(".language-option"))
        : [];
}

function closeLanguageMenu(returnFocus = false) {
    if (!languageSelect || !languageSelectMenu) return;

    languageSelectMenu.hidden = true;
    languageSelect.classList.remove("is-open");
    languageSelect.setAttribute("aria-expanded", "false");

    if (returnFocus) languageSelect.focus();
}

function openLanguageMenu() {
    if (!languageSelect || !languageSelectMenu || languageSelect.disabled) return;

    languageSelectMenu.hidden = false;
    languageSelect.classList.add("is-open");
    languageSelect.setAttribute("aria-expanded", "true");

    const selectedItem = getLanguageMenuItems().find(item => {
        return item.dataset.language === window.TaviqI18n?.getLanguage();
    });

    (selectedItem || getLanguageMenuItems()[0])?.focus();
}

function updateLanguageControls() {
    if (!window.TaviqI18n) return;

    const language = window.TaviqI18n.getLanguage();
    const locked = window.TaviqI18n.isLocked();

    if (languageSelect && languageSelectMenu) {
        // Optionen werden zentral aus i18n.js bezogen. Neue Sprachen müssen
        // dadurch später nicht direkt in dieser Startseitenlogik ergänzt werden.
        const availableLanguages = window.TaviqI18n.getAvailableLanguages?.() || [
            { code: "de", label: "🇩🇪 Deutsch", locale: "de-DE" },
            { code: "en", label: "🇬🇧 English", locale: "en-GB" }
        ];
        const currentCodes = getLanguageMenuItems().map(item => item.dataset.language);
        const availableCodes = availableLanguages.map(item => item.code);

        if (currentCodes.join("|") !== availableCodes.join("|")) {
            languageSelectMenu.replaceChildren();

            availableLanguages.forEach(item => {
                const option = document.createElement("button");
                option.type = "button";
                option.className = "language-option";
                option.dataset.language = item.code;
                option.setAttribute("role", "menuitemradio");
                option.setAttribute("aria-checked", "false");

                const label = document.createElement("span");
                label.className = "language-option-label";
                label.textContent = item.label;

                const check = document.createElement("span");
                check.className = "language-option-check";
                check.setAttribute("aria-hidden", "true");
                check.textContent = "✓";

                option.append(label, check);
                languageSelectMenu.appendChild(option);
            });
        }

        const selectedLanguage = availableLanguages.find(item => item.code === language)
            || availableLanguages[0];

        if (selectedLanguage && languageSelectCurrent) {
            languageSelectCurrent.textContent = selectedLanguage.label;
        }

        getLanguageMenuItems().forEach(item => {
            const selected = item.dataset.language === language;
            item.classList.toggle("is-selected", selected);
            item.setAttribute("aria-checked", selected ? "true" : "false");
        });

        languageSelect.disabled = locked;
        languageSelect.setAttribute("aria-disabled", locked ? "true" : "false");

        if (locked) closeLanguageMenu();
    }

    if (languageLockNote) {
        languageLockNote.hidden = !locked;
    }
}

function refreshLanguageLock(availableSessions) {
    const lock = window.TaviqI18n?.getLock();
    if (lock && Array.isArray(availableSessions)) {
        const stillExists = availableSessions.some(session => {
            return String(session.id) === String(lock.sessionId);
        });

        // Die Sperre bleibt bestehen, solange die zugehörige Simulation offen ist.
        // Nach dem gemeinsamen Abschluss wird die Sitzung aus der Liste entfernt.
        if (!stillExists) window.TaviqI18n.unlockLanguage();
    }

    updateLanguageControls();
}

if (languageSelect && languageSelectMenu) {
    languageSelect.addEventListener("click", () => {
        if (languageSelectMenu.hidden) {
            openLanguageMenu();
        } else {
            closeLanguageMenu();
        }
    });

    languageSelect.addEventListener("keydown", event => {
        if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            openLanguageMenu();
        } else if (event.key === "Escape") {
            closeLanguageMenu();
        }
    });

    languageSelectMenu.addEventListener("click", event => {
        const option = event.target.closest(".language-option");
        if (!option || languageSelect.disabled) return;

        const changed = window.TaviqI18n?.setLanguage(option.dataset.language);
        if (!changed) updateLanguageControls();
        closeLanguageMenu(true);
    });

    languageSelectMenu.addEventListener("keydown", event => {
        const items = getLanguageMenuItems();
        if (!items.length) return;

        const currentIndex = items.indexOf(document.activeElement);
        let nextIndex = currentIndex;

        if (event.key === "ArrowDown") nextIndex = (currentIndex + 1) % items.length;
        else if (event.key === "ArrowUp") nextIndex = (currentIndex - 1 + items.length) % items.length;
        else if (event.key === "Home") nextIndex = 0;
        else if (event.key === "End") nextIndex = items.length - 1;
        else if (event.key === "Escape") {
            event.preventDefault();
            closeLanguageMenu(true);
            return;
        } else if (event.key === "Tab") {
            closeLanguageMenu();
            return;
        } else {
            return;
        }

        event.preventDefault();
        items[nextIndex]?.focus();
    });

    document.addEventListener("pointerdown", event => {
        if (languageSelectWrap && !languageSelectWrap.contains(event.target)) {
            closeLanguageMenu();
        }
    });
}

updateLanguageControls();
window.addEventListener("taviq-language-change", updateLanguageControls);
window.addEventListener("taviq-language-lock-change", updateLanguageControls);

let modalReturnFocus = null;

function showModal(modal) {
    modalReturnFocus = document.activeElement;
    modal.classList.add("show");
    document.body.style.overflow = "hidden";
}

function closeModal(modal) {
    if (modal === createModal && caseTemplatePickerDialog.open) {
        caseTemplatePickerDialog.close();
    }
    modal.classList.remove("show");

    if (!document.querySelector(".modal-overlay.show")) {
        document.body.style.overflow = "";
        modalReturnFocus?.focus?.();
        modalReturnFocus = null;
    }
}

function t(key, params = {}) {
    return window.TaviqI18n?.t?.(key, params) ?? key;
}

const API_ERROR_KEYS = {
    duplicate_filename: "caseTemplates.errors.templateNameAlreadyExists",
    invalid_blood_pressure: "caseTemplates.errors.invalidBloodPressure",
    invalid_template: "home.errors.couldNotCreateSimulation",
    template_not_found: "home.errors.theTemplateCouldNotBeFound",
    invalid_role: "home.errors.invalidSessionRole",
    session_not_found: "home.errors.sessionNotFound",
    session_closed: "home.errors.sessionClosed",
    role_already_assigned: "home.errors.roleAlreadyAssigned",
    session_name_required: "home.errors.sessionNameRequired",
    invalid_monitor_type: "home.errors.invalidMonitorType",
    session_input_too_long: "home.errors.sessionInputTooLong",
    session_delete_blocked: "home.errors.sessionDeletionBlocked"
};

async function apiRequest(url, options = {}, errorKey = null) {
    let response;
    try {
        response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {})
            }
        });
    } catch (_) {
        throw new Error(t(errorKey || "common.errors.requestFailed"));
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        const error = new Error(t(
            API_ERROR_KEYS[data.error_code] || errorKey || "common.errors.requestFailed"
        ));
        error.code = data.error_code;
        error.details = data.error || null;
        error.status = response.status;
        console.error("API-Anfrage fehlgeschlagen:", {
            url,
            status: response.status,
            code: error.code,
            details: error.details
        });
        throw error;
    }

    return data;
}

// =========================================
// SITZUNGEN VOM SERVER LADEN
// =========================================

function loadSessions(options = {}) {
    const supersedeCurrent = options.supersede === true;

    // Keine parallelen GET-Requests: Ein neuer Aufruf während eines laufenden
    // Requests merkt nur eine weitere Aktualisierung vor. Bei Änderungen
    // (Erstellen/Löschen/Beitrittsfehler) wird die alte Antwort verworfen.
    if (sessionsLoadPromise) {
        sessionsRefreshQueued = true;

        if (supersedeCurrent) {
            sessionsRequestSequence++;
        }

        return sessionsLoadPromise;
    }

    const runQueuedLoads = async () => {
        try {
            do {
                sessionsRefreshQueued = false;
                const requestSequence = ++sessionsRequestSequence;

                try {
                    const freshSessions = await apiRequest("/api/sessions");

                    // Selbst bei später ergänzten parallelen Abrufwegen kann eine
                    // ältere Antwort keinen neueren UI-Zustand überschreiben.
                    if (
                        requestSequence === sessionsRequestSequence &&
                        Array.isArray(freshSessions)
                    ) {
                        sessions = freshSessions;
                        refreshLanguageLock(freshSessions);
                        renderSessions();

                        if (selectedSession) {
                            selectedSession = sessions.find(session => {
                                return String(session.id) === String(selectedSession.id);
                            }) || null;

                            if (
                                selectedSession &&
                                roleModal.classList.contains("show") &&
                                !joinInFlight
                            ) {
                                updateRoleButtons();
                            }
                        }
                    }
                } catch (error) {
                    console.error("Sitzungen konnten nicht geladen werden:", error);
                }
            } while (sessionsRefreshQueued);
        } finally {
            // Direkt im selben Ablauf freigeben. Falls während des Abschlusses
            // noch ein Refresh vorgemerkt wurde, wird er ebenfalls abgewartet.
            sessionsLoadPromise = null;
            if (sessionsRefreshQueued) {
                await loadSessions();
            }
        }
    };

    sessionsLoadPromise = runQueuedLoads();
    return sessionsLoadPromise;
}

// =========================================
// STATISTIKEN
// =========================================

function isSessionActive(session) {
    return session.instructor || session.monitor;
}

function updateStatistics() {
    activeCount.textContent = sessions.filter(isSessionActive).length;

    deviceCount.textContent = sessions.reduce((total, session) => {
        return total +
            Number(session.instructor) +
            Number(session.monitor);
    }, 0);

    setTranslatedText(
        sessionCount,
        sessions.length === 1
            ? "home.content.sessionCountSingular"
            : "home.content.sessionCount",
        { count: sessions.length }
    );
}

// =========================================
// SIMULATIONSKARTEN
// =========================================

let iconsPending = true;

function createSessionCard(session) {
    const card = document.createElement("article");
    card.className = "session-card";
    card.dataset.sessionCardId = String(session.id);
    updateSessionCard(card, session);
    return card;
}

// Bestehendes Karten-Element behalten, damit Polling die Animation nicht neu startet.
function updateSessionCard(card, session) {
    const active = isSessionActive(session);
    const canDelete = !(session.instructor && session.monitor);

    const statusBadge = active
        ? `<span class="session-badge badge-active">${t("common.content.active")}</span>`
        : `<span class="session-badge badge-waiting">${t("common.content.waiting")}</span>`;
    const roleBadge = role => {
        if (!session[role]) {
            return `<span class="session-badge badge-waiting">${t("home.content.free")}</span>`;
        }
        if (session[`${role}_connected`] === false) {
            return `<span class="session-badge badge-waiting">${t("home.content.interrupted")}</span>`;
        }
        return `<span class="session-badge badge-active">${t("common.content.connected")}</span>`;
    };
    const instructorBadge = roleBadge("instructor");
    const monitorBadge = roleBadge("monitor");

    const content = `
        ${canDelete ? `
            <button type="button" class="session-delete-btn"
                data-delete-session-id="${escapeHTML(session.id)}"
                title="${escapeHTML(t("home.content.closeSimulation"))}"
                aria-label="${escapeHTML(t("home.content.closeSimulation"))}">×</button>
        ` : ""}
        <div class="session-top">
            <div>
                <h4 class="session-title" data-no-translate>${escapeHTML(session.name)}</h4>
                <div class="session-meta">${escapeHTML(session.id)} · ${getTimeSince(session.created_at)}</div>
            </div>
            ${statusBadge}
        </div>
        ${session.description ? `<p class="session-description" data-no-translate>${escapeHTML(session.description)}</p>` : ""}
        <div class="session-divider"></div>
        <div class="role-status-list">
            <div class="session-role">
                <div class="session-role-icon" aria-hidden="true">
                    <i data-lucide="user-round"></i>
                </div>
                <span class="session-role-name">${t("home.content.instructorControls")}</span>
                ${instructorBadge}
            </div>
            <div class="session-role">
                <div class="session-role-icon" aria-hidden="true">
                    <i data-lucide="monitor"></i>
                </div>
                <span class="session-role-name">${t("home.content.patientMonitor")}</span>
                ${monitorBadge}
            </div>
        </div>
        <button class="btn-join" data-session-id="${escapeHTML(session.id)}">
            ${t("home.content.joinSimulation")}
            <i data-lucide="arrow-right" class="ms-2" aria-hidden="true"></i>
        </button>
    `;

    // Den deutschen Quellinhalt separat vergleichen: Das Sprachsystem übersetzt
    // die sichtbaren Textknoten, darf aber das Polling nicht zu einem Neuaufbau
    // der Karten bei jedem Abruf zwingen.
    if (card.dataset.sourceContent !== content) {
        card.innerHTML = content;
        card.dataset.sourceContent = content;
        iconsPending = true;
    }
}

// =========================================
// SIMULATIONEN DARSTELLEN
// =========================================

function renderSessions() {
    emptyState.style.display = sessions.length === 0 ? "block" : "none";
    sessionsGrid.style.display = sessions.length === 0 ? "none" : "grid";

    // Karten nach Sitzungs-ID wiederverwenden. Nur neue Sitzungen bekommen
    // ein neues DOM-Element und spielen dadurch genau einmal die Einblendung ab.
    const existingCards = new Map(
        Array.from(sessionsGrid.querySelectorAll(".session-card[data-session-card-id]"))
            .map(card => [card.dataset.sessionCardId, card])
    );
    const currentIds = new Set();
    let nextCard = sessionsGrid.firstElementChild;

    sessions.forEach(session => {
        const sessionId = String(session.id);
        currentIds.add(sessionId);
        let card = existingCards.get(sessionId);

        if (card) updateSessionCard(card, session);
        else card = createSessionCard(session);

        if (card !== nextCard) sessionsGrid.insertBefore(card, nextCard);
        nextCard = card.nextElementSibling;
    });

    Array.from(sessionsGrid.children).forEach(card => {
        if (!currentIds.has(card.dataset.sessionCardId)) card.remove();
    });

    // createIcons() ersetzt alle Icons der Seite: nur nach echten Änderungen.
    if (iconsPending && window.lucide) {
        window.lucide.createIcons();
        iconsPending = false;
    }
    updateStatistics();
}

window.addEventListener("taviq-language-change", renderSessions);

// =========================================
// SIMULATION LÖSCHEN
// =========================================

async function deleteSession(sessionId) {
    const session = sessions.find(item => item.id === sessionId);

    if (!session) return;

    const confirmed = confirm(
        t("home.confirm.closeSimulation", { name: session.name })
    );

    if (!confirmed) return;

    try {
        await apiRequest(
            `/api/sessions/${encodeURIComponent(sessionId)}`,
            { method: "DELETE" },
            "home.errors.couldNotCloseSimulation"
        );

        await loadSessions({ supersede: true });

    } catch (error) {
        alert(error.message);
        await loadSessions({ supersede: true });
    }
}

// =========================================
// NEUE SIMULATION
// =========================================

function readCaseTemplateIdList(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key) || "[]");
        return Array.isArray(value) ? value.filter(id => typeof id === "string") : [];
    } catch (_) {
        return [];
    }
}

function writeCaseTemplateIdList(key, ids) {
    try {
        localStorage.setItem(key, JSON.stringify(ids.slice(0,
            key === RECENT_CASE_TEMPLATES_KEY
                ? RECENT_CASE_TEMPLATES_LIMIT
                : FAVORITE_CASE_TEMPLATES_LIMIT
        )));
    } catch (_) {}
}

function getFavoriteCaseTemplateIds() {
    return new Set(readCaseTemplateIdList(FAVORITE_CASE_TEMPLATES_KEY));
}

function toggleFavoriteCaseTemplate(templateId) {
    const favorites = getFavoriteCaseTemplateIds();
    if (favorites.has(templateId)) favorites.delete(templateId);
    else favorites.add(templateId);
    writeCaseTemplateIdList(FAVORITE_CASE_TEMPLATES_KEY, Array.from(favorites));
    renderCaseTemplateCards(pendingCaseTemplateId);
}

function rememberRecentCaseTemplate(templateId) {
    const recent = readCaseTemplateIdList(RECENT_CASE_TEMPLATES_KEY)
        .filter(id => id !== templateId);
    writeCaseTemplateIdList(RECENT_CASE_TEMPLATES_KEY, [templateId, ...recent]);
}

function renderCaseTemplateCards(selectedId) {
    caseTemplateAlbumGrid.replaceChildren();

    const favorites = getFavoriteCaseTemplateIds();
    const recent = readCaseTemplateIdList(RECENT_CASE_TEMPLATES_KEY);
    const recentRank = id => recent.includes(id) ? recent.indexOf(id) : recent.length;
    const templates = Array.from(caseTemplateById.values()).sort((a, b) => {
        const favoriteDiff = Number(favorites.has(b.id)) - Number(favorites.has(a.id));
        if (favoriteDiff !== 0) return favoriteDiff;
        if (recentRank(a.id) !== recentRank(b.id)) return recentRank(a.id) - recentRank(b.id);
        return a.name.localeCompare(b.name);
    });

    templates.forEach((template, index) => {
        const card = document.createElement("div");
        card.className = "case-template-album-card";
        card.dataset.caseTemplateId = template.id;
        card.setAttribute("aria-pressed", String(template.id === selectedId));
        card.setAttribute("role", "button");
        card.setAttribute("tabindex", "0");

        const favoriteButton = document.createElement("button");
        favoriteButton.type = "button";
        favoriteButton.className = "case-template-favorite";
        favoriteButton.setAttribute("aria-label",
            favorites.has(template.id)
                ? t("home.accessibility.removeCaseTemplateFromFavorites")
                : t("home.accessibility.addCaseTemplateToFavorites"));
        favoriteButton.setAttribute("aria-pressed", String(favorites.has(template.id)));
        favoriteButton.textContent = favorites.has(template.id) ? "★" : "☆";
        favoriteButton.addEventListener("click", event => {
            event.stopPropagation();
            toggleFavoriteCaseTemplate(template.id);
        });
        card.appendChild(favoriteButton);

        const cover = document.createElement("span");
        cover.className = "case-template-cover";
        cover.dataset.coverVariant = String(index % 4);

        const initials = template.name
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map(word => word.charAt(0))
            .join("")
            .toLocaleUpperCase();
        const monogram = document.createElement("span");
        monogram.className = "case-template-cover-monogram";
        monogram.textContent = initials;
        monogram.setAttribute("aria-hidden", "true");
        cover.appendChild(monogram);

        const waveform = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        waveform.setAttribute("viewBox", "0 0 120 40");
        waveform.setAttribute("aria-hidden", "true");
        waveform.classList.add("case-template-cover-waveform");
        const waveformPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        waveformPath.setAttribute(
            "d",
            "M2 22h23l8-13 12 27 12-22 8 8h18l7-12 11 22 7-10h10"
        );
        waveform.appendChild(waveformPath);
        cover.appendChild(waveform);
        if (template.has_cover) {
            const coverImage = document.createElement("img");
            coverImage.className = "case-template-cover-image";
            coverImage.src = `/api/case-templates/${encodeURIComponent(template.id)}/cover`;
            coverImage.alt = "";
            coverImage.loading = "lazy";
            coverImage.decoding = "async";
            coverImage.setAttribute("aria-hidden", "true");
            coverImage.addEventListener("error", () => coverImage.remove(), { once: true });
            cover.appendChild(coverImage);
        }
        card.appendChild(cover);

        const title = document.createElement("span");
        title.className = "case-template-album-title";
        title.textContent = template.name;
        title.setAttribute("data-no-translate", "");
        card.appendChild(title);

        const description = document.createElement("span");
        description.className = "case-template-album-description";
        description.textContent = template.description || t("home.content.noDescriptionProvided");
        description.setAttribute("data-no-translate", "");
        card.appendChild(description);

        const selectedLabel = document.createElement("span");
        selectedLabel.className = "case-template-album-selected";
        selectedLabel.textContent = t("home.form.selected");
        selectedLabel.hidden = template.id !== selectedId;
        card.appendChild(selectedLabel);

        caseTemplateAlbumGrid.appendChild(card);
    });

    caseTemplatePickerApplyButton.disabled =
        !selectedId || !caseTemplateById.has(selectedId);
    caseTemplatePickerEmpty.hidden = caseTemplateById.size > 0;
}

function updateCaseTemplateSelection() {
    const template = caseTemplateById.get(selectedCaseTemplateId);
    const name = document.getElementById("case-template-selection-name");
    const description = document.getElementById("case-template-selection-description");
    if (template) {
        name.removeAttribute("data-i18n-key");
        name.dataset.noTranslate = "true";
        name.textContent = template.name;
        if (template.description) {
            description.removeAttribute("data-i18n-key");
            description.dataset.noTranslate = "true";
            description.textContent = template.description;
        } else {
            description.removeAttribute("data-no-translate");
            description.replaceChildren();
            setTranslatedText(description, "home.content.noDescriptionProvided");
        }
    } else {
        name.removeAttribute("data-no-translate");
        setTranslatedText(name, "home.form.noTemplateSelected");
        description.removeAttribute("data-no-translate");
        description.replaceChildren();
        setTranslatedText(
            description,
            "home.form.selectATemplateToUseItsInitialVitalSignsEcgAndDispatchAlert"
        );
    }
    caseTemplateClearButton.hidden = !template;
}

function updateCaseTemplateLoadStatus(result) {
    if (!result) {
        caseTemplateStatus.removeAttribute("data-no-translate");
        caseTemplatePickerStatus.removeAttribute("data-no-translate");
        setTranslatedText(caseTemplateStatus, "home.content.loadingTemplates");
        setTranslatedText(caseTemplatePickerStatus, "home.content.loadingTemplates");
        return;
    }

    const errorMessages = result.errors.map(item =>
        t("home.errors.templateFileCouldNotBeRead", { file: item.file })
    );
    const templateCountLabel = result.templates.length === 1
        ? "home.content.caseTemplateAvailable"
        : "home.content.caseTemplatesAvailable";
    const availableMessage = result.templates.length
        ? `${result.templates.length} ${t(templateCountLabel)}.`
        : t("home.content.noValidTemplatesFound");
    const statusMessage = [availableMessage, ...errorMessages].join(" ");

    [caseTemplateStatus, caseTemplatePickerStatus].forEach(element => {
        element.removeAttribute("data-i18n-key");
        element.removeAttribute("data-i18n-params");
        element.dataset.noTranslate = "true";
        element.textContent = statusMessage;
    });
    caseTemplatePickerEmpty.removeAttribute("data-no-translate");
    setTranslatedText(
        caseTemplatePickerEmpty,
        "home.messages.addBpFilesToTheBlueprintsFolderBesideTaviqOrCreateTemplatesOnTheTaviqComputer"
    );
}

async function loadCaseTemplates() {
    const requestSequence = ++caseTemplateLoadSequence;
    caseTemplateCatalogReady = false;
    caseTemplateLoadResult = null;
    caseTemplateOpenButton.disabled = true;
    updateCaseTemplateLoadStatus(null);
    caseTemplateAlbumGrid.replaceChildren();
    caseTemplatePickerEmpty.hidden = true;

    try {
        const result = await apiRequest(
            "/api/case-templates",
            {},
            "home.errors.couldNotLoadCaseTemplates"
        );
        if (requestSequence !== caseTemplateLoadSequence) return;

        caseTemplateLoadResult = result;
        caseTemplateById = new Map(
            result.templates.map(template => [template.id, template])
        );
        caseTemplateCatalogReady = true;
        caseTemplateOpenButton.disabled = false;
        updateCaseTemplateSelection();
        renderCaseTemplateCards(pendingCaseTemplateId);
        updateCaseTemplateLoadStatus(result);
    } catch (error) {
        if (requestSequence !== caseTemplateLoadSequence) return;
        caseTemplateById = new Map();
        caseTemplateCatalogReady = false;
        caseTemplateLoadResult = null;
        caseTemplateOpenButton.disabled = true;
        updateCaseTemplateSelection();
        renderCaseTemplateCards(null);
        caseTemplateStatus.removeAttribute("data-no-translate");
        caseTemplatePickerStatus.removeAttribute("data-no-translate");
        setTranslatedText(caseTemplateStatus, "home.errors.couldNotLoadCaseTemplates");
        setTranslatedText(caseTemplatePickerStatus, "home.errors.couldNotLoadCaseTemplates");
        caseTemplatePickerEmpty.removeAttribute("data-no-translate");
        setTranslatedText(caseTemplatePickerEmpty, "home.content.closeThisWindowAndReopenItToTryAgain");
    }
}

window.addEventListener("taviq-language-change", () => {
    updateCaseTemplateSelection();
    if (caseTemplatePickerDialog.open) {
        renderCaseTemplateCards(pendingCaseTemplateId);
    }
    if (caseTemplateLoadResult) {
        updateCaseTemplateLoadStatus(caseTemplateLoadResult);
    }
});

caseTemplateOpenButton.addEventListener("click", () => {
    if (!caseTemplateCatalogReady || caseTemplatePickerDialog.open) return;
    pendingCaseTemplateId = selectedCaseTemplateId;
    renderCaseTemplateCards(pendingCaseTemplateId);
    caseTemplatePickerDialog.showModal();
    document.getElementById("case-template-picker-close").focus();
});

caseTemplateAlbumGrid.addEventListener("click", event => {
    const card = event.target.closest("[data-case-template-id]");
    if (!card || !caseTemplateAlbumGrid.contains(card)) return;
    if (event.target.closest(".case-template-favorite")) return;
    pendingCaseTemplateId = card.dataset.caseTemplateId;
    renderCaseTemplateCards(pendingCaseTemplateId);
});

caseTemplateAlbumGrid.addEventListener("keydown", event => {
    if (!["Enter", " "].includes(event.key)) return;
    const card = event.target.closest("[data-case-template-id]");
    if (!card || event.target.closest(".case-template-favorite")) return;
    event.preventDefault();
    pendingCaseTemplateId = card.dataset.caseTemplateId;
    renderCaseTemplateCards(pendingCaseTemplateId);
});

document.getElementById("case-template-picker-apply").addEventListener("click", () => {
    const template = caseTemplateById.get(pendingCaseTemplateId);
    if (!template) return;

    selectedCaseTemplateId = template.id;
    rememberRecentCaseTemplate(template.id);
    createRequestKey = generateIdempotencyKey();
    updateCaseTemplateSelection();
    caseTemplateStatus.textContent =
        t("home.form.templateSelectedTheSimulationNameAndDescriptionRemainUnchanged");
    caseTemplatePickerDialog.close();
});

function closeCaseTemplatePicker() {
    if (caseTemplatePickerDialog.open) {
        caseTemplatePickerDialog.close();
    }
}

document.getElementById("case-template-picker-close").addEventListener(
    "click",
    closeCaseTemplatePicker
);
document.getElementById("case-template-picker-cancel").addEventListener(
    "click",
    closeCaseTemplatePicker
);
caseTemplatePickerDialog.addEventListener("click", event => {
    if (event.target === caseTemplatePickerDialog) closeCaseTemplatePicker();
});
caseTemplatePickerDialog.addEventListener("close", () => {
    pendingCaseTemplateId = selectedCaseTemplateId;
    if (createModal.classList.contains("show")) {
        caseTemplateOpenButton.focus();
    }
});

caseTemplateClearButton.addEventListener("click", () => {
    selectedCaseTemplateId = null;
    pendingCaseTemplateId = null;
    createRequestKey = generateIdempotencyKey();
    updateCaseTemplateSelection();
    caseTemplateStatus.textContent =
        t("home.form.templateSelectionRemovedTheNameAndDescriptionRemainUnchanged");
});

createButton.addEventListener("click", () => {
    if (createInFlight) return;

    createForm.reset();
    selectedCaseTemplateId = null;
    pendingCaseTemplateId = null;
    updateCaseTemplateSelection();
    createSubmitButton.disabled = false;
    caseTemplateOpenButton.disabled = true;
    createRequestKey = generateIdempotencyKey();
    showModal(createModal);
    void loadCaseTemplates();
    document.getElementById("session-name").focus();
});

// Ändert der Nutzer die Eingaben nach einem fehlgeschlagenen Versuch,
// bekommt der neue Inhalt einen eigenen Idempotenzschlüssel. Bei einem
// unveränderten Wiederholungsversuch bleibt derselbe Schlüssel erhalten.
createForm.addEventListener("input", () => {
    if (!createInFlight) {
        createRequestKey = generateIdempotencyKey();
    }
});

createForm.addEventListener("submit", async event => {
    event.preventDefault();

    // Schützt auch vor mehrfach ausgelösten Submit-Events durch Enter.
    if (createInFlight) return;

    const name = document.getElementById("session-name").value.trim();
    const description = document.getElementById("session-description").value.trim();

    if (!name) return;

    createInFlight = true;
    const idempotencyKey = createRequestKey || generateIdempotencyKey();
    createRequestKey = idempotencyKey;

    createButton.disabled = true;
    createForm.setAttribute("aria-busy", "true");
    createFormFields.forEach(field => { field.disabled = true; });
    caseTemplateOpenButton.disabled = true;
    caseTemplateClearButton.disabled = true;
    if (createSubmitButton) createSubmitButton.disabled = true;

    try {
        const payload = {
            name,
            description,
            monitor_type: document.getElementById("monitor-type")?.value || "lb15"
        };
        if (selectedCaseTemplateId) {
            payload.template_id = selectedCaseTemplateId;
        }
        await apiRequest(
            "/api/sessions",
            {
                method: "POST",
                headers: {
                    "Idempotency-Key": idempotencyKey
                },
                body: JSON.stringify(payload)
            },
            "home.errors.couldNotCreateSimulation"
        );

        // Der erfolgreiche POST ist maßgeblich. Der optionale Listen-Refresh
        // läuft getrennt und kann die erfolgreiche Erstellung nicht entwerten.
        closeModal(createModal);
        createRequestKey = generateIdempotencyKey();
        void loadSessions({ supersede: true });

    } catch (error) {
        alert(error.message);
    } finally {
        createInFlight = false;
        createButton.disabled = false;
        createForm.removeAttribute("aria-busy");
        createFormFields.forEach(field => { field.disabled = false; });
        caseTemplateOpenButton.disabled = !caseTemplateCatalogReady;
        caseTemplateClearButton.disabled = !selectedCaseTemplateId;
        if (createSubmitButton) createSubmitButton.disabled = false;
    }
});

// =========================================
// SIMULATION AUSWÄHLEN
// =========================================

sessionsGrid.addEventListener("click", event => {

    // Zuerst prüfen, ob das Löschkreuz angeklickt wurde.
    const deleteButton = event.target.closest("[data-delete-session-id]");

    if (deleteButton) {
        event.stopPropagation();
        deleteSession(deleteButton.dataset.deleteSessionId);
        return;
    }

    // Andernfalls Beitrittsbutton prüfen.
    const button = event.target.closest("[data-session-id]");

    if (!button) return;

    selectedSession = sessions.find(session => {
        return session.id === button.dataset.sessionId;
    });

    if (!selectedSession) return;

    openRoleSelection();
});

function openRoleSelection() {
    roleSessionName.textContent =
        `${selectedSession.name} · ${selectedSession.id}`;

    updateRoleButtons();
    showModal(roleModal);
}

// =========================================
// ROLLENSTATUS
// =========================================

function updateRoleButtons() {
    const instructorAvailable = !selectedSession.instructor;
    const monitorAvailable = !selectedSession.monitor;

    instructorButton.disabled = joinInFlight || !instructorAvailable;
    monitorButton.disabled = joinInFlight || !monitorAvailable;

    setTranslatedText(
        instructorStatus,
        instructorAvailable ? "common.content.available" : "home.content.alreadyAssigned"
    );
    setTranslatedText(
        monitorStatus,
        monitorAvailable ? "common.content.available" : "home.content.alreadyAssigned"
    );
}

// =========================================
// SITZUNG BEITRETEN
// =========================================

async function joinSession(role) {
    if (!selectedSession || joinInFlight) return;

    const sessionId = selectedSession.id;
    joinInFlight = true;
    updateRoleButtons();

    try {
        const result = await apiRequest(
            `/api/sessions/${encodeURIComponent(sessionId)}/join`,
            {
                method: "POST",
                body: JSON.stringify({ role })
            },
            "home.errors.couldNotJoinSimulation"
        );

        // Der Server hat die Rolle jetzt reserviert. Token sofort speichern;
        // danach direkt weiterleiten. Ein Listen-Refresh gehört ausdrücklich
        // nicht mehr zum kritischen Erfolgsweg.
        try {
            sessionStorage.setItem(
                `simulation:${sessionId}:token`,
                result.token
            );
            // Die Sprache ist ab dem Beitritt bis zum endgültigen Sitzungsabschluss gesperrt.
            window.TaviqI18n?.lockForSession(sessionId);
            updateLanguageControls();
        } catch (storageError) {
            // Ohne gespeichertes Token wäre die Zielseite nicht nutzbar.
            // Deshalb die soeben reservierte Rolle bestmöglich zurückgeben.
            try {
                await apiRequest(
                    `/api/sessions/${encodeURIComponent(sessionId)}/leave`,
                    {
                        method: "POST",
                        body: JSON.stringify({ role, token: result.token })
                    }
                );
            } catch (releaseError) {
                console.error("Reservierte Rolle konnte nach Speicherfehler nicht freigegeben werden:", releaseError);
            }

            throw new Error(t("home.errors.sessionTokenCouldNotBeSaved"));
        }

        const monitorType = result.monitor_type === "k3" ||
            selectedSession.monitor_type === "k3" ? "k3" : "lb15";
        const destination = role === "instructor"
            ? `/steuern/${encodeURIComponent(sessionId)}`
            : `/simulieren/${monitorType}/${encodeURIComponent(sessionId)}`;

        closeModal(roleModal);
        window.location.href = destination;
        return;

    } catch (error) {
        // Nur ein tatsächlich fehlgeschlagener Beitritt aktualisiert die Liste.
        // Der Refresh selbst behandelt Netzwerkfehler intern und löst keinen
        // nachträglichen Fehler für einen erfolgreichen Beitritt aus.
        await loadSessions({ supersede: true });

        if (selectedSession) {
            selectedSession = sessions.find(
                session => String(session.id) === String(sessionId)
            ) || null;
        }

        if (selectedSession) updateRoleButtons();

        alert(error.message);
    } finally {
        joinInFlight = false;
        if (roleModal.classList.contains("show") && selectedSession) {
            updateRoleButtons();
        }
    }
}

instructorButton.addEventListener("click", () => {
    joinSession("instructor");
});

monitorButton.addEventListener("click", () => {
    joinSession("monitor");
});

// =========================================
// MODALS SCHLIESSEN
// =========================================

// X-Symbol für alle Popup-Schließen-Buttons setzen.
document.querySelectorAll(".modal-close").forEach(button => {
    button.textContent = "×";
});

document.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => {
        const modal = document.getElementById(button.dataset.close);
        if (modal) closeModal(modal);
    });
});

document.querySelectorAll(".modal-overlay").forEach(modal => {
    modal.addEventListener("click", event => {
        if (event.target === modal) closeModal(modal);
    });
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        if (caseTemplatePickerDialog.open) {
            event.preventDefault();
            closeCaseTemplatePicker();
            return;
        }
        const openModals = document.querySelectorAll(".modal-overlay.show");
        if (openModals.length) {
            closeModal(openModals[openModals.length - 1]);
        }
    }
});

// =========================================
// LIVE-AKTUALISIERUNG
// =========================================

// Netzwerkadresse des Dozenten-PCs für die iPads anzeigen.
let serverUrl = "";

async function loadServerInfo() {
    const addressElement = document.getElementById("server-address");
    if (!addressElement) return;

    try {
        const response = await fetch("/api/server-info");
        if (!response.ok) throw new Error("Serverinformationen nicht verfügbar");

        const info = await response.json();
        serverUrl = info.url;

        setTranslatedText(addressElement, "home.content.openIpadIpAddress", {
            url: info.url
        });
        document.getElementById("qr-server-url").textContent = info.url;

    } catch (error) {
        setTranslatedText(addressElement, "instructor.errors.ipadIpUnavailable");
        addressElement.disabled = true;
    }
}

// QR-Popup öffnen. Der Server liefert den QR-Code als PNG; es wird keine
// externe JavaScript-Bibliothek und keine CDN-Verbindung benötigt.
document.getElementById("server-address")?.addEventListener("click", () => {
    if (!serverUrl) return;

    const qrImage = document.getElementById("server-qr-code");
    const fallback = document.getElementById("qr-fallback");
    if (!qrImage || !fallback) return;

    fallback.hidden = true;
    qrImage.hidden = false;
    qrImage.onerror = () => {
        qrImage.hidden = true;
        fallback.hidden = false;
        setTranslatedText(fallback, "home.errors.qrCodeCouldNotBeLoadedFromTheServer");
    };
    qrImage.onload = () => {
        qrImage.hidden = false;
        fallback.hidden = true;
    };
    qrImage.src = `/api/server-qr-code?t=${Date.now()}`;
    showModal(document.getElementById("qr-modal"));
});

// Logo-Intro und Seitenaufbau laufen nacheinander statt übereinander.
(function playStartupIntro() {
    const intro = document.getElementById("app-intro");
    const homePage = document.getElementById("home-page");

    if (!intro) {
        homePage?.classList.add("startup-ready");
        return;
    }

    const introKey = "taviq:startup-intro:played:v2";
    const reducedMotion = window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let alreadyPlayed = false;
    try {
        alreadyPlayed = sessionStorage.getItem(introKey) === "1";
    } catch (error) {
        // Die Startseite bleibt auch ohne verfügbaren Session Storage nutzbar.
    }

    if (alreadyPlayed || reducedMotion) {
        intro.remove();
        homePage?.classList.add("startup-ready");
        return;
    }

    try {
        sessionStorage.setItem(introKey, "1");
    } catch (error) {
        // Das Intro läuft auch ohne verfügbaren Session Storage normal ab.
    }

    homePage?.classList.add("startup-pending");
    intro.classList.add("is-active");

    // Logo-Animation (1,1 s) beenden, dann den Overlay-Hintergrund kurz ausblenden.
    window.setTimeout(() => {
        intro.classList.add("is-hidden");
        window.setTimeout(() => {
            intro.remove();
            homePage?.classList.remove("startup-pending");
            homePage?.classList.add("startup-ready");
        }, 190);
    }, 1120);
})();

// Regelmäßige Aktualisierung als Fallback.
loadServerInfo();
void loadSessions();
setInterval(() => { void loadSessions(); }, 3000);

console.log("Simulation Hub erfolgreich initialisiert.");
