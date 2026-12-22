
"use strict";

// =========================================
// SIMULATIONSDATEN
// =========================================

const vitals = {
    hr: {
        name: "Herzfrequenz",
        current: 80,
        target: 80,
        default: 80,
        min: 0,
        max: 250,
        enabled: false
    },

    bp: {
        name: "Blutdruck",
        current: 120,
        currentSecondary: 80,
        target: 120,
        targetSecondary: 80,
        default: 120,
        defaultSecondary: 80,
        min: 0,
        max: 250,
        minSecondary: 0,
        maxSecondary: 150,
        enabled: false
    },

    af: {
        name: "Atemfrequenz",
        current: 16,
        target: 16,
        default: 16,
        min: 0,
        max: 60,
        enabled: false
    },

    co2: {
        name: "etCO₂",
        current: 35,
        target: 35,
        default: 35,
        min: 0,
        max: 100,
        enabled: false
    },

    spo2: {
        name: "SpO₂",
        current: 98,
        target: 98,
        default: 98,
        min: 0,
        max: 100,
        enabled: false
    }
};


// =========================================
// MONITORSICHTBARKEIT
// =========================================

const vitalVisibility = {
    hr: false,
    bp: false,
    af: false,
    co2: false,
    spo2: false
};

const curveVisibility = {
    ecg: false,
    spo2: false,
    co2: false,
    art: false,
    resp: false
};


// =========================================
// SIMULATIONSSTATUS
// =========================================

let resuscitationActive = false;

let ecgMode = 6;
let ecgPatchesConnected = false;
let defibPadsConnected = false;
let spo2SensorConnected = false;



let lastAlarm = null;

let timerStartedAt = null;
let currentPagerPhase = "waiting";
let pagerSkipPending = false;


// =========================================
// EKG-PATHOLOGIEN
// =========================================

let ecgPathologyConfig = {
    selected: [],
    avBlock: null,
    bundleBranchBlock: null,
    axis: "normal",
    rhythm: null,
    pacerThreshold: 50,
    extrasystoles: {
        sves: 0,
        ves: 0
    }
};


// =========================================
// VITALWERT-ÜBERTRAGUNG
// =========================================

const MIN_BP_GAP = 20;

const TRANSITION_TICK_MS = 100;
const TRANSITION_SEND_INTERVAL = 1000;

let vitalTransition = null;
let vitalTransitionInterval = null;


// =========================================
// HTML-ELEMENTE
// =========================================

const pagerSkipButton = document.getElementById("pagerSkipButton");

const runtimeDisplay = document.getElementById("runtime");
const localTimeDisplay = document.getElementById("localTime");

const durationSlider = document.getElementById("durationSlider");
const durationDisplay = document.getElementById("durationDisplay");

const transferProgress = document.getElementById("transferProgress");
const transferStatus = document.getElementById("transferStatus");
const transferPercent = document.getElementById("transferPercent");
const transferProgressBar = document.getElementById("transferProgressBar");
const transferProgressTrack = document.getElementById("transferProgressTrack");
const transferRemaining = document.getElementById("transferRemaining");

const resusButton = document.getElementById("resusButton");
const resusStatus = document.getElementById("resusStatus");

const ecgModeButton = document.getElementById("ecgModeButton");
const patchButton = document.getElementById("patchButton");
const defibPadsButton = document.getElementById("defibPadsButton");

const spo2SensorButton = document.getElementById("spo2SensorButton");

const sendButton = document.getElementById("sendButton");
const backButton = document.getElementById("backButton");

const toast = document.getElementById("toast");

const simulationStatus = document.querySelector(".simulation-status");
const pauseSimulationButton = document.getElementById("pauseSimulationButton");

let simulationPaused = false;
let simulationPausedAt = null;
let simulationPausedTotalMs = 0;
let pauseToggleInFlight = false;
let initialSimulationStateReceived = false;
// Sensor-/Patchänderungen, die während einer Unterbrechung entstehen,
// werden nach der Serverhydratisierung gezielt erneut übertragen.
const pendingHardwareState = {};


// Alarmierung

const alarmOpenButton = document.getElementById("alarmOpenButton");
const alarmModal = document.getElementById("alarmModal");
const alarmCloseButton = document.getElementById("alarmCloseButton");
const alarmCancelButton = document.getElementById("alarmCancelButton");
const alarmForm = document.getElementById("alarmForm");

const alarmKeyword = document.getElementById("alarmKeyword");
const alarmInfo = document.getElementById("alarmInfo");
const alarmAddress = document.getElementById("alarmAddress");


// =========================================
// TOAST-NACHRICHT
// =========================================

let toastTimeout;

const i18n = window.TaviqI18n;

function setTranslatedText(element, key, params = {}) {
    element?.removeAttribute("data-no-translate");
    i18n.setText(element, key, params);
}

function setTranslatedAttribute(element, attribute, key) {
    element.setAttribute(`data-i18n-${attribute}`, key);
    element.setAttribute(attribute, i18n.t(key));
}

document.querySelectorAll(".monitor-preview > span:first-child").forEach(label => {
    setTranslatedText(label, "instructor.content.monitorPreviewLabel");
});

if (spo2SensorButton) {
    const titleKey = spo2SensorConnected
        ? "instructor.content.spo2SensorConnected"
        : "instructor.content.spo2SensorDisconnected";
    setTranslatedAttribute(spo2SensorButton, "title", titleKey);
    setTranslatedAttribute(spo2SensorButton, "aria-label", titleKey);
}

function setIconButtonText(button, iconName, key) {
    const icon = document.createElement("i");
    icon.dataset.lucide = iconName;
    const label = document.createElement("span");
    setTranslatedText(label, key);
    button.replaceChildren(icon, label);
    refreshIcons();
}

function showToast(key, params = {}) {

    if (!toast) return;

    toast.removeAttribute("data-no-translate");
    setTranslatedText(toast, key, params);
    toast.classList.add("show");

    clearTimeout(toastTimeout);

    toastTimeout = setTimeout(() => {
        toast.classList.remove("show");
    }, 2500);
}

// =========================================
// SOCKET.IO – VERBINDUNG
// =========================================

let controlSocket = null;


function updateConnectionStatus(connected) {

    if (!simulationStatus) return;

    const dot = simulationStatus.querySelector(".status-dot");
    const label = simulationStatus.querySelector(".simulation-status-label");

    if (label) {
        setTranslatedText(
            label,
            connected
                ? "common.content.connected"
                : "instructor.content.connectionLostReconnect"
        );
    }
    simulationStatus.classList.toggle("is-disconnected", !connected);
    setTranslatedAttribute(
        simulationStatus,
        "aria-label",
        connected
            ? "common.content.connected"
            : "instructor.content.connectionLostClickToReconnect"
    );

    if (dot) {
        dot.classList.toggle("connected", connected);
        dot.classList.toggle("disconnected", !connected);
    }
}

// Bei einer unterbrochenen Dozentenverbindung kann der Statusknopf
// eine erneute Socket-Verbindung anstoßen.
if (simulationStatus) {
    simulationStatus.addEventListener("click", () => {
        if (controlSocket && !controlSocket.connected) {
            simulationStatus.disabled = true;
            controlSocket.connect();
            window.setTimeout(() => { simulationStatus.disabled = false; }, 1200);
        }
    });
}


// =========================================
// PAGERSTATUS EMPFANGEN
// =========================================

function handlePagerState(state) {

    if (!state) return;

    console.log("Pagerstatus empfangen:", state);

    currentPagerPhase = state.phase || "waiting";

    if (state.timer_started_at !== undefined) {

        timerStartedAt = state.timer_started_at;

        updateRuntime();
    }

    updatePagerSkipButton();
    updatePauseButton();
}


// =========================================
// PAGER-BUTTON AKTUALISIEREN
// =========================================

function updatePagerSkipButton() {

    if (!pagerSkipButton) return;

    const alreadyStarted = currentPagerPhase !== "waiting";

    pagerSkipButton.disabled =
        alreadyStarted || pagerSkipPending;

    pagerSkipButton.classList.toggle(
        "pager-skipped",
        currentPagerPhase === "monitor"
    );

    pagerSkipButton.classList.toggle(
        "is-pending",
        pagerSkipPending
    );

    if (currentPagerPhase === "monitor") {

        setIconButtonText(
            pagerSkipButton,
            "check",
            "instructor.content.pagerSkipped"
        );

    } else if (pagerSkipPending) {

        setIconButtonText(
            pagerSkipButton,
            "loader-circle",
            "instructor.content.skipping"
        );

    } else {

        setIconButtonText(
            pagerSkipButton,
            "fast-forward",
            "instructor.content.skipPager"
        );
    }
}


// =========================================
// SOCKET INITIALISIEREN
// =========================================

function initializeSocket() {

    const config = window.SIMULATION_SESSION;

    if (!config || !config.id || config.role !== "instructor") {

        console.error(
            "Socket.IO: Keine gültige Instructor-Sitzung gefunden.",
            config
        );

        updateConnectionStatus(false);

        return;
    }

    const token = sessionStorage.getItem(
        `simulation:${config.id}:token`
    );

    if (!token) {

        console.error("Socket.IO: Sitzungstoken fehlt.");

        updateConnectionStatus(false);

        return;
    }

    if (!window.io) {

        console.error("Socket.IO-Client wurde nicht geladen.");

        updateConnectionStatus(false);

        return;
    }

    controlSocket = io({
        auth: {
            session_id: config.id,
            role: config.role,
            token: token
        }
    });
    window.TAVIQ_CONTROL_SOCKET = controlSocket;

    controlSocket.on("connect", () => {

        console.log(
            "Socket.IO verbunden:",
            controlSocket.id
        );

        // Auf jeder Verbindung zuerst den autoritativen Serverzustand abwarten.
        // Bis dahin darf kein lokaler Defaultzustand gesendet werden.
        initialSimulationStateReceived = false;
        updateConnectionStatus(true);

        // Der Server sendet den aktuellen Stand erst auf diese Anfrage.
        // Dadurch ist der Socket.IO-Handshake sicher abgeschlossen und der
        // Zustand wird frisch statt aus einem vorab kopierten Snapshot gelesen.
        controlSocket.emit("request_initial_state", response => {
            if (!response?.success) {
                console.error(
                    "Initialer Simulationszustand konnte nicht geladen werden:",
                    response?.error || "Unbekannter Serverfehler"
                );
            }
        });
    });

    controlSocket.on("simulation_state", payload => {
        if (!payload || typeof payload !== "object") return;

        const hasState = payload.has_state === true;
        const serverState = payload.state && typeof payload.state === "object"
            ? payload.state
            : {};

        if (hasState) {
            applyPersistedSimulationState(serverState);
        }

        initialSimulationStateReceived = true;

        if (Object.keys(pendingHardwareState).length > 0) {
            flushPendingHardwareState();
        } else if (!hasState) {
            // Nur eine tatsächlich leere Sitzung wird mit den Startwerten initialisiert.
            sendSimulationData("instructor.content.monitorConnectedByMonitorverbunden");
        }
    });

    controlSocket.on("simulation_update", data => {
        if (!data || typeof data !== "object") return;

        if (typeof data.paused === "boolean") {
            simulationPaused = data.paused;
            simulationPausedAt = data.pausedAt !== null &&
                data.pausedAt !== undefined &&
                Number.isFinite(Number(data.pausedAt))
                ? Number(data.pausedAt)
                : null;
            simulationPausedTotalMs = Math.max(
                0,
                Number(data.pausedTotalMs) || 0
            );
            updatePauseButton();
            updateRuntime();
        }
    });


    controlSocket.on("connect_error", error => {

        console.error(
            "Socket.IO-Verbindungsfehler:",
            error.message
        );

        updateConnectionStatus(false);
    });


    controlSocket.on("disconnect", reason => {

        console.warn(
            "Socket.IO getrennt:",
            reason
        );

        updateConnectionStatus(false);
        pauseToggleInFlight = false;
        updatePauseButton();
    });


    controlSocket.on("pager_state", handlePagerState);
}


// =========================================
// SIMULATIONSDATEN ERSTELLEN
// =========================================

function getSimulationData() {

    return {

        timestamp: new Date().toISOString(),

        runtime: runtimeDisplay
            ? runtimeDisplay.textContent
            : "00:00",

        duration: durationSlider
            ? Number(durationSlider.value)
            : 0,

        resuscitation: resuscitationActive,

        paused: simulationPaused,
        pausedAt: simulationPausedAt,
        pausedTotalMs: simulationPausedTotalMs,

        ecgMode: ecgMode,
        ecgPathologies: JSON.parse(
            JSON.stringify(ecgPathologyConfig)
        ),

        ecgPatchesConnected: ecgPatchesConnected,
        defibPadsConnected: defibPadsConnected,

        spo2SensorConnected: spo2SensorConnected,

        alarm: lastAlarm,

        visibility: {
            vitals: { ...vitalVisibility },
            curves: { ...curveVisibility }
        },

        vitals: {

            hr: {
                current: vitals.hr.current,
                target: vitals.hr.target,
                enabled: vitals.hr.enabled
            },

            bp: {
                currentSystolic: vitals.bp.current,
                currentDiastolic: vitals.bp.currentSecondary,
                targetSystolic: vitals.bp.target,
                targetDiastolic: vitals.bp.targetSecondary,
                enabled: vitals.bp.enabled
            },

            af: {
                current: vitals.af.current,
                target: vitals.af.target,
                enabled: vitals.af.enabled
            },

            co2: {
                current: vitals.co2.current,
                target: vitals.co2.target,
                enabled: vitals.co2.enabled
            },

            spo2: {
                current: vitals.spo2.current,
                target: vitals.spo2.target,
                enabled: vitals.spo2.enabled
            }
        }
    };
}


// =========================================
// PERSISTIERTEN SERVERZUSTAND ÜBERNEHMEN
// =========================================

function applyPersistedSimulationState(state) {
    if (!state || typeof state !== "object") return;

    // Eine eventuell lokal noch laufende Wertübertragung darf nach einem
    // Reconnect keine älteren Werte über den gerade geladenen Serverstand legen.
    if (vitalTransitionInterval !== null) {
        clearInterval(vitalTransitionInterval);
        vitalTransitionInterval = null;
    }
    if (vitalTransition !== null) {
        vitalTransition = null;
        setVitalControlsDisabled(false);
        if (sendButton) {
            sendButton.classList.remove("canceling");
            setIconButtonText(sendButton, "send", "common.content.send");
        }
        if (transferStatus) {
            setTranslatedText(
                transferStatus,
                "instructor.content.serverStateRestored"
            );
        }
    }

    const stateVitals = state.vitals && typeof state.vitals === "object"
        ? state.vitals
        : {};

    const applyVital = (key, source) => {
        if (!source || typeof source !== "object" || !vitals[key]) return;
        const vital = vitals[key];

        ["current", "target"].forEach(property => {
            const value = Number(source[property]);
            if (source[property] !== undefined && Number.isFinite(value)) {
                vital[property] = Math.max(vital.min, Math.min(vital.max, value));
            }
        });

        if (typeof source.enabled === "boolean") {
            vital.enabled = source.enabled;
        }

        const slider = document.getElementById(`${key}Slider`);
        if (slider) slider.value = String(vital.target);
        updateVitalDisplay(key);
    };

    applyVital("hr", stateVitals.hr);
    applyVital("af", stateVitals.af);
    applyVital("co2", stateVitals.co2);
    applyVital("spo2", stateVitals.spo2);

    const bloodPressure = stateVitals.bp;
    if (bloodPressure && typeof bloodPressure === "object") {
        const readBP = (primary, legacy, fallback) => {
            const raw = bloodPressure[primary] !== undefined
                ? bloodPressure[primary]
                : bloodPressure[legacy];
            const value = Number(raw);
            return raw !== undefined && Number.isFinite(value) ? value : fallback;
        };

        const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
        const sysMax = Number(document.getElementById("bpSysSlider")?.max) || vitals.bp.max;
        const diaMax = Number(document.getElementById("bpDiaSlider")?.max) || vitals.bp.maxSecondary;

        const currentSys = clamp(
            readBP("currentSystolic", "current", vitals.bp.current),
            vitals.bp.min,
            sysMax
        );
        const currentDia = clamp(
            readBP("currentDiastolic", "currentSecondary", vitals.bp.currentSecondary),
            vitals.bp.minSecondary,
            Math.min(diaMax, Math.max(vitals.bp.minSecondary, currentSys - MIN_BP_GAP))
        );

        const targetSys = clamp(
            readBP("targetSystolic", "target", vitals.bp.target),
            vitals.bp.min,
            sysMax
        );
        const targetDia = clamp(
            readBP("targetDiastolic", "targetSecondary", vitals.bp.targetSecondary),
            vitals.bp.minSecondary,
            Math.min(diaMax, Math.max(vitals.bp.minSecondary, targetSys - MIN_BP_GAP))
        );

        vitals.bp.current = currentSys;
        vitals.bp.currentSecondary = currentDia;
        if (typeof bloodPressure.enabled === "boolean") {
            vitals.bp.enabled = bloodPressure.enabled;
        }
        setBloodPressureTarget(targetSys, targetDia, "sys");
        updateVitalDisplay("bp");
    }

    if (durationSlider && state.duration !== undefined) {
        const duration = Number(state.duration);
        if (Number.isFinite(duration)) {
            const min = Number(durationSlider.min) || 0;
            const max = Number(durationSlider.max) || 100000;
            durationSlider.value = String(Math.max(min, Math.min(max, duration)));
            updateDuration();
        }
    }

    if (state.ecgMode === 6 || state.ecgMode === 12) {
        ecgMode = state.ecgMode;
        if (ecgModeButton) {
            ecgModeButton.checked = ecgMode === 12;
        }
    }

    if (state.ecgPathologies && typeof state.ecgPathologies === "object") {
        const savedPathologies = state.ecgPathologies;
        ecgPathologyConfig = {
            ...ecgPathologyConfig,
            ...JSON.parse(JSON.stringify(savedPathologies)),
            selected: Array.isArray(savedPathologies.selected)
                ? [...savedPathologies.selected]
                : [...(ecgPathologyConfig.selected || [])],
            extrasystoles: {
                ...(ecgPathologyConfig.extrasystoles || {}),
                ...(savedPathologies.extrasystoles || {})
            }
        };
        loadECGPathologyForm();
    }

    if (typeof state.ecgPatchesConnected === "boolean") {
        ecgPatchesConnected = state.ecgPatchesConnected;
    }
    if (typeof state.defibPadsConnected === "boolean") {
        defibPadsConnected = state.defibPadsConnected;
    }
    if (typeof state.spo2SensorConnected === "boolean") {
        spo2SensorConnected = state.spo2SensorConnected;
    }

    const setConnectionButton = (button, connected, connectedTitle, disconnectedTitle) => {
        if (!button) return;
        button.classList.toggle("connected", connected);
        button.classList.toggle("disconnected", !connected);
        button.title = connected ? connectedTitle : disconnectedTitle;
        button.setAttribute("aria-label", button.title);
    };

    setConnectionButton(
        patchButton,
        ecgPatchesConnected,
        "EKG-Patches angeschlossen",
        "EKG-Patches nicht angeschlossen"
    );
    if (patchButton) {
        const titleKey = ecgPatchesConnected
            ? "instructor.content.ecgElectrodesConnected"
            : "instructor.content.ecgElectrodesDisconnected";
        setTranslatedAttribute(patchButton, "title", titleKey);
        setTranslatedAttribute(patchButton, "aria-label", titleKey);
    }
    setConnectionButton(
        defibPadsButton,
        defibPadsConnected,
        "Defibrillationselektroden angeschlossen",
        "Defibrillationselektroden nicht angeschlossen"
    );
    if (defibPadsButton) {
        const titleKey = defibPadsConnected
            ? "instructor.content.defibrillationPadsConnected"
            : "instructor.content.defibrillationPadsDisconnected";
        setTranslatedAttribute(defibPadsButton, "title", titleKey);
        setTranslatedAttribute(defibPadsButton, "aria-label", titleKey);
    }
    if (spo2SensorButton) {
        spo2SensorButton.innerHTML = '<i data-lucide="activity"></i>';
        setConnectionButton(
            spo2SensorButton,
            spo2SensorConnected,
            "SpO₂-Sensor angeschlossen",
            "SpO₂-Sensor nicht angeschlossen"
        );
        const titleKey = spo2SensorConnected
            ? "instructor.content.spo2SensorConnected"
            : "instructor.content.spo2SensorDisconnected";
        setTranslatedAttribute(spo2SensorButton, "title", titleKey);
        setTranslatedAttribute(spo2SensorButton, "aria-label", titleKey);
    }

    if (typeof state.resuscitation === "boolean") {
        resuscitationActive = state.resuscitation;
        updateResuscitationUI();
    }

    if (Object.prototype.hasOwnProperty.call(state, "alarm")) {
        lastAlarm = state.alarm && typeof state.alarm === "object"
            ? { ...state.alarm }
            : null;
        if (alarmKeyword) alarmKeyword.value = lastAlarm?.keyword || "";
        if (alarmInfo) alarmInfo.value = lastAlarm?.info || "";
        if (alarmAddress) alarmAddress.value = lastAlarm?.address || "";
    }

    if (state.visibility && typeof state.visibility === "object") {
        const savedVitals = state.visibility.vitals;
        const savedCurves = state.visibility.curves;

        if (savedVitals && typeof savedVitals === "object") {
            Object.keys(vitalVisibility).forEach(key => {
                if (typeof savedVitals[key] === "boolean") {
                    vitalVisibility[key] = savedVitals[key];
                }
            });
        }
        if (savedCurves && typeof savedCurves === "object") {
            Object.keys(curveVisibility).forEach(key => {
                if (typeof savedCurves[key] === "boolean") {
                    curveVisibility[key] = savedCurves[key];
                }
            });
        }

        document.querySelectorAll(".eye-button[data-visibility]").forEach(button => {
            const group = visibilityGroups[button.dataset.visibility];
            if (!group) return;
            const visible =
                group.vitals.every(key => vitalVisibility[key]) &&
                group.curves.every(key => curveVisibility[key]);
            updateEyeButton(button, visible, group.labelKey);
        });

        document.querySelectorAll(".eye-button[data-curve]").forEach(button => {
            const key = button.dataset.curve;
            if (!(key in curveVisibility)) return;
            updateEyeButton(button, curveVisibility[key], curveLabels[key] || key);
        });
    }

    updateAllMonitorPreviews();

    if (typeof state.paused === "boolean") {
        simulationPaused = state.paused;
        simulationPausedAt = state.pausedAt !== null &&
            state.pausedAt !== undefined && Number.isFinite(Number(state.pausedAt))
            ? Number(state.pausedAt)
            : null;
        simulationPausedTotalMs = Math.max(0, Number(state.pausedTotalMs) || 0);
    }

    updatePauseButton();
    updateRuntime();
    refreshIcons();
}


// =========================================
// SIMULATIONSDATEN ÜBER SOCKET.IO SENDEN
// =========================================

function sendSimulationData(
    successMessage = "instructor.content.simulationDataSentSuccessfully",
    silent = false,
    onComplete = null
) {

    if (!controlSocket) {

        if (!silent) {
            showToast("instructor.content.noSocketConnectionAvailable");
        }

        console.error("Keine Socket.IO-Verbindung initialisiert.");
        if (typeof onComplete === "function") {
            onComplete({ success: false, error: "Keine Socket-Verbindung." });
        }
        return false;
    }

    if (!controlSocket.connected) {

        if (!silent) {
            showToast("instructor.errors.monitorConnectionUnavailable");
        }

        console.error("Socket.IO ist momentan nicht verbunden.");
        if (typeof onComplete === "function") {
            onComplete({ success: false, error: "Socket.IO ist nicht verbunden." });
        }
        return false;
    }

    if (!initialSimulationStateReceived) {
        if (!silent) {
            showToast("instructor.content.synchronizingSimulationStatePleaseWait");
        }
        if (typeof onComplete === "function") {
            onComplete({ success: false, error: "Initialer Serverzustand steht noch aus." });
        }
        return false;
    }

    const simulationData = getSimulationData();

    console.log(
        "Sende Simulationsdaten:",
        simulationData
    );

    controlSocket.emit(
        "simulation_update",
        simulationData,
        response => {

            console.log(
                "Antwort des Servers:",
                response
            );

            if (response && response.success) {

                if (!silent) {
                    showToast(successMessage);
                }

            } else {

                console.error(
                    "Server hat die Übertragung abgelehnt:",
                    response
                );

                showToast("instructor.errors.transferFailed");
            }

            if (typeof onComplete === "function") {
                onComplete(response || { success: false });
            }
        }
    );

    return true;
}


// =========================================
// SENSORÄNDERUNGEN OFFLINE VORMERKEN
// =========================================

function sendHardwareStateUpdate(field, successMessage) {
    const value = field === "ecgPatchesConnected"
        ? ecgPatchesConnected
        : spo2SensorConnected;

    // Bis zur bestätigten Serverantwort bleibt die Änderung vorgemerkt.
    // So geht sie auch dann nicht verloren, wenn die Verbindung während
    // eines laufenden Socket-Acknowledgements abbricht.
    pendingHardwareState[field] = value;

    if (!controlSocket || !controlSocket.connected || !initialSimulationStateReceived) {
        showToast("instructor.content.changeQueuedAndWillBeSentAfterReconnection");
        return false;
    }

    return sendSimulationData(successMessage, true, response => {
        if (response && response.success) {
            if (pendingHardwareState[field] === value) {
                delete pendingHardwareState[field];
            }
        } else {
            pendingHardwareState[field] = field === "ecgPatchesConnected"
                ? ecgPatchesConnected
                : spo2SensorConnected;
        }
    });
}


function flushPendingHardwareState() {
    const pending = { ...pendingHardwareState };
    const fields = Object.keys(pending);
    if (fields.length === 0) return false;

    fields.forEach(field => {
        if (field === "ecgPatchesConnected") {
            ecgPatchesConnected = pending[field];
        } else if (field === "spo2SensorConnected") {
            spo2SensorConnected = pending[field];
        }
    });

    // Die Serverwerte wurden zuvor hydratisiert; nur die während der
    // Unterbrechung bewusst geänderten Sensorfelder werden darübergelegt.
    if (Object.prototype.hasOwnProperty.call(pending, "ecgPatchesConnected")) {
        patchButton?.classList.toggle("connected", ecgPatchesConnected);
        patchButton?.classList.toggle("disconnected", !ecgPatchesConnected);
        if (patchButton) {
            setTranslatedAttribute(
                patchButton,
                "title",
                ecgPatchesConnected
                    ? "instructor.content.ecgElectrodesConnected"
                    : "instructor.content.ecgElectrodesDisconnected"
            );
        }
    }
    if (Object.prototype.hasOwnProperty.call(pending, "spo2SensorConnected")) {
        if (spo2SensorButton) {
            spo2SensorButton.innerHTML = '<i data-lucide="activity"></i>';
            spo2SensorButton.classList.toggle("connected", spo2SensorConnected);
            spo2SensorButton.classList.toggle("disconnected", !spo2SensorConnected);
            setTranslatedAttribute(
                spo2SensorButton,
                "title",
                spo2SensorConnected
                    ? "instructor.content.spo2SensorConnected"
                    : "instructor.content.spo2SensorDisconnected"
            );
        }
    }
    refreshIcons();
    updateMonitorPreview("spo2");

    const sent = sendSimulationData("instructor.content.sendingQueuedSensorChanges", true, response => {
        if (response && response.success) {
            fields.forEach(field => {
                if (pendingHardwareState[field] === pending[field]) {
                    delete pendingHardwareState[field];
                }
            });
        } else {
            fields.forEach(field => {
                pendingHardwareState[field] = field === "ecgPatchesConnected"
                    ? ecgPatchesConnected
                    : spo2SensorConnected;
            });
        }
    });

    if (!sent) {
        fields.forEach(field => {
            pendingHardwareState[field] = field === "ecgPatchesConnected"
                ? ecgPatchesConnected
                : spo2SensorConnected;
        });
    }
    return sent;
}


// =========================================
// SIMULATION PAUSIEREN / FORTSETZEN
// =========================================

function updatePauseButton() {
    if (!pauseSimulationButton) return;

    const simulationHasStarted = timerStartedAt !== null &&
        timerStartedAt !== undefined;
    pauseSimulationButton.disabled = !simulationHasStarted || pauseToggleInFlight;
    setTranslatedAttribute(
        pauseSimulationButton,
        "title",
        simulationHasStarted
            ? "instructor.content.pauseOrResumeTheSimulationAtTheSamePoint"
            : "instructor.content.pausingIsAvailableAfterTheSimulationHasStarted"
    );
    pauseSimulationButton.classList.toggle("is-paused", simulationPaused);
    pauseSimulationButton.setAttribute(
        "aria-pressed",
        simulationPaused ? "true" : "false"
    );
    setIconButtonText(
        pauseSimulationButton,
        simulationPaused ? "play" : "pause",
        simulationPaused
            ? "instructor.content.resumeSimulation"
            : "pages.content.pauseSimulation"
    );
}

function toggleSimulationPause() {
    if (!pauseSimulationButton || pauseSimulationButton.disabled || pauseToggleInFlight) return;

    if (!controlSocket || !controlSocket.connected) {
        showToast("instructor.errors.noConnectionToTheMonitorThePauseCouldNotBeTransmitted");
        return;
    }

    const previousState = {
        paused: simulationPaused,
        pausedAt: simulationPausedAt,
        pausedTotalMs: simulationPausedTotalMs
    };
    const now = Date.now();

    if (simulationPaused) {
        if (simulationPausedAt !== null) {
            simulationPausedTotalMs += Math.max(0, now - simulationPausedAt);
        }
        simulationPaused = false;
        simulationPausedAt = null;
    } else {
        simulationPaused = true;
        simulationPausedAt = now;
    }

    pauseToggleInFlight = true;
    updatePauseButton();
    updateRuntime();

    const successMessage = simulationPaused
        ? "instructor.content.simulationPaused"
        : "instructor.content.simulationIsResuming";

    const accepted = sendSimulationData(successMessage, false, response => {
        pauseToggleInFlight = false;

        if (response && response.success) {
            updatePauseButton();
            return;
        }

        // Bei einem Serverfehler den lokalen Zustand zurückrollen.
        simulationPaused = previousState.paused;
        simulationPausedAt = previousState.pausedAt;
        simulationPausedTotalMs = previousState.pausedTotalMs;
        updatePauseButton();
        updateRuntime();
    });

    if (!accepted) {
        pauseToggleInFlight = false;
        simulationPaused = previousState.paused;
        simulationPausedAt = previousState.pausedAt;
        simulationPausedTotalMs = previousState.pausedTotalMs;
        updatePauseButton();
        updateRuntime();
    }
}

pauseSimulationButton?.addEventListener("click", toggleSimulationPause);


// =========================================
// LUCIDE ICONS
// =========================================

function refreshIcons() {

    if (window.lucide) {
        window.lucide.createIcons();
    }
}


// =========================================
// AUGEN-BUTTON DARSTELLUNG
// =========================================

function updateEyeButton(button, visible, labelKey) {

    if (!button || !labelKey) return;

    const tooltipKey = visible
        ? "common.accessibility.displayEnabled"
        : "common.accessibility.displayDisabled";
    button.title = i18n.t(tooltipKey, { label: i18n.t(labelKey) });

    if (visible) {

        button.classList.remove("inactive");
        button.classList.add("active");

        button.innerHTML = '<i data-lucide="eye"></i>';

    } else {

        button.classList.remove("active");
        button.classList.add("inactive");

        button.innerHTML = '<i data-lucide="eye-off"></i>';
    }

    refreshIcons();
}


// =========================================
// KOMBINIERTE MONITORSICHTBARKEIT
// =========================================

const visibilityGroups = {

    spo2: {
        labelKey: "instructor.content.spo2OxygenSaturation",
        vitals: ["hr", "spo2"],
        curves: ["spo2"]
    },

    ecg: {
        labelKey: "instructor.content.ecgLead",
        vitals: [],
        curves: ["ecg"]
    },

    co2: {
        labelKey: "instructor.content.etco2",
        vitals: ["co2"],
        curves: ["co2"]
    },

    af: {
        labelKey: "instructor.content.respiratoryRate",
        vitals: ["af"],
        curves: ["resp"]
    },

    bp: {
        labelKey: "instructor.content.bloodPressure",
        vitals: ["bp"],
        curves: ["art"]
    }
};


// =========================================
// AUGEN-BUTTONS INITIALISIEREN
// =========================================

document.querySelectorAll(".eye-button[data-visibility]").forEach(button => {

    const key = button.dataset.visibility;
    const group = visibilityGroups[key];

    if (!group) return;

    const isVisible = () => {

        const vitalStates = group.vitals.map(
            vital => vitalVisibility[vital]
        );

        const curveStates = group.curves.map(
            curve => curveVisibility[curve]
        );

        return [...vitalStates, ...curveStates].every(
            state => state === true
        );
    };

    updateEyeButton(
        button,
        isVisible(),
        group.labelKey
    );

    button.addEventListener("click", () => {

        const newVisibility = !isVisible();

        group.vitals.forEach(vital => {
            vitalVisibility[vital] = newVisibility;
        });

        group.curves.forEach(curve => {
            curveVisibility[curve] = newVisibility;
        });

        updateAllMonitorPreviews();
        updateEyeButton(
            button,
            newVisibility,
            group.labelKey
        );

        sendSimulationData("instructor.messages.vitalDisplayUpdated");
    });
});


// =========================================
// KURVEN SICHTBARKEIT
// =========================================

const curveLabels = {
    ecg: "instructor.content.ecgLead",
    spo2: "instructor.content.spo2OxygenSaturation",
    co2: "instructor.content.etco2",
    art: "instructor.status.bpArterialBloodPressure",
    resp: "instructor.content.respiratoryRate"
};


document.querySelectorAll(".eye-button[data-curve]").forEach(button => {

    const key = button.dataset.curve;

    updateEyeButton(
        button,
        curveVisibility[key] === true,
        curveLabels[key]
    );

    button.addEventListener("click", () => {

        if (!(key in curveVisibility)) return;

        curveVisibility[key] = !curveVisibility[key];

        updateAllMonitorPreviews();
        updateEyeButton(
            button,
            curveVisibility[key],
            curveLabels[key]
        );

        sendSimulationData("instructor.messages.waveformDisplayUpdated");
    });
});

window.addEventListener("taviq-language-change", () => {
    document.querySelectorAll(".eye-button[data-visibility]").forEach(button => {
        const group = visibilityGroups[button.dataset.visibility];
        if (!group) return;
        const visible = [...group.vitals, ...group.curves].every(key =>
            Object.prototype.hasOwnProperty.call(vitalVisibility, key)
                ? vitalVisibility[key]
                : curveVisibility[key]
        );
        updateEyeButton(button, visible, group.labelKey);
    });

    document.querySelectorAll(".eye-button[data-curve]").forEach(button => {
        const key = button.dataset.curve;
        updateEyeButton(
            button,
            curveVisibility[key] === true,
            curveLabels[key]
        );
    });
});


// =========================================
// SIMULATIONSZEIT
// =========================================

function updateRuntime() {

    if (!runtimeDisplay) return;

    if (timerStartedAt === null || timerStartedAt === undefined) {

        runtimeDisplay.textContent = "00:00";

        return;
    }

    const now = Date.now();
    const activePauseMs = simulationPaused && simulationPausedAt !== null
        ? Math.max(0, now - simulationPausedAt)
        : 0;
    const elapsed = Math.max(
        0,
        Math.floor(
            (now - timerStartedAt * 1000 - simulationPausedTotalMs - activePauseMs) / 1000
        )
    );

    const hours = Math.floor(elapsed / 3600);
    const minutes = Math.floor((elapsed % 3600) / 60);
    const seconds = elapsed % 60;

    if (hours > 0) {

        runtimeDisplay.textContent =
            `${String(hours).padStart(2, "0")}:` +
            `${String(minutes).padStart(2, "0")}:` +
            `${String(seconds).padStart(2, "0")}`;

    } else {

        runtimeDisplay.textContent =
            `${String(minutes).padStart(2, "0")}:` +
            `${String(seconds).padStart(2, "0")}`;
    }
}

updateRuntime();

setInterval(updateRuntime, 1000);

function updateLocalTime() {
    if (!localTimeDisplay) return;

    localTimeDisplay.textContent = new Date().toLocaleTimeString(
        window.TaviqI18n?.locale?.() || "de-DE",
        { hour: "2-digit", minute: "2-digit" }
    );
}

updateLocalTime();
setInterval(updateLocalTime, 1000);


// =========================================
// ZEITSTEUERUNG
// =========================================

function formatDuration(seconds) {

    seconds = Math.max(0, Math.round(seconds));

    if (seconds === 0) return i18n.t("instructor.content.durationSeconds", { seconds: 0 });

    if (seconds < 60) {
        return seconds === 1
            ? i18n.t("instructor.content.durationSecond", { seconds })
            : i18n.t("instructor.content.durationSeconds", { seconds });
    }

    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;

    if (remainingSeconds === 0) {
        return minutes === 1
            ? i18n.t("instructor.content.durationMinute", { minutes })
            : i18n.t("instructor.content.durationMinutes", { minutes });
    }

    return i18n.t("instructor.content.durationMinutesAndSeconds", {
        minutes,
        seconds: remainingSeconds
    });
}


function updateDuration() {

    if (!durationSlider || !durationDisplay) return;

    const value = Number(durationSlider.value);

    const min = Number(durationSlider.min);
    const max = Number(durationSlider.max);

    const percentage =
        ((value - min) / (max - min)) * 100;

    durationSlider.style.removeProperty("background");
    durationSlider.style.setProperty("--timeline-progress", `${percentage}%`);

    const formattedDuration = formatDuration(value);
    durationDisplay.textContent = formattedDuration;
    durationSlider.setAttribute("aria-valuetext", formattedDuration);
}

window.addEventListener("taviq-language-change", updateDuration);


if (durationSlider) {

    durationSlider.addEventListener("input", updateDuration);

    updateDuration();
}


// =========================================
// VITALWERTE ANZEIGEN
// =========================================

function updateVitalDisplay(key) {

    const vital = vitals[key];

    if (!vital) return;

    const transitioning = vitalTransition !== null;

    if (key === "bp") {

        const systolic = transitioning
            ? vital.current
            : vital.target;

        const diastolic = transitioning
            ? vital.currentSecondary
            : vital.targetSecondary;

        const element = document.getElementById("bpValue");

        if (element) {
            element.textContent = `${systolic}/${diastolic}`;
        }

    } else {

        const element = document.getElementById(`${key}Value`);

        if (element) {
            element.textContent = transitioning
                ? vital.current
                : vital.target;
        }
    }

    updateMonitorPreview(key);
}

function updateMonitorPreview(key) {
    const element = document.getElementById(
        `monitor${key.charAt(0).toUpperCase()}${key.slice(1)}Value`
    );
    const vital = vitals[key];
    if (!element || !vital) return;

    const visible = {
        hr: vitalVisibility.hr || curveVisibility.ecg || curveVisibility.spo2,
        bp: vitalVisibility.bp || curveVisibility.art,
        af: vitalVisibility.af || curveVisibility.resp,
        co2: vitalVisibility.co2 || curveVisibility.co2,
        spo2:
            vitalVisibility.spo2 && spo2SensorConnected
    }[key];

    if (!visible) {
        element.textContent = window.TaviqI18n
            ? window.TaviqI18n.t("instructor.content.monitorValueHidden")
            : "ausgeblendet";
        return;
    }

    const transitioning = vitalTransition !== null;
    if (key === "bp") {
        const systolic = transitioning ? vital.current : vital.target;
        const diastolic = transitioning
            ? vital.currentSecondary
            : vital.targetSecondary;
        element.textContent = `${systolic}/${diastolic} mmHg`;
        return;
    }

    const value = transitioning ? vital.current : vital.target;
    const units = {
        hr: "bpm",
        af: "/min",
        co2: "mmHg",
        spo2: "%"
    };
    element.textContent = `${Math.round(value)} ${units[key]}`;
}

function updateAllMonitorPreviews() {
    Object.keys(vitals).forEach(updateMonitorPreview);
}

// =========================================
// BLUTDRUCK-SICHERHEIT
// =========================================

function setBloodPressureTarget(sys, dia, changed = "sys") {

    const sysSlider = document.getElementById("bpSysSlider");
    const diaSlider = document.getElementById("bpDiaSlider");

    if (!sysSlider || !diaSlider) return;

    const sysMin = Number(sysSlider.min);
    const sysMax = Number(sysSlider.max);
    const diaMin = Number(diaSlider.min);
    const diaMax = vitals.bp.maxSecondary;

    sys = Math.round(Number(sys));
    dia = Math.round(Number(dia));

    sys = Math.max(sysMin, Math.min(sysMax, sys));
    dia = Math.max(diaMin, Math.min(diaMax, dia));

    if (dia > sys - MIN_BP_GAP) {
        dia = Math.max(diaMin, sys - MIN_BP_GAP);
    }

    sysSlider.value = sys;
    diaSlider.value = dia;

    vitals.bp.target = sys;
    vitals.bp.targetSecondary = dia;

    updateVitalDisplay("bp");
}


// =========================================
// VITALPARAMETER SCHIEBEREGLER
// =========================================

function updateVitalFromSlider(key, changed = null) {

    const vital = vitals[key];

    if (!vital) return;

    if (key === "bp") {

        const sysSlider = document.getElementById("bpSysSlider");
        const diaSlider = document.getElementById("bpDiaSlider");

        if (!sysSlider || !diaSlider) return;

        setBloodPressureTarget(
            Number(sysSlider.value),
            Number(diaSlider.value),
            changed
        );

    } else {

        const slider = document.getElementById(`${key}Slider`);

        if (!slider) return;

        vital.target = Number(slider.value);

        updateVitalDisplay(key);
    }
}


Object.keys(vitals).forEach(key => {

    if (key === "bp") {

        const sysSlider = document.getElementById("bpSysSlider");
        const diaSlider = document.getElementById("bpDiaSlider");

        if (sysSlider) {

            sysSlider.min = MIN_BP_GAP;

            sysSlider.addEventListener("input", () => {
                updateVitalFromSlider("bp", "sys");
            });
        }

        if (diaSlider) {

            diaSlider.addEventListener("input", () => {
                updateVitalFromSlider("bp", "dia");
            });
        }

        setBloodPressureTarget(
            vitals.bp.target,
            vitals.bp.targetSecondary,
            "sys"
        );

    } else {

        const slider = document.getElementById(`${key}Slider`);

        if (slider) {

            slider.addEventListener("input", () => {
                updateVitalFromSlider(key);
            });
        }
    }
});


// =========================================
// VITALWERTE ÜBERTRAGUNG
// =========================================

function setVitalControlsDisabled(disabled) {

    document.querySelectorAll(
        ".vital-card input[type='range'], .options-menu button"
    ).forEach(element => {
        element.disabled = disabled;
    });

    if (durationSlider) {
        durationSlider.disabled = disabled;
    }
}


// =========================================
// FORTSCHRITTSANZEIGE
// =========================================

function updateTransferProgress(progress, remainingKey, remainingParams = {}) {

    if (!transferProgress) return;

    const percentage = Math.round(
        Math.max(0, Math.min(1, progress)) * 100
    );

    transferProgress.hidden = false;

    if (transferProgressBar) {
        transferProgressBar.style.width = `${percentage}%`;
    }

    if (transferPercent) {
        transferPercent.textContent = `${percentage} %`;
    }

    if (transferProgressTrack) {
        transferProgressTrack.setAttribute(
            "aria-valuenow",
            percentage
        );
    }

    if (remainingKey === "instructor.content.remainingDuration") {
        transferRemainingSeconds = remainingParams.seconds;
    } else {
        transferRemainingSeconds = null;
    }

    if (transferRemaining && remainingKey) {
        const params = remainingKey === "instructor.content.remainingDuration"
            ? { duration: formatDuration(remainingParams.seconds) }
            : remainingParams;
        setTranslatedText(transferRemaining, remainingKey, params);
    }
}

let transferRemainingSeconds = null;

window.addEventListener("taviq-language-change", () => {
    if (transferRemainingSeconds !== null) {
        setTranslatedText(transferRemaining, "instructor.content.remainingDuration", {
            duration: formatDuration(transferRemainingSeconds)
        });
    }
});


// =========================================
// INTERPOLATION
// =========================================

function interpolateValue(start, target, progress) {

    return Math.round(
        start + (target - start) * progress
    );
}


// =========================================
// ZWISCHENWERTE ANWENDEN
// =========================================

function applyTransitionValues(values) {

    vitals.hr.current = values.hr;

    vitals.bp.current = values.bpSys;

    vitals.bp.currentSecondary = Math.max(
        0,
        Math.min(
            values.bpDia,
            values.bpSys - MIN_BP_GAP
        )
    );

    vitals.af.current = values.af;
    vitals.co2.current = values.co2;
    vitals.spo2.current = values.spo2;

    Object.keys(vitals).forEach(key => {
        updateVitalDisplay(key);
    });
}


// =========================================
// ZEITGESTEUERTE ÜBERTRAGUNG STARTEN
// =========================================

function startVitalTransition() {

    if (!controlSocket || !controlSocket.connected) {

        showToast("instructor.content.noConnectionToTheMonitor");

        return;
    }

    const durationSeconds = Number(
        durationSlider ? durationSlider.value : 0
    );

    const durationMs = durationSeconds * 1000;

    const start = {
        hr: vitals.hr.current,
        bpSys: vitals.bp.current,
        bpDia: vitals.bp.currentSecondary,
        af: vitals.af.current,
        co2: vitals.co2.current,
        spo2: vitals.spo2.current
    };

    const target = {
        hr: vitals.hr.target,
        bpSys: vitals.bp.target,
        bpDia: vitals.bp.targetSecondary,
        af: vitals.af.target,
        co2: vitals.co2.target,
        spo2: vitals.spo2.target
    };

    if (durationMs <= 0) {

        applyTransitionValues(target);

        sendSimulationData(
            "instructor.content.sendVitalSignsImmediately"
        );

        updateTransferProgress(
            1,
            "instructor.content.allTargetValuesReached"
        );

        if (transferStatus) {
            setTranslatedText(
                transferStatus,
                "instructor.content.transferComplete"
            );
        }

        showToast("instructor.content.vitalSignsSent");

        return;
    }

    vitalTransition = {
        start: start,
        target: target,
        startedAt: Date.now(),
        durationMs: durationMs,
        lastSentSecond: -1
    };

    setVitalControlsDisabled(true);

    if (sendButton) {

        sendButton.classList.add("canceling");

        setIconButtonText(sendButton, "x", "common.content.cancel");
    }

    if (transferStatus) {
        setTranslatedText(
            transferStatus,
            "instructor.content.adjustingVitalSigns"
        );
    }

    showToast("instructor.content.timedTransferStarted");

    updateTransferProgress(
        0,
        "instructor.content.remainingDuration",
        { seconds: durationSeconds }
    );

    updateVitalTransition();

    vitalTransitionInterval = setInterval(
        updateVitalTransition,
        TRANSITION_TICK_MS
    );
}


// =========================================
// ÜBERTRAGUNG AKTUALISIEREN
// =========================================

function updateVitalTransition() {

    if (!vitalTransition) return;

    const transition = vitalTransition;

    const elapsed = Math.max(
        0,
        Date.now() - transition.startedAt
    );

    const progress = Math.min(
        1,
        elapsed / transition.durationMs
    );

    const values = {

        hr: interpolateValue(
            transition.start.hr,
            transition.target.hr,
            progress
        ),

        bpSys: interpolateValue(
            transition.start.bpSys,
            transition.target.bpSys,
            progress
        ),

        bpDia: interpolateValue(
            transition.start.bpDia,
            transition.target.bpDia,
            progress
        ),

        af: interpolateValue(
            transition.start.af,
            transition.target.af,
            progress
        ),

        co2: interpolateValue(
            transition.start.co2,
            transition.target.co2,
            progress
        ),

        spo2: interpolateValue(
            transition.start.spo2,
            transition.target.spo2,
            progress
        )
    };

    applyTransitionValues(values);

    const remainingSeconds = Math.ceil(
        (transition.durationMs - elapsed) / 1000
    );

    updateTransferProgress(
        progress,
        "instructor.content.remainingDuration",
        { seconds: remainingSeconds }
    );

    const elapsedWholeSeconds = Math.floor(
        elapsed / 1000
    );

    if (
        elapsedWholeSeconds > transition.lastSentSecond ||
        progress >= 1
    ) {

        transition.lastSentSecond = elapsedWholeSeconds;

        sendSimulationData(
            "instructor.content.intermediateValuesSent",
            true
        );
    }

    if (progress >= 1) {
        finishVitalTransition();
    }
}


// =========================================
// ÜBERTRAGUNG ABSCHLIESSEN
// =========================================

function finishVitalTransition() {

    if (!vitalTransition) return;

    if (vitalTransitionInterval !== null) {

        clearInterval(vitalTransitionInterval);

        vitalTransitionInterval = null;
    }

    const target = vitalTransition.target;

    applyTransitionValues(target);

    const sent = sendSimulationData(
        "instructor.content.allVitalSignsTransferred",
        true
    );

    vitalTransition = null;

    setVitalControlsDisabled(false);

    if (sendButton) {

        sendButton.classList.remove("canceling");

        setIconButtonText(sendButton, "send", "common.content.send");
    }

    if (transferStatus) {
        setTranslatedText(
            transferStatus,
            sent
                ? "instructor.content.transferComplete"
                : "instructor.errors.transferFailed"
        );
    }

    updateTransferProgress(
        1,
        "instructor.content.allTargetValuesReached"
    );

    showToast(sent
        ? "instructor.content.allVitalSignsTransferred"
        : "instructor.errors.monitorConnectionUnavailable");
}


// =========================================
// ÜBERTRAGUNG ABBRECHEN
// =========================================

function cancelVitalTransition() {

    if (!vitalTransition) return;

    if (vitalTransitionInterval !== null) {

        clearInterval(vitalTransitionInterval);

        vitalTransitionInterval = null;
    }

    Object.keys(vitals).forEach(key => {
        vitals[key].target = vitals[key].current;
    });

    vitals.bp.targetSecondary =
        vitals.bp.currentSecondary;

    ["hr", "af", "co2", "spo2"].forEach(key => {

        const slider = document.getElementById(`${key}Slider`);

        if (slider) {
            slider.value = vitals[key].current;
        }
    });

    setBloodPressureTarget(
        vitals.bp.current,
        vitals.bp.currentSecondary,
        "sys"
    );

    vitalTransition = null;

    setVitalControlsDisabled(false);

    if (sendButton) {

        sendButton.classList.remove("canceling");

        setIconButtonText(sendButton, "send", "common.content.send");
    }

    Object.keys(vitals).forEach(key => {
        updateVitalDisplay(key);
    });

    if (transferStatus) {
        setTranslatedText(transferStatus, "instructor.content.transferCancelled");
    }

    setTranslatedText(transferRemaining, "instructor.content.keepCurrentValues");

    sendSimulationData(
        "instructor.content.keepCurrentValues",
        true
    );

    showToast("instructor.content.valueTransferCancelled");
}


// =========================================
// SENDEN / ABBRECHEN
// =========================================

function toggleVitalTransition() {

    if (vitalTransition !== null) {
        cancelVitalTransition();
    } else {
        startVitalTransition();
    }
}


// =========================================
// EKG-PATCHES
// =========================================

if (patchButton) {

    patchButton.addEventListener("click", () => {

        ecgPatchesConnected = !ecgPatchesConnected;

        if (ecgPatchesConnected) {

            patchButton.classList.remove("disconnected");
            patchButton.classList.add("connected");

            setTranslatedAttribute(
                patchButton,
                "title",
                "instructor.content.ecgElectrodesConnected"
            );

            showToast("instructor.content.ecgElectrodesConnectedByEkgpatchesangeschlossen");

        } else {

            patchButton.classList.remove("connected");
            patchButton.classList.add("disconnected");

            setTranslatedAttribute(
                patchButton,
                "title",
                "instructor.content.ecgElectrodesDisconnected"
            );

            showToast("instructor.content.ecgElectrodesDisconnectedByEkgpatchesgetrennt");
        }

        sendHardwareStateUpdate(
            "ecgPatchesConnected",
            ecgPatchesConnected
                ? "instructor.content.ecgElectrodesConnectedByEkgpatchesangeschlossen"
                : "instructor.content.ecgElectrodesDisconnectedByEkgpatchesgetrennt"
        );
    });
}

// =========================================
// DEFIBRILLATIONSELEKTRODEN
// =========================================

if (defibPadsButton) {

    defibPadsButton.addEventListener("click", () => {

        defibPadsConnected = !defibPadsConnected;

        if (defibPadsConnected) {

            defibPadsButton.classList.remove("disconnected");
            defibPadsButton.classList.add("connected");

            setTranslatedAttribute(
                defibPadsButton,
                "title",
                "instructor.content.defibrillationPadsConnected"
            );

        } else {

            defibPadsButton.classList.remove("connected");
            defibPadsButton.classList.add("disconnected");

            setTranslatedAttribute(
                defibPadsButton,
                "title",
                "instructor.content.defibrillationPadsDisconnected"
            );
        }

        sendSimulationData(
            defibPadsConnected
                ? "instructor.content.defibrillationPadsConnected"
                : "instructor.content.defibrillationPadsRemoved"
        );
    });
}


// =========================================
// OPTIONS-MENÜS
// =========================================

document.querySelectorAll(".options-button").forEach(button => {

    button.addEventListener("click", event => {

        event.stopPropagation();

        const key = button.dataset.menu;
        const menu = document.getElementById(`menu-${key}`);

        if (!menu) return;

        document.querySelectorAll(".options-menu").forEach(otherMenu => {

            if (otherMenu !== menu) {
                otherMenu.classList.remove("show");
            }
        });

        menu.classList.toggle("show");
    });
});


document.addEventListener("click", event => {

    if (
        !event.target.closest(".options-menu") &&
        !event.target.closest(".options-button")
    ) {

        document.querySelectorAll(".options-menu").forEach(menu => {
            menu.classList.remove("show");
        });
    }
});


// =========================================
// MINIMALWERT / MAXIMALWERT / RESET
// =========================================

document.querySelectorAll(".options-menu button").forEach(button => {

    button.addEventListener("click", () => {

        const key = button.dataset.vital;
        const action = button.dataset.action;

        const vital = vitals[key];

        if (!vital || vitalTransition !== null) return;

        if (key === "bp") {

            const sysSlider = document.getElementById("bpSysSlider");
            const diaSlider = document.getElementById("bpDiaSlider");

            if (!sysSlider || !diaSlider) return;

            if (action === "min") {

                setBloodPressureTarget(MIN_BP_GAP, 0, "sys");

            } else if (action === "max") {

                setBloodPressureTarget(
                    Number(sysSlider.max),
                    vital.maxSecondary,
                    "sys"
                );

            } else if (action === "reset") {

                setBloodPressureTarget(
                    vital.default,
                    vital.defaultSecondary,
                    "sys"
                );
            }

        } else {

            const slider = document.getElementById(`${key}Slider`);

            if (!slider) return;

            if (action === "min") {
                vital.target = vital.min;
            } else if (action === "max") {
                vital.target = Number(slider.max);
            } else if (action === "reset") {
                vital.target = vital.default;
            }

            slider.value = vital.target;

            updateVitalDisplay(key);
        }

        document.querySelectorAll(".options-menu").forEach(menu => {
            menu.classList.remove("show");
        });

        const vitalLabelKeys = {
            hr: "instructor.content.heartRate",
            bp: "instructor.content.bloodPressure",
            af: "instructor.content.respiratoryRate",
            co2: "instructor.content.etco2",
            spo2: "instructor.content.spo2OxygenSaturation"
        };
        showToast("instructor.messages.vitalAdjusted", {
            vital: i18n.t(vitalLabelKeys[key])
        });
    });
});


// =========================================
// EKG-ABLEITUNG
// =========================================

if (ecgModeButton) {

    ecgModeButton.addEventListener("change", () => {

        ecgMode = ecgModeButton.checked ? 12 : 6;

        showToast("instructor.messages.ecgLeadSetToChannels", {
            channels: ecgMode
        });

        sendSimulationData("instructor.messages.ecgLeadUpdated");
    });
}


// =========================================
// SPO2-SENSOR
// =========================================

if (spo2SensorButton) {

    spo2SensorButton.addEventListener("click", () => {

        spo2SensorConnected = !spo2SensorConnected;
        updateMonitorPreview("spo2");

        if (spo2SensorConnected) {

            spo2SensorButton.innerHTML = '<i data-lucide="activity"></i>';
            spo2SensorButton.classList.remove("disconnected");
            spo2SensorButton.classList.add("connected");
            spo2SensorButton.title = "SpO₂-Sensor angeschlossen";
            spo2SensorButton.setAttribute("aria-label", spo2SensorButton.title);
            if (window.lucide) window.lucide.createIcons();
            setTranslatedAttribute(
                spo2SensorButton,
                "title",
                "instructor.content.spo2SensorConnected"
            );
            setTranslatedAttribute(
                spo2SensorButton,
                "aria-label",
                "instructor.content.spo2SensorConnected"
            );

            showToast("instructor.content.spo2SensorConnected");
            sendHardwareStateUpdate(
                "spo2SensorConnected",
                "instructor.content.spo2SensorConnected"
            );

        } else {

            spo2SensorButton.innerHTML = '<i data-lucide="activity"></i>';
            spo2SensorButton.classList.add("disconnected");
            spo2SensorButton.classList.remove("connected");
            spo2SensorButton.title = "SpO₂-Sensor nicht angeschlossen";
            spo2SensorButton.setAttribute("aria-label", spo2SensorButton.title);
            if (window.lucide) window.lucide.createIcons();
            setTranslatedAttribute(
                spo2SensorButton,
                "title",
                "instructor.content.spo2SensorDisconnected"
            );
            setTranslatedAttribute(
                spo2SensorButton,
                "aria-label",
                "instructor.content.spo2SensorDisconnected"
            );

            showToast("instructor.content.spo2SensorDisconnectedBySpo2Sensorgetrennt");
            sendHardwareStateUpdate(
                "spo2SensorConnected",
                "instructor.content.spo2SensorDisconnectedBySpo2Sensornichtangeschlossen"
            );
        }
    });
}


// =========================================
// REANIMATION – ZENTRALE STEUERUNG
// =========================================

const resusModal = document.getElementById("resusModal");


// =========================================
// REANIMATIONSSTATUS AKTUALISIEREN
// =========================================

function updateResuscitationUI() {

    if (resusButton) {

        resusButton.classList.toggle(
            "active",
            resuscitationActive
        );

        setTranslatedText(
            resusButton,
            resuscitationActive
                ? "instructor.content.resuscitationActive"
                : "instructor.content.startResuscitation"
        );

        // Wichtig:
        // Der Button bleibt auch bei aktiver Reanimation klickbar.
        resusButton.disabled = false;
    }

    if (resusStatus) {

        setTranslatedText(
            resusStatus,
            resuscitationActive
                ? "instructor.content.resuscitationActive"
                : "instructor.content.resuscitationInactive"
        );

        resusStatus.classList.toggle(
            "active",
            resuscitationActive
        );

        // Klickbarkeit auch optisch kenntlich machen
        resusStatus.style.cursor = resuscitationActive
            ? "pointer"
            : "default";
    }
}


// =========================================
// REANIMATIONSFENSTER ÖFFNEN
// =========================================

function openResusModal() {

    if (!resusModal) return;

    resusModal.classList.add("show");

    resusModal.setAttribute(
        "aria-hidden",
        "false"
    );
}


// =========================================
// REANIMATIONSFENSTER SCHLIESSEN
// =========================================

function closeResusModal() {

    if (!resusModal) return;

    resusModal.classList.remove("show");

    resusModal.setAttribute(
        "aria-hidden",
        "true"
    );
}


// =========================================
// REANIMATION STARTEN
// =========================================

function startResuscitation() {

    // Falls bereits aktiv:
    // Nur das Fenster erneut öffnen.
    // Der Status bleibt unverändert.

    if (resuscitationActive) {

        openResusModal();

        return;
    }

    resuscitationActive = true;

    updateResuscitationUI();

    openResusModal();

    sendSimulationData(
        "instructor.content.resuscitationStarted"
    );

    showToast("instructor.content.resuscitationStarted");
}


// =========================================
// REANIMATION BEENDEN
// =========================================

function endResuscitation() {
    ecgPathologyConfig.rhythm = null;
    const noRhythmOption = document.querySelector(
        'input[name="resusRhythm"][value="NONE"]'
    );
    if (noRhythmOption) noRhythmOption.checked = true;

    if (!resuscitationActive) {

        closeResusModal();

        sendSimulationData("instructor.content.resuscitationRhythmReset");

        showToast(
            "instructor.content.resuscitationHasAlreadyEnded"
        );

        return;
    }

    resuscitationActive = false;

    updateResuscitationUI();

    closeResusModal();

    sendSimulationData(
        "instructor.content.resuscitationEndedAndRhythmReset"
    );

    submitInstructorEvent(
        "Reanimation",
        "Reanimation beendet",
        "Reanimation durch Dozenten beendet"
    );

    showToast("instructor.content.resuscitationEnded");
}


// =========================================
// HAUPTBUTTON
// =========================================

if (resusButton) {

    resusButton.addEventListener("click", () => {

        if (resuscitationActive) {

            // Bei aktiver Reanimation Fenster erneut öffnen.
            openResusModal();

        } else {

            // Bei inaktiver Reanimation starten.
            startResuscitation();
        }
    });
}


// =========================================
// STATUS KLICKBAR MACHEN
// =========================================

if (resusStatus) {

    resusStatus.addEventListener("click", () => {

        if (resuscitationActive) {

            openResusModal();
        }
    });
}


// =========================================
// MODAL ÜBER X SCHLIESSEN
// =========================================

document.getElementById("resusModalClose")
    ?.addEventListener("click", () => {

        closeResusModal();
    });


// =========================================
// MODAL DURCH KLICK AUF HINTERGRUND SCHLIESSEN
// =========================================

resusModal?.addEventListener("click", event => {

    if (event.target === resusModal) {

        closeResusModal();
    }
});


// =========================================
// INITIALEN ZUSTAND SETZEN
// =========================================

updateResuscitationUI();


// =========================================
// ALARMIERUNGSMASKE
// =========================================

function openAlarmModal() {

    if (!alarmModal) return;

    alarmModal.classList.add("show");

    document.body.classList.add("modal-open");

    if (alarmKeyword) {
        setTimeout(() => alarmKeyword.focus(), 100);
    }
}


function closeAlarmModal() {

    if (!alarmModal) return;

    alarmModal.classList.remove("show");

    document.body.classList.remove("modal-open");
}


if (alarmOpenButton) {
    alarmOpenButton.addEventListener("click", openAlarmModal);
}

if (alarmCloseButton) {
    alarmCloseButton.addEventListener("click", closeAlarmModal);
}

if (alarmCancelButton) {
    alarmCancelButton.addEventListener("click", closeAlarmModal);
}


if (alarmModal) {

    alarmModal.addEventListener("click", event => {

        if (event.target === alarmModal) {
            closeAlarmModal();
        }
    });
}


document.addEventListener("keydown", event => {

    if (event.key === "Escape") {
        closeAlarmModal();
    }
});


// =========================================
// PAGER-ALARMIERUNG SENDEN
// =========================================

function sendPagerAlert(alarm) {

    if (!controlSocket || !controlSocket.connected) {

        console.error(
            "Pager-Alarmierung nicht möglich: Socket nicht verbunden."
        );

        showToast("instructor.content.noConnectionToTheParticipant");

        return;
    }

    const message = [
        alarm.keyword,
        alarm.info,
        alarm.address
    ].filter(Boolean).join("\n\n");

    console.log("Sende Pager-Alarmierung:", message);

    controlSocket.emit(
        "pager_alert",
        {
            message: message
        },
        response => {

            if (response && response.success) {

                showToast("instructor.content.pagerAlertSent");

            } else {

                console.error("Pager-Alarm fehlgeschlagen:", response);

                showToast("instructor.errors.alertFailed");
            }
        }
    );
}


// =========================================
// PAGER-PHASE ÜBERSPRINGEN
// =========================================

function skipPagerPhase() {

    if (!controlSocket || !controlSocket.connected) {

        showToast("instructor.content.noConnectionToTheParticipant");

        return;
    }

    if (currentPagerPhase !== "waiting" || pagerSkipPending) {

        showToast("instructor.content.thePagerPhaseHasAlreadyStarted");

        return;
    }

    pagerSkipPending = true;

    updatePagerSkipButton();

    controlSocket.emit(
        "pager_skip",
        {},
        response => {

            pagerSkipPending = false;

            if (response && response.success) {

                showToast("instructor.content.pagerPhaseSkipped");

            } else {

                updatePagerSkipButton();

                console.error(
                    "Pager konnte nicht übersprungen werden:",
                    response
                );

                showToast("instructor.errors.pagerSkipFailed");
            }
        }
    );
}


// =========================================
// ALARMIERUNG SENDEN
// =========================================

if (alarmForm) {

    alarmForm.addEventListener("submit", event => {

        event.preventDefault();

        const keyword = alarmKeyword.value.trim();
        const info = alarmInfo.value.trim();
        const address = alarmAddress.value.trim();

        if (!keyword || !address) {

            showToast("instructor.form.pleaseEnterAKeywordAndAddress");

            return;
        }

        if (currentPagerPhase !== "waiting") {

            showToast("instructor.content.thePagerPhaseHasAlreadyStarted");

            return;
        }

        lastAlarm = {
            timestamp: new Date().toISOString(),
            keyword: keyword,
            info: info,
            address: address
        };

        try {

            localStorage.setItem(
                "patientSimulationAlarm",
                JSON.stringify(lastAlarm)
            );

            window.dispatchEvent(
                new CustomEvent("patientSimulationAlarm", {
                    detail: lastAlarm
                })
            );

            console.log("Alarmierungsdaten:", lastAlarm);

            sendPagerAlert(lastAlarm);

            sendSimulationData("instructor.content.alertInformationSent");

            closeAlarmModal();

        } catch (error) {

            console.error("Fehler bei der Alarmierung:", error);

            showToast("instructor.errors.errorTransmittingAlert");
        }
    });
}


// =========================================
// SIMULATION SENDEN
// =========================================

if (sendButton) {

    sendButton.addEventListener("click", () => {
        toggleVitalTransition();
    });
}


// =========================================
// ZURÜCK-BUTTON
// =========================================

if (backButton) {

    backButton.addEventListener("click", async () => {
        backButton.disabled = true;

        try {
            if (typeof window.TaviqSession?.leave === "function") {
                await window.TaviqSession.leave({ release_monitor: true });
            }

            window.history.back();
        } catch (error) {
            console.error("Sitzung konnte beim Verlassen nicht freigegeben werden:", error);
            window.alert(i18n.t("monitor.errors.sessionLeaveFailed"));
            backButton.disabled = false;
        }
    });
}


// =========================================
// PAGER ÜBERSPRINGEN
// =========================================

if (pagerSkipButton) {

    pagerSkipButton.addEventListener("click", () => {
        skipPagerPhase();
    });
}


// =========================================
// EKG-PATHOLOGIEN: FENSTERSTEUERUNG
// =========================================

const ecgPathologyModal =
    document.getElementById("ecgPathologyModal");

const ecgPathologyOpenButton =
    document.getElementById("ecgPathologyOpenButton");

const ecgPathologyCloseButton =
    document.getElementById("ecgPathologyCloseButton");

const ecgPathologyApplyButton =
    document.getElementById("ecgPathologyApplyButton");

const ecgPathologyResetButton =
    document.getElementById("ecgPathologyResetButton");


if (ecgPathologyOpenButton) {

    ecgPathologyOpenButton.addEventListener("click", () => {

        loadECGPathologyForm();

        ecgPathologyModal.classList.add("show");
    });
}


function closeECGPathologyModal() {

    if (ecgPathologyModal) {
        ecgPathologyModal.classList.remove("show");
    }
}


if (ecgPathologyCloseButton) {
    ecgPathologyCloseButton.addEventListener(
        "click",
        closeECGPathologyModal
    );
}


if (ecgPathologyModal) {

    ecgPathologyModal.addEventListener("click", event => {

        if (event.target === ecgPathologyModal) {
            closeECGPathologyModal();
        }
    });
}


// =========================================
// TABS WECHSELN
// =========================================

document.querySelectorAll(".ecg-tab").forEach(button => {

    button.addEventListener("click", () => {

        const tab = button.dataset.tab;

        document.querySelectorAll(".ecg-tab")
            .forEach(item => item.classList.remove("active"));

        document.querySelectorAll(".ecg-tab-content")
            .forEach(item => item.classList.remove("active"));

        button.classList.add("active");

        const content = document.querySelector(
            `.ecg-tab-content[data-content="${tab}"]`
        );

        if (content) {
            content.classList.add("active");
        }
    });
});


// =========================================
// FORMULAR MIT AKTUELLER AUSWAHL FÜLLEN
// =========================================

function loadECGPathologyForm() {

    document.querySelectorAll("[data-pathology]")
        .forEach(input => {

            input.checked =
                ecgPathologyConfig.selected.includes(
                    input.dataset.pathology
                );
        });


    document.querySelectorAll(
        'input[name="avBlock"]'
    ).forEach(input => {

        input.checked =
            input.value === ecgPathologyConfig.avBlock;
    });


    document.querySelectorAll(
        'input[name="bundleBranchBlock"]'
    ).forEach(input => {

        input.checked =
            input.value === ecgPathologyConfig.bundleBranchBlock;
    });


    document.querySelectorAll(
        'input[name="ecgAxis"]'
    ).forEach(input => {

        input.checked =
            input.value === ecgPathologyConfig.axis;
    });


    document.querySelectorAll(
        'input[name="resusRhythm"]'
    ).forEach(input => {

        const expected =
            ecgPathologyConfig.rhythm || "NONE";

        input.checked = input.value === expected;
    });

    const thresholdSlider = document.getElementById("pacerThreshold");
    const thresholdValue = document.getElementById("pacerThresholdValue");
    if (thresholdSlider) thresholdSlider.value = Number(ecgPathologyConfig.pacerThreshold ?? 50);
    if (thresholdValue) thresholdValue.textContent = String(Number(ecgPathologyConfig.pacerThreshold ?? 50));

    const extras = ecgPathologyConfig.extrasystoles || {};
    const svesSlider = document.getElementById("svesIntensity");
    const vesSlider = document.getElementById("vesIntensity");

    if (svesSlider) {
        svesSlider.value = Number(extras.sves) || 0;
        updateExtrasystoleIntensityDisplay("sves");
    }

    if (vesSlider) {
        vesSlider.value = Number(extras.ves) || 0;
        updateExtrasystoleIntensityDisplay("ves");
    }
}


// =========================================
// AUSWAHL AUSLESEN
// =========================================

function readECGPathologyForm() {

    const selected = [];

    document.querySelectorAll("[data-pathology]:checked")
        .forEach(input => {
            selected.push(input.dataset.pathology);
        });

    const avBlock = document.querySelector(
        'input[name="avBlock"]:checked'
    )?.value || null;

    const bundleBranchBlock = document.querySelector(
        'input[name="bundleBranchBlock"]:checked'
    )?.value || null;

    const axis = document.querySelector(
        'input[name="ecgAxis"]:checked'
    )?.value || "normal";

    let rhythm = document.querySelector(
        'input[name="resusRhythm"]:checked'
    )?.value || "NONE";

    if (rhythm === "NONE") {
        rhythm = null;
    }

    const extrasystoles = {
        sves: Number(document.getElementById("svesIntensity")?.value || 0),
        ves: Number(document.getElementById("vesIntensity")?.value || 0)
    };
    const pacerThreshold = Number(document.getElementById("pacerThreshold")?.value || 50);

    return {
        selected,
        avBlock,
        bundleBranchBlock,
        axis,
        rhythm,
        extrasystoles,
        pacerThreshold
    };
}


// PACER-SCHWELLE: Anzeige während des Ziehens sofort aktualisieren.
const pacerThresholdInput = document.getElementById("pacerThreshold");
const pacerThresholdValue = document.getElementById("pacerThresholdValue");
if (pacerThresholdInput && pacerThresholdValue) {
    const updatePacerThresholdDisplay = () => {
        const value = Number(pacerThresholdInput.value);
        pacerThresholdValue.textContent = String(value);
        ecgPathologyConfig.pacerThreshold = value;
    };

    pacerThresholdInput.addEventListener("input", updatePacerThresholdDisplay);
    pacerThresholdInput.addEventListener("change", updatePacerThresholdDisplay);
    updatePacerThresholdDisplay();
}

// =========================================
// PATHOLOGIEN ÜBERNEHMEN
// =========================================

if (ecgPathologyApplyButton) {

    ecgPathologyApplyButton.addEventListener("click", () => {

        ecgPathologyConfig = readECGPathologyForm();

        sendSimulationData("instructor.content.ecgPathologiesSent");

        closeECGPathologyModal();

        console.log(
            "Ausgewählte EKG-Pathologien:",
            ecgPathologyConfig
        );
    });
}


// =========================================
// EKG-PATHOLOGIEN – AKTUELLE KATEGORIE ZURÜCKSETZEN
// =========================================

if (ecgPathologyResetButton) {

    ecgPathologyResetButton.addEventListener("click", () => {

        const activeCategory = document.querySelector(
            ".ecg-tab-content.active"
        );

        if (!activeCategory) return;

        const inputs = activeCategory.querySelectorAll(
            'input[type="checkbox"], input[type="radio"]'
        );

        inputs.forEach(input => {

            input.checked = false;

            input.dispatchEvent(
                new Event("change", { bubbles: true })
            );
        });

        if (activeCategory.dataset.content === "extrasystoles") {

            ["sves", "ves"].forEach(type => {

                const slider = document.getElementById(
                    type === "sves" ? "svesIntensity" : "vesIntensity"
                );

                if (slider) {
                    slider.value = 0;
                    updateExtrasystoleIntensityDisplay(type);
                }
            });
        }

        const noRhythm = activeCategory.querySelector(
            'input[name="resusRhythm"][value="NONE"]'
        );

        if (noRhythm) {

            noRhythm.checked = true;

            noRhythm.dispatchEvent(
                new Event("change", { bubbles: true })
            );
        }

        showToast("instructor.content.categoryReset");
    });
}


// =========================================
// EXTRASYSTOLEN – INTENSITÄTSANZEIGE
// =========================================

function updateExtrasystoleIntensityDisplay(type) {

    const slider = document.getElementById(
        type === "sves" ? "svesIntensity" : "vesIntensity"
    );

    const output = document.getElementById(
        type === "sves" ? "svesIntensityValue" : "vesIntensityValue"
    );

    if (slider && output) {
        output.textContent = slider.value;
    }
}


["sves", "ves"].forEach(type => {

    const slider = document.getElementById(
        type === "sves" ? "svesIntensity" : "vesIntensity"
    );

    if (slider) {

        slider.addEventListener("input", () => {
            updateExtrasystoleIntensityDisplay(type);
        });
    }
});


// Hypo- und Hyperkaliämie schließen sich gegenseitig aus.
const hypoKInput = document.querySelector('[data-pathology="hypokalemia"]');
const hyperKInput = document.querySelector('[data-pathology="hyperkalemia"]');

hypoKInput?.addEventListener("change", () => {
    if (hypoKInput.checked && hyperKInput) {
        hyperKInput.checked = false;
    }
});

hyperKInput?.addEventListener("change", () => {
    if (hyperKInput.checked && hypoKInput) {
        hypoKInput.checked = false;
    }
});


// =========================================
// INITIALISIERUNG
// =========================================

Object.keys(vitals).forEach(key => {
    updateVitalDisplay(key);
});

refreshIcons();

updateRuntime();

updatePagerSkipButton();
updatePauseButton();

initializeSocket();

console.log(
    "Patientensimulation: Steuerung erfolgreich initialisiert."
);


// =========================================
// SIMULATIONSABSCHLUSS UND DOZENTENPROTOKOLL
// =========================================

const endSimulationButton = document.getElementById("endSimulationButton");
const addEventButton = document.getElementById("addEventButton");
const eventCategory = document.getElementById("eventCategory");
const eventTitle = document.getElementById("eventTitle");
const eventNote = document.getElementById("eventNote");
const instructorEventList = document.getElementById("instructorEventList");

function resolveInstructorEventParams(params = {}) {
    return Object.fromEntries(
        Object.entries(params).map(([key, value]) => [
            key,
            typeof value === "string"
                && /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*){2}$/.test(value)
                ? i18n.t(value)
                : value
        ])
    );
}

function renderInstructorEvent(event) {

    if (!instructorEventList || !event) return;

    const item = document.createElement("div");
    item.className = "instructor-event-item";
    item.__instructorEvent = event;

    const time = document.createElement("time");
    time.textContent = event.runtime || "--:--";

    const category = document.createElement("strong");
    if (event.categoryKey) {
        setTranslatedText(category, event.categoryKey);
    } else {
        category.textContent = event.category || i18n.t("instructor.content.documentation");
        category.dataset.noTranslate = "true";
    }

    const title = document.createElement("span");
    title.className = "event-user-title";
    if (event.titleKey) {
        setTranslatedText(
            title,
            event.titleKey,
            resolveInstructorEventParams(event.titleParams)
        );
    } else {
        title.dataset.noTranslate = "true";
        title.textContent = event.title || "";
    }

    item.append(time, category, title);

    if (event.note) {

        const note = document.createElement("span");
        note.className = "event-user-note";
        note.dataset.noTranslate = "true";
        note.textContent = event.note;

        item.append(note);
    }

    instructorEventList.prepend(item);
}

window.addEventListener("taviq-language-change", () => {
    instructorEventList?.querySelectorAll(".instructor-event-item").forEach(item => {
        const event = item.__instructorEvent;
        if (!event) return;
        if (event.categoryKey) {
            setTranslatedText(item.querySelector("strong"), event.categoryKey);
        }
        if (event.titleKey) {
            setTranslatedText(
                item.querySelector(".event-user-title"),
                event.titleKey,
                resolveInstructorEventParams(event.titleParams)
            );
        }
    });
});


if (controlSocket) {
    controlSocket.on("instructor_event_added", renderInstructorEvent);
}


if (addEventButton) {

    addEventButton.addEventListener("click", () => {

        const title = eventTitle?.value.trim();

        if (!title) {

            showToast("instructor.form.enterEventTitle");

            eventTitle?.focus();

            return;
        }

        if (!controlSocket?.connected) {

            showToast("instructor.content.noConnectionToTheServer");

            return;
        }

        addEventButton.disabled = true;

        controlSocket.emit(
            "instructor_event",
            {
                category: eventCategory?.value || "Dokumentation",
                title,
                note: eventNote?.value.trim() || "",
                runtime: runtimeDisplay?.textContent || "--:--"
            },
            response => {

                addEventButton.disabled = false;

                if (!response?.success) {

                    console.error("Ereignis konnte nicht gespeichert werden:", response?.error);
                    showToast("instructor.errors.eventCouldNotBeSaved");

                    return;
                }

                eventTitle.value = "";

                if (eventNote) {
                    eventNote.value = "";
                }

                showToast("instructor.content.eventDocumented");
            }
        );
    });
}


if (endSimulationButton) {

    endSimulationButton.addEventListener("click", () => {

        if (!controlSocket?.connected) {

            showToast("instructor.content.noConnectionToTheMonitor");

            return;
        }

        if (!window.confirm(i18n.t(
            "instructor.messages.endTheSimulationForAllParticipantsTheParticipantWillThenReceiveTheReport"
        ))) {
            return;
        }

        endSimulationButton.disabled = true;

        setTranslatedText(
            endSimulationButton,
            "instructor.content.requestingTermination"
        );

        controlSocket.emit(
            "simulation_end",
            response => {

                if (!response?.success || !response.url) {

                    endSimulationButton.disabled = false;

                    setTranslatedText(
                        endSimulationButton,
                        "instructor.content.endSimulation"
                    );

                    console.error("Simulation konnte nicht beendet werden:", response.error);
                    showToast("instructor.errors.simulationCouldNotBeEnded");

                    return;
                }

                window.location.assign(response.url);
            }
        );
    });
}


// =========================================
// KOMPAKTE EREIGNISERFASSUNG
// =========================================

function submitInstructorEvent(
    category,
    title,
    note = "",
    { titleKey = null, titleParams = {}, categoryKey = null } = {}
) {

    if (!controlSocket?.connected) {

        showToast("instructor.content.noConnectionToTheServer");

        return;
    }

    controlSocket.emit(
        "instructor_event",
        {
            category: categoryKey ? i18n.t(categoryKey) : category,
            title: titleKey
                ? i18n.t(titleKey, resolveInstructorEventParams(titleParams))
                : title,
            titleKey,
            titleParams,
            categoryKey,
            note,
            runtime: runtimeDisplay?.textContent || "--:--"
        },
        response => {

            if (!response?.success) {

                console.error("Ereignis konnte nicht gespeichert werden:", response?.error);
                showToast("instructor.errors.eventCouldNotBeSaved");

                return;
            }

            showToast("instructor.messages.eventDocumented", {
                title: titleKey
                    ? i18n.t(titleKey, resolveInstructorEventParams(titleParams))
                    : title
            });
        }
    );
}


// =========================================
// REANIMATIONSEREIGNISSE
// =========================================

document.querySelectorAll("[data-resus-event]").forEach(button => {

    button.addEventListener("click", () => {

        const detail =
            document.getElementById("resusEventNote")?.value.trim() || "";

        submitInstructorEvent(
            button.dataset.resusEvent,
            button.dataset.eventTitle,
            detail,
            {
                titleKey: button.dataset.eventTitleKey,
                categoryKey: button.dataset.eventCategoryKey
            }
        );

        const log = document.getElementById("resusLiveLog");

        if (log) {

            const line = document.createElement("div");
            const title = document.createElement("span");
            if (button.dataset.eventTitleKey) {
                setTranslatedText(title, button.dataset.eventTitleKey);
            } else {
                title.dataset.noTranslate = "true";
                title.textContent = button.dataset.eventTitle;
            }
            line.append(
                document.createTextNode(`${runtimeDisplay?.textContent || "--:--"} · `),
                title
            );
            if (detail) {
                line.append(document.createTextNode(` – ${detail}`));
            }

            log.prepend(line);
        }

        const note = document.getElementById("resusEventNote");

        if (note) {
            note.value = "";
        }
    });
});


document.getElementById("resusCustomEventButton")
    ?.addEventListener("click", () => {

        const note = document.getElementById("resusEventNote");
        const value = note?.value.trim();

        if (!value) {

            showToast("instructor.form.pleaseEnterAnInterventionOrObservationFirst");

            return;
        }

        submitInstructorEvent(
            "Reanimation",
            "Freie Reanimationsnotiz",
            value
        );

        note.value = "";
    });


// Modulare Schnelldokumentation im Dokumentations-Popup.
const QUICK_DOCUMENTATION_FIELDS = {
    gcs: { labelKey: "instructor.content.gcs" },
    glucose: { labelKey: "instructor.content.bloodGlucose" },
    temperature: { labelKey: "instructor.content.temperature" }
};

const quickDocumentationModal = document.getElementById("quickDocumentationModal");
const openQuickDocumentation = document.getElementById("openQuickDocumentation");
const closeQuickDocumentation = document.getElementById("closeQuickDocumentation");

function setQuickDocumentationOpen(open) {
    if (!quickDocumentationModal) return;
    quickDocumentationModal.classList.toggle("open", open);
    quickDocumentationModal.setAttribute("aria-hidden", String(!open));
    if (open) {
        const firstInput = quickDocumentationModal.querySelector("input");
        firstInput?.focus();
    } else {
        openQuickDocumentation?.focus();
    }
}

openQuickDocumentation?.addEventListener("click", () => setQuickDocumentationOpen(true));
closeQuickDocumentation?.addEventListener("click", () => setQuickDocumentationOpen(false));
quickDocumentationModal?.addEventListener("click", event => {
    if (event.target === quickDocumentationModal) setQuickDocumentationOpen(false);
});
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && quickDocumentationModal?.classList.contains("open")) {
        setQuickDocumentationOpen(false);
    }
});

document.querySelectorAll("#quickDocumentationOptions .quick-documentation-item").forEach(item => {
    const key = item.dataset.docKey;
    const field = QUICK_DOCUMENTATION_FIELDS[key];
    const input = item.querySelector("input");
    const submit = item.querySelector(".quick-doc-submit");
    if (!field || !input || !submit) return;

    submit.addEventListener("click", () => {
        const value = input.value.trim();
        if (!value) {
            showToast("instructor.messages.enterValueForField", {
                field: i18n.t(field.labelKey)
            });
            input.focus();
            return;
        }
        submitInstructorEvent(
            i18n.t(field.labelKey),
            `${i18n.t(field.labelKey)}: ${value}`,
            "Schnelldokumentation",
            {
                titleKey: "instructor.messages.quickDocumentationValue",
                titleParams: { field: field.labelKey, value },
                categoryKey: field.labelKey
            }
        );
        input.value = "";
        input.focus();
    });
});

const etco2PathologyLabels = {
    normal: "common.content.normal",
    obstruction: "instructor.content.obstruction",
    cuff_leak: "instructor.content.cuffLeak",
    patient_effort: "instructor.content.patientEffort"
};
const etco2PathologyButton = document.getElementById("etco2PathologyButton");
const etco2PathologyMenu = document.getElementById("etco2PathologyMenu");
let selectedEtco2Pathology = "normal";
function updateEtco2PathologyLabel() {
    setTranslatedText(etco2PathologyButton, "instructor.messages.waveformDescription", {
        waveform: i18n.t(etco2PathologyLabels[selectedEtco2Pathology])
    });
}
etco2PathologyButton?.addEventListener("click", () => {
    etco2PathologyMenu.hidden = !etco2PathologyMenu.hidden;
});
window.addEventListener("taviq-language-change", updateEtco2PathologyLabel);
updateEtco2PathologyLabel();
etco2PathologyMenu?.querySelectorAll("[data-etco2-pathology]").forEach(button => {
    button.addEventListener("click", () => {
        const pathology = button.dataset.etco2Pathology;
        if (!controlSocket?.connected) {
            showToast("instructor.errors.monitorConnectionUnavailable");
            return;
        }
        selectedEtco2Pathology = pathology;
        controlSocket.emit("etco2_pathology_update", { pathology });
        updateEtco2PathologyLabel();
        etco2PathologyMenu.hidden = true;
    });
});

if (controlSocket) {
    controlSocket.on("resus_analysis_countdown", data => {
        const panel = document.getElementById("resusAnalysisCountdown");
        const value = document.getElementById("resusAnalysisCountdownValue");
        if (!panel || !value) return;
        if (!data || data.active !== true || !Number.isFinite(Number(data.remaining))) {
            panel.hidden = true;
            return;
        }
        const seconds = Math.max(0, Math.ceil(Number(data.remaining)));
        value.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
        panel.hidden = false;
    });
}

document.getElementById("quickEventButton")
    ?.addEventListener("click", () => {

        const input = document.getElementById("quickEventText");
        const value = input?.value.trim();

        if (!value) {

            showToast("instructor.form.pleaseEnterAShortNote");

            return;
        }

        submitInstructorEvent(
            "Sonstiges",
            value,
            "Allgemeine Dokumentation"
        );

        if (input) {
            input.value = "";
        }
    });


// =========================================
// REANIMATION BEENDEN
// =========================================

document.getElementById("resusEndButton")
    ?.addEventListener("click", () => {

        endResuscitation();

    });


// =========================================
// SITZUNG SCHLIESSEN
// =========================================

if (controlSocket) {

    controlSocket.on("session_closed", () => {
        window.location.assign("/");
    });

    controlSocket.on("simulation_report_ready", data => {

        if (data?.url) {
            window.location.assign(data.url);
        }
    });
}


// =========================================
// REANIMATIONSRHYTHMUS ÜBERNEHMEN
// =========================================

document.getElementById("resusApplyButton")
    ?.addEventListener("click", () => {

        const selected = document.querySelector(
            'input[name="resusRhythm"]:checked'
        );

        if (!selected) {

            showToast("instructor.form.pleaseSelectAResuscitationRhythm");

            return;
        }

        ecgPathologyConfig.rhythm =
            selected.value === "NONE"
                ? null
                : selected.value;

        sendSimulationData(
            "instructor.content.resuscitationRhythmSentToTheMonitor"
        );

        const label =
            selected.closest("label")?.innerText?.trim() ||
            selected.value;

        submitInstructorEvent(
            "Reanimationsrhythmus",
            "Rhythmus eingestellt",
            label
        );

        const log = document.getElementById("resusLiveLog");

        if (log) {

            const line = document.createElement("div");

            line.textContent = `${runtimeDisplay?.textContent || "--:--"} · `;
            const rhythmMessage = document.createElement("span");
            setTranslatedText(rhythmMessage, "instructor.messages.rhythmSet", {
                rhythm: label
            });
            line.append(rhythmMessage);

            log.prepend(line);
        }

        console.log(
            "Reanimationsrhythmus übertragen:",
            ecgPathologyConfig.rhythm
        );

        showToast("instructor.content.resuscitationRhythmSentByReanimationsrhythmusubertragen");
    

});

// =========================================
// MONITOR-STATUS UND SICHERE ROLLENFREIGABE
// Der Status selbst wird bei Verbindungsverlust zum Freigabeknopf.
(function initializeMonitorReservationStatus() {
    const config = window.SIMULATION_SESSION;
    setTranslatedText(
        document.querySelector(".runtime-clock-metric .panel-label"),
        "instructor.content.localTime"
    );
    const panel = document.getElementById("monitorConnectionPanel");
    if (!panel || !config?.id || config.role !== "instructor") return;
    setTranslatedAttribute(
        panel,
        "aria-label",
        "instructor.content.monitorConnectionStatus"
    );

    const stateButton = document.getElementById("releaseMonitorButton");
    const stateLabel = document.getElementById("monitorConnectionState");
    const detail = document.getElementById("monitorConnectionDetail");
    if (!stateButton || !stateLabel || !detail) {
        console.error("Monitorstatus kann nicht angezeigt werden: erforderliche Elemente fehlen.");
        return;
    }

    setTranslatedText(panel.querySelector("strong"), "instructor.content.monitor");
    setTranslatedText(stateLabel, "instructor.content.monitorConnectionLoading");

    const token = sessionStorage.getItem(`simulation:${config.id}:token`);
    if (!token) {
        stateLabel.textContent = "Dozentenverbindung nicht verfügbar";
        detail.textContent = "Bitte Sitzung neu laden.";
        detail.hidden = false;
        stateButton.disabled = true;
        setTranslatedText(stateLabel, "instructor.errors.instructorConnectionUnavailable");
        setTranslatedText(detail, "instructor.content.pleaseReloadSession");
        return;
    }

    const statusUrl = `/api/sessions/${encodeURIComponent(config.id)}/monitor-status`;
    const releaseUrl = `/api/sessions/${encodeURIComponent(config.id)}/release-monitor`;
    let monitorDisconnected = false;
    let releaseInProgress = false;

    async function refreshStatus() {
        try {
            const response = await fetch(statusUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Status nicht verfügbar");

            monitorDisconnected = !!data.reserved && !data.connected;
            panel.classList.toggle("is-disconnected", monitorDisconnected);
            panel.classList.toggle("is-reserved", !data.reserved);

            if (!data.reserved) {
                stateLabel.textContent = "Kein Monitor angemeldet";
                detail.hidden = true;
                stateButton.disabled = true;
                stateButton.setAttribute("aria-label", "Kein Monitor angemeldet");
                setTranslatedText(stateLabel, "instructor.content.noMonitorConnected");
                setTranslatedAttribute(
                    stateButton,
                    "aria-label",
                    "instructor.content.noMonitorConnected"
                );
            } else if (data.connected) {
                stateLabel.textContent = "Verbunden";
                detail.hidden = true;
                stateButton.disabled = true;
                stateButton.setAttribute("aria-label", "Monitor verbunden");
                setTranslatedText(stateLabel, "common.content.connected");
                setTranslatedAttribute(
                    stateButton,
                    "aria-label",
                    "instructor.content.monitorConnectedByMonitorverbunden"
                );
            } else {
                stateLabel.textContent = "Getrennt · freigeben";
                detail.textContent = `Letzter Kontakt vor ${data.age} Sekunden. Tippen, um die reservierte Monitorrolle freizugeben.`;
                detail.hidden = false;
                stateButton.disabled = releaseInProgress;
                stateButton.setAttribute("aria-label", "Monitorrolle freigeben");
                setTranslatedText(
                    stateLabel,
                    "instructor.content.connectionInterruptedReleaseRole"
                );
                const age = Math.max(0, Math.round(Number(data.age) || 0));
                setTranslatedText(
                    detail,
                    age === 1
                        ? "instructor.messages.monitorLastSeenReleaseRoleOneSecond"
                        : "instructor.messages.monitorLastSeenReleaseRole",
                    { seconds: age }
                );
                setTranslatedAttribute(
                    stateButton,
                    "aria-label",
                    "instructor.actions.releaseMonitorRole"
                );
            }
        } catch (error) {
            stateLabel.textContent = "Status nicht verfügbar";
            detail.textContent = error.message;
            detail.hidden = false;
            stateButton.disabled = true;
            console.error("Monitorstatus konnte nicht geladen werden:", error);
            setTranslatedText(stateLabel, "instructor.errors.statusUnavailable");
            setTranslatedText(detail, "instructor.errors.statusUnavailable");
        }
    }

    stateButton.addEventListener("click", async () => {
        if (!monitorDisconnected || releaseInProgress) return;
        if (!window.confirm(i18n.t("instructor.messages.confirmReleaseMonitorRole"))) return;
        releaseInProgress = true;
        stateButton.disabled = true;
        try {
            const response = await fetch(releaseUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token })
            });
            const data = await response.json();
            if (!response.ok) {
                const errorKey = {
                    session_not_found: "session.content.sessionNotFound",
                    instructor_connection_invalid: "session.errors.instructorConnectionIsInvalid",
                    monitor_still_connected:
                        "session.messages.theMonitorIsStillConnectedItCanOnlyBeReleasedAfterTheConnectionIsLost"
                }[data.error_code] || "instructor.errors.releaseFailed";
                window.alert(i18n.t(errorKey));
                return;
            }
            if (typeof showToast === "function") {
                showToast("instructor.content.monitorRoleReleased");
            }
        } catch (_) {
            window.alert(i18n.t("instructor.errors.releaseFailed"));
        } finally {
            releaseInProgress = false;
            await refreshStatus();
        }
    });

    refreshStatus();
    window.setInterval(refreshStatus, 4000);
})();;
