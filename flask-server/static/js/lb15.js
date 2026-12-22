function initializeLB15() {
    const t = (key, params = {}) => window.TaviqI18n.t(key, params);

    /* =====================================
       HTML-ELEMENTE
    ===================================== */

    const display = document.getElementById("lb15-display");
    const displayMessage = document.getElementById("display-message");
    const simulationPauseOverlay = document.getElementById("simulation-pause-overlay");
    const powerButton = document.getElementById("power-button");
    const dial = document.getElementById("dial-button");

    const overlay = document.getElementById("monitor-overlay");
    const overlayTitle = document.getElementById("overlay-title");
    const overlayMode = document.getElementById("overlay-mode");
    const overlayList = document.getElementById("overlay-list");
    const overlayHint = document.getElementById("overlay-hint");

    const alarmBanner = document.getElementById("monitor-alarm-banner");
    const alarmMessage = document.getElementById("alarm-message");
    let lb15Spo2SensorConnected = false;

    const functionOverlay = document.getElementById("function-overlay");

    const cprScreen = document.getElementById("cpr-screen");
    const nibpFunctionScreen = document.getElementById("nibp-screen");

    // AED / Defibrillationselektroden
    const cprElectrodeIcon = document.getElementById("cpr-electrode-icon");
    const cprElectrodeState = document.getElementById("cpr-electrode-state");
    const cprElectrodeInstruction = document.getElementById("cpr-electrode-instruction");
    let defibPadsConnected = false;

    const energyScreen = document.getElementById("energy-screen");
    const chargingScreen = document.getElementById("charging-screen");
    const shockScreen = document.getElementById("shock-screen");

    const energyValue = document.getElementById("energy-value");
    const chargingEnergyValue = document.getElementById("charging-energy-value");
    const chargingBar = document.getElementById("charging-bar");
    const chargingStatus = document.getElementById("charging-status");

    const shockInstruction = document.getElementById("shock-instruction");
    const shockHint = document.getElementById("shock-hint");

    const vitalBoxes = [...document.querySelectorAll(".vital-box")];
    const waveforms = [...document.querySelectorAll(".waveform-row")];

    const sideButtons = document.querySelectorAll(".side-button");

    const shockButton = document.querySelector(
        '.lb15-button[data-action="Schock"]'
    );

    const analyzeButton = document.querySelector(
        '.lb15-button[data-action="Analyse"]'
    );

    const pacerButton = document.getElementById("pacer-button");


    /* =====================================
       PAGER-ELEMENTE
    ===================================== */

    const pagerScreen = document.getElementById("pager-screen");
    const pagerStatus = document.getElementById("pager-status");

    // Alte Meldungsanzeige als Rückfalloption
    const pagerMessageText = document.getElementById("pager-message-text");

    // Neue getrennte Informationsfelder
    const pagerKeyword = document.getElementById("pager-keyword");
    const pagerInfo = document.getElementById("pager-info");
    const pagerAddress = document.getElementById("pager-address");

    const pagerTimer = document.getElementById("pager-timer");
    const pagerSignal = document.getElementById("pager-signal");

    const pagerAcknowledgeButton = document.getElementById(
        "pager-acknowledge-button"
    );

    const pagerOkButton = document.getElementById(
        "pager-ok-button"
    );

    const lb15Device = display
        ? display.closest(".lb15-device")
        : null;

    const curveNames = [
        "monitor.content.ecgWaveformName",
        "monitor.content.spo2WaveformName",
        "monitor.content.co2WaveformName",
        "monitor.content.respiratoryWaveformName",
        "monitor.content.arterialBloodPressureWaveformName"
    ];


    /* =====================================
       NIBP-MANSCHETTENDRUCK-ANZEIGE
    ===================================== */

    const bpBox = document.querySelector(
        '.vital-box[data-vital="NIBP"]'
    );

    const bpCuffPressure = document.createElement("small");

    bpCuffPressure.id = "bp-cuff-pressure";
    bpCuffPressure.textContent = "";
    bpCuffPressure.style.display = "none";
    bpCuffPressure.style.fontSize = "11px";
    bpCuffPressure.style.color = "#b7c4ce";
    bpCuffPressure.style.marginTop = "2px";

    if (bpBox) {
        const mapElement = bpBox.querySelector("#map-value");

        if (mapElement) {
            bpBox.insertBefore(bpCuffPressure, mapElement);
        } else {
            bpBox.appendChild(bpCuffPressure);
        }
    }


    /* =====================================
       SIMULATIONSWERTE
    ===================================== */

    const vitalValues = {
    HR: 73,
    SpO2: 98,
    CO2: 37,
    AF: 16,
    NIBP: { systolic: 120, diastolic: 80 }
};

let measuredECGHeartRate = null;

// =========================================
// REANIMATIONSRHYTHMUS
// =========================================

const RESUSCITATION_RHYTHMS = [
    "VF_LOW",
    "VF",
    "PVT",
    "TORSADES",
    "P_ASYSTOLE",
    "ASYSTOLE"
];

let resuscitationRhythmActive = false;

// =========================================
// REANIMATIONSRHYTHMUS ERKENNEN
// =========================================

function updateResuscitationRhythm(pathologies) {

    const rhythm = pathologies?.rhythm;

    const active =
        typeof rhythm === "string" &&
        RESUSCITATION_RHYTHMS.includes(rhythm);

    // Nur bei tatsächlicher Zustandsänderung aktualisieren
    if (resuscitationRhythmActive === active) {
        return;
    }

    resuscitationRhythmActive = active;

    console.log(
        "Reanimationsrhythmus:",
        resuscitationRhythmActive ? rhythm : "beendet"
    );

    updateVitalDisplay();
    updateNIBDDisplay();

    if (typeof evaluateLimitAlarms === "function") {
        evaluateLimitAlarms();
    }
}

    /* =====================================
       MONITOR-EINSTELLUNGEN
    ===================================== */
    /* =====================================
    EKG-AUFZEICHNUNGSMODUS
    ===================================== */

    // Standardmäßig 6-Kanal, bis die Dozentensteuerung
    // einen anderen Modus übermittelt.
    let currentECGMode = 6;

    const settings = {
        HR: {
            qrsVolume: 5,
            upper: 120,
            lower: 50
        },

        SpO2: {
            upper: 100,
            lower: 90
        },

        CO2: {
            upper: 50,
            lower: 20
        },

        AF: {
            upper: 30,
            lower: 8
        },

        NIBP: {
            interval: 5,
            initialPressure: 200,
            upper: 180,
            lower: 80
        },

        ECG: {
            lead: "Alle EKG-Ableitungen"
        }
    };


    /* =====================================
       QRS-LAUTSTÄRKE ÜBERGEBEN
    ===================================== */

    function updateQRSVolume() {

        if (!window.LB15Audio) return;

        window.LB15Audio.setQRSVolume(
            settings.HR.qrsVolume
        );
    }


    /* =====================================
       VITALWERTE-KONFIGURATION
    ===================================== */

    const vitalConfig = {
        HR: {
            labelKey: "monitor.content.heartRate",
            min: 20,
            max: 250
        },

        SpO2: {
            labelKey: "monitor.content.oxygenSaturation",
            min: 0,
            max: 100
        },

        CO2: {
            labelKey: "monitor.content.etco2",
            min: 0,
            max: 100
        },

        AF: {
            labelKey: "monitor.content.respiratoryRate",
            min: 1,
            max: 60
        },

        NIBP: {
            labelKey: "monitor.content.bloodPressure",
            min: 1,
            max: 250
        }
    };


    /* =====================================
       ALLGEMEINE ZUSTÄNDE
    ===================================== */

    let monitorIsOn = true;

    // =====================================
    // SIMULATION PAUSIEREN: ZEIT UND TIMER
    // =====================================

    let simulationPaused = false;
    let simulationPauseStartedAt = null;
    let simulationPausedTotalMs = 0;
    let simulationRuntimeSynced = false;

    const nativeSetTimeout = window.setTimeout.bind(window);
    const nativeClearTimeout = window.clearTimeout.bind(window);
    const pauseAwareTimers = new Map();
    let nextPauseAwareTimerId = 1;

    function getSimulationNow() {
        const wallClockNow = Date.now();
        const effectiveNow = simulationPaused && Number.isFinite(simulationPauseStartedAt)
            ? simulationPauseStartedAt
            : wallClockNow;
        return effectiveNow - simulationPausedTotalMs;
    }

    function schedulePauseAwareTimer(timer, delay) {
        if (!timer.active || simulationPaused) return;

        timer.remaining = Math.max(0, Number(delay) || 0);
        timer.dueAt = getSimulationNow() + timer.remaining;
        timer.nativeId = nativeSetTimeout(() => {
            timer.nativeId = null;
            if (!timer.active) return;

            if (simulationPaused) {
                timer.remaining = Math.max(0, timer.dueAt - getSimulationNow());
                return;
            }

            if (timer.type === "timeout") {
                timer.active = false;
                pauseAwareTimers.delete(timer.id);
                timer.callback(...timer.args);
                return;
            }

            try {
                timer.callback(...timer.args);
            } finally {
                if (timer.active && !simulationPaused) {
                    schedulePauseAwareTimer(timer, timer.interval);
                }
            }
        }, timer.remaining);
    }

    function createPauseAwareTimer(type, callback, delay, args) {
        if (typeof callback !== "function") {
            throw new TypeError("Timer callback must be a function.");
        }

        const id = nextPauseAwareTimerId++;
        const normalizedDelay = Math.max(0, Number(delay) || 0);
        const timer = {
            id,
            type,
            callback,
            args,
            interval: normalizedDelay,
            remaining: normalizedDelay,
            dueAt: null,
            nativeId: null,
            active: true
        };

        pauseAwareTimers.set(id, timer);
        if (!simulationPaused) schedulePauseAwareTimer(timer, normalizedDelay);
        return id;
    }

    function setTimeout(callback, delay = 0, ...args) {
        return createPauseAwareTimer("timeout", callback, delay, args);
    }

    function setInterval(callback, delay = 0, ...args) {
        return createPauseAwareTimer("interval", callback, delay, args);
    }

    function clearPauseAwareTimer(id) {
        if (id === null || id === undefined) return;
        const timer = pauseAwareTimers.get(id);
        if (!timer) {
            nativeClearTimeout(id);
            return;
        }

        timer.active = false;
        if (timer.nativeId !== null) nativeClearTimeout(timer.nativeId);
        timer.nativeId = null;
        pauseAwareTimers.delete(id);
    }

    function clearTimeout(id) {
        clearPauseAwareTimer(id);
    }

    function clearInterval(id) {
        clearPauseAwareTimer(id);
    }

    function pauseSimulationTimers() {
        const frozenTime = getSimulationNow();
        pauseAwareTimers.forEach(timer => {
            if (timer.nativeId !== null) {
                nativeClearTimeout(timer.nativeId);
                timer.nativeId = null;
            }
            timer.remaining = Math.max(0, timer.dueAt - frozenTime);
        });
    }

    function resumeSimulationTimers() {
        pauseAwareTimers.forEach(timer => {
            if (timer.active) schedulePauseAwareTimer(timer, timer.remaining);
        });
    }

    let overlayOpen = false;
    let overlayItems = [];
    let overlayIndex = 0;
    let overlayEditing = false;
    let overlayContext = null;

    let selectedIndex = 0;
    let confirmedCurve = null;
    let selectedVital = null;

    // Socket wird später initialisiert
    let monitorSocket = null;
    let ecgStartPending = false;
    let pendingECGSavePayload = null;


    /* =====================================
       PAGER-ZUSTAND
    ===================================== */

    let pagerPhase = "waiting";
    let simulationStartedAt = null;
    let monitorTimelineInterval = null;
    let endConfirmationOverlay = null;
    let pagerCountdownInterval = null;
    let pagerCountdownEnd = null;

    let currentPagerDetails = {
        keyword: "",
        info: "",
        address: ""
    };


    /* =====================================
       PAGER: EINSATZINFORMATIONEN AUFBEREITEN
    ===================================== */

    function updatePagerDetails(data) {

        if (!data) return;

        let keyword = data.keyword ?? "";
        let info = data.info ?? "";
        let address = data.address ?? "";

        // Alternative: Daten innerhalb eines alarm-Objekts
        if (data.alarm && typeof data.alarm === "object") {

            keyword = keyword || data.alarm.keyword || "";
            info = info || data.alarm.info || "";
            address = address || data.alarm.address || "";
        }

        // Rückfalloption für einen gemeinsamen Nachrichtentext
        if (
            !keyword &&
            !info &&
            !address &&
            typeof data.message === "string"
        ) {

            const parts = data.message
                .split(/\n\s*\n/)
                .map(part => part.trim())
                .filter(Boolean);

            if (parts.length >= 3) {

                keyword = parts[0];
                info = parts[1];
                address = parts.slice(2).join("\n");

            } else if (parts.length === 2) {

                keyword = parts[0];
                info = parts[1];

            } else if (parts.length === 1) {

                info = parts[0];
            }
        }

        // Nur tatsächlich übermittelte Werte übernehmen
        if (keyword) {
            currentPagerDetails.keyword = keyword;
        }

        if (info) {
            currentPagerDetails.info = info;
        }

        if (address) {
            currentPagerDetails.address = address;
        }

        renderPagerDetails();
    }


    /* =====================================
       PAGER: EINSATZINFORMATIONEN DARSTELLEN
    ===================================== */

    function renderPagerDetails() {

        const keyword = currentPagerDetails.keyword || "--";
        const info = currentPagerDetails.info || "--";
        const address = currentPagerDetails.address || "--";

        if (pagerKeyword) {
            pagerKeyword.textContent = keyword;
        }

        if (pagerInfo) {
            pagerInfo.textContent = info;
        }

        if (pagerAddress) {
            pagerAddress.textContent = address;
        }

        // Rückfalloption für ältere HTML-Versionen
        if (
            pagerMessageText &&
            !pagerKeyword &&
            !pagerInfo &&
            !pagerAddress
        ) {

            pagerMessageText.textContent = [
                `${t("monitor.status.keyword")}: ${keyword}`,
                `${t("monitor.status.info")}: ${info}`,
                `${t("monitor.status.incidentAddress")}: ${address}`
            ].join("\n\n");
        }
    }


    /* =====================================
       PAGER: INFORMATIONEN ZURÜCKSETZEN
    ===================================== */

    function resetPagerDetails() {

        currentPagerDetails = {
            keyword: "",
            info: "",
            address: ""
        };

        renderPagerDetails();
    }


    /* =====================================
       PAGER: COUNTDOWN BEENDEN
    ===================================== */

    function stopPagerCountdown() {

        if (pagerCountdownInterval !== null) {

            clearInterval(pagerCountdownInterval);
            pagerCountdownInterval = null;
        }

        pagerCountdownEnd = null;
    }


    /* =====================================
       PAGER: COUNTDOWN STARTEN
    ===================================== */

    function startPagerCountdown(duration) {

        stopPagerCountdown();

        const seconds = Math.max(
            0,
            Number(duration) || 30
        );

        pagerCountdownEnd = getSimulationNow() + seconds * 1000;

        function updatePagerCountdown() {

            if (!pagerCountdownEnd) return;

            const remaining = Math.max(
                0,
                Math.ceil((pagerCountdownEnd - getSimulationNow()) / 1000)
            );

            if (pagerTimer) {
                pagerTimer.textContent = remaining + " s";
            }

            if (remaining <= 0) {

                stopPagerCountdown();

                if (pagerTimer) {
                    pagerTimer.textContent = t("monitor.status.exit");
                }
            }
        }

        updatePagerCountdown();

        pagerCountdownInterval = setInterval(
            updatePagerCountdown,
            250
        );
    }


    /* =====================================
       PAGER: AUDIO STOPPEN
    ===================================== */

    function stopPagerAudio() {

        if (
            window.LB15Audio &&
            typeof window.LB15Audio.stopPagerAlarm === "function"
        ) {

            window.LB15Audio.stopPagerAlarm();
        }
    }


    /* =====================================
       PAGER: AUDIO STARTEN
    ===================================== */

    function startPagerAudio() {

        if (
            window.LB15Audio &&
            typeof window.LB15Audio.startPagerAlarm === "function"
        ) {

            window.LB15Audio.startPagerAlarm();
        }
    }


    /* =====================================
       PAGER: STATUS ÜBERNEHMEN
    ===================================== */

    /* =====================================
   PAGER: STATUS ÜBERNEHMEN
===================================== */

function setPagerPhase(data) {

    if (window.LB15Audio) {
        window.LB15Audio.setMonitorAudioEnabled(
            data.phase === "monitor" && !simulationPaused && monitorIsOn
        );
    }

    if (!data || !data.phase) return;

    pagerPhase = data.phase;

    if (data.timer_started_at && !simulationPaused && !simulationRuntimeSynced) {
        simulationStartedAt = Number(data.timer_started_at) * 1000;
        simulationRuntimeSynced = true;
    }

    stopPagerCountdown();

    if (!pagerScreen || !lb15Device) return;

    // =====================================
    // PHASE 1: BEREITSCHAFT
    // =====================================

    if (pagerPhase === "waiting") {

        if (pagerStatus) {
            pagerStatus.textContent = t("monitor.status.standby");
            pagerStatus.classList.remove("alarm-active");
        }

        resetPagerDetails();

        if (pagerTimer) {
            pagerTimer.textContent = "--";
        }

        if (pagerSignal) {
            pagerSignal.innerHTML = `<span></span> ${t("monitor.status.readyToReceive")}`;
        }

        pagerScreen.style.display = "flex";
        lb15Device.style.display = "none";

        pagerScreen.classList.remove("pager-alerting");

        if (pagerAcknowledgeButton) {
            pagerAcknowledgeButton.disabled = true;
        }

        if (pagerOkButton) {
            pagerOkButton.disabled = true;
        }

        stopPagerAudio();

        return;
    }

    // =====================================
    // PHASE 2: ALARMIERUNG
    // =====================================

    if (pagerPhase === "alerting") {

        if (pagerStatus) {
            pagerStatus.textContent = t("monitor.status.alarm");
            pagerStatus.classList.add("alarm-active");
        }

        updatePagerDetails(data);

        if (pagerSignal) {
            pagerSignal.innerHTML = `<span></span> ${t("monitor.status.pagerAlerting")}`;
        }

        pagerScreen.style.display = "flex";
        lb15Device.style.display = "none";

        pagerScreen.classList.add("pager-alerting");

        if (pagerAcknowledgeButton) {
            pagerAcknowledgeButton.disabled = false;
        }

        if (pagerOkButton) {
            pagerOkButton.disabled = true;
        }

        startPagerAudio();

        startPagerCountdown(data.duration || 30);

        return;
    }

    // =====================================
    // PHASE 3: ALARMIERUNG BEENDET
    // =====================================

    if (pagerPhase === "message") {

        if (pagerStatus) {
            pagerStatus.textContent = t("monitor.status.standby");
            pagerStatus.classList.remove("alarm-active");
        }

        updatePagerDetails(data);

        if (pagerSignal) {
            pagerSignal.innerHTML = `<span></span> ${t("monitor.status.alertEnded")}`;
        }

        if (pagerTimer) {
            pagerTimer.textContent = t("monitor.status.exit");
        }

        pagerScreen.style.display = "flex";
        lb15Device.style.display = "none";

        pagerScreen.classList.remove("pager-alerting");

        if (pagerAcknowledgeButton) {
            pagerAcknowledgeButton.disabled = true;
        }

        if (pagerOkButton) {
            pagerOkButton.disabled = false;
        }

        stopPagerAudio();

        return;
    }

    // =====================================
    // PHASE 4: LB15 FREIGEGEBEN
    // =====================================

    if (pagerPhase === "monitor") {

        const pagerExitArea = document.getElementById("pager-exit-area");

        if (pagerExitArea) {
            pagerExitArea.style.display = "none";
        }

        if (pagerStatus) {
            pagerStatus.classList.remove("alarm-active");
        }

        pagerScreen.style.display = "none";
        lb15Device.style.display = "";

        pagerScreen.classList.remove("pager-alerting");

        if (pagerAcknowledgeButton) {
            pagerAcknowledgeButton.disabled = true;
        }

        if (pagerOkButton) {
            pagerOkButton.disabled = true;
        }

        stopPagerAudio();
        startMonitorTimeline();

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.systemReady");
        }

        return;
    }
}


    /* =====================================
       PAGER: QUITTIEREN
    ===================================== */

    if (pagerAcknowledgeButton) {

        pagerAcknowledgeButton.addEventListener(
            "click",
            function () {

                if (pagerPhase !== "alerting") return;

                if (!monitorSocket || !monitorSocket.connected) {

                    console.warn(
                        "Pagerquittierung nicht möglich: keine Serververbindung."
                    );

                    return;
                }

                monitorSocket.emit("pager_acknowledge");

                this.disabled = true;
            }
        );
    }


    /* =====================================
       PAGER: OK / LB15 FREIGEBEN
    ===================================== */

    if (pagerOkButton) {

        pagerOkButton.addEventListener(
            "click",
            function () {

                if (pagerPhase !== "message") return;

                if (!monitorSocket || !monitorSocket.connected) {

                    console.warn(
                        "Pagerfreigabe nicht möglich: keine Serververbindung."
                    );

                    return;
                }

                monitorSocket.emit("pager_continue");

                this.disabled = true;
            }
        );
    }


    /* =====================================
       NIBP-MESSUNGSSTATUS
    ===================================== */

    let nibpMeasurementActive = false;
    let nibpMeasurementInterval = null;
    let nibpMeasurementStartedAt = null;

    let lastNIBPMeasurement = null;

    let pendingNIBPValues = {
        systolic: vitalValues.NIBP.systolic,
        diastolic: vitalValues.NIBP.diastolic
    };

    const NIBP_INFLATION_DURATION = 3000;
    const NIBP_DEFLATION_DURATION = 30000;

    function finishNIBPMeasurement(cuffPressure, measurementValues) {
        if (nibpMeasurementInterval !== null) {
            clearInterval(nibpMeasurementInterval);
        }
        window.LB15Audio?.stopNIBP();
        nibpMeasurementInterval = null;
        nibpMeasurementActive = false;
        nibpMeasurementStartedAt = null;

        const measuredSystolic = measurementValues.systolic;
        const measuredDiastolic = measurementValues.diastolic;
        vitalValues.NIBP.systolic = measuredSystolic;
        vitalValues.NIBP.diastolic = measuredDiastolic;

        const measuredAt = new Date();
        const timestamp = measuredAt.toLocaleTimeString(
            (window.TaviqI18n?.locale?.() || "de-DE"),
            {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            }
        );
        lastNIBPMeasurement = {
            systolic: measuredSystolic,
            diastolic: measuredDiastolic,
            time: timestamp
        };

        if (bpCuffPressure) {
            bpCuffPressure.classList.remove("nibp-cuff-deflating");
            bpCuffPressure.style.display = "none";
            bpCuffPressure.textContent = "";
        }

        updateVitalDisplay();
        evaluateLimitAlarms();
        window.dispatchEvent(new CustomEvent("lb15:nibp-completed", {
            detail: {
                systolic: measuredSystolic,
                diastolic: measuredDiastolic,
                cuffPressure
            }
        }));

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.nibpMeasurementComplete");
        }

        console.log(
            "NIBP-Messung abgeschlossen:",
            measuredSystolic,
            "/",
            measuredDiastolic,
            "mmHg",
            timestamp
        );
    }


    /* =====================================
       SICHTBARKEITSZUSTÄNDE
    ===================================== */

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
        af: false,
        rr: false
    };


    /* =====================================
       NIBP / ART - BLUTDRUCKANZEIGE
    ===================================== */

    // =========================================
// NIBP-ANZEIGE
// =========================================

function updateNIBDDisplay() {

    const bpElement = document.getElementById("bp-value");
    const mapElement = document.getElementById("map-value");
    const timestampElement = document.getElementById("nibp-timestamp");

    if (!bpElement) return;

    // =====================================
    // REANIMATIONSRHYTHMUS
    // =====================================

    if (resuscitationRhythmActive) {

        bpElement.textContent = "--/--";

        if (mapElement) {
            mapElement.textContent = t("monitor.content.mapValue", { value: "--" });
        }

        if (timestampElement) {
            timestampElement.textContent = "";
        }

        return;
    }

    // =====================================
    // NORMALE BLUTDRUCKANZEIGE
    // =====================================

    let systolic = null;
    let diastolic = null;

    if (curveVisibility.rr) {

        systolic = pendingNIBPValues.systolic;
        diastolic = pendingNIBPValues.diastolic;

        if (timestampElement) {
            timestampElement.textContent = "";
        }

    } else if (lastNIBPMeasurement) {

        systolic = lastNIBPMeasurement.systolic;
        diastolic = lastNIBPMeasurement.diastolic;

        if (timestampElement) {
            timestampElement.textContent = t("monitor.content.lastMeasurementAtTime", {
                time: lastNIBPMeasurement.time
            });
        }
    }

    if (
        !Number.isFinite(systolic) ||
        !Number.isFinite(diastolic)
    ) {

        bpElement.textContent = "--/--";

        if (mapElement) {
            mapElement.textContent = t("monitor.content.mapValue", { value: "--" });
        }

        if (timestampElement && !curveVisibility.rr) {
            timestampElement.textContent = t("monitor.content.lastMeasurement");
        }

        return;
    }

    bpElement.textContent = systolic + "/" + diastolic;

    const map = Math.round(
        (systolic + 2 * diastolic) / 3
    );

    if (mapElement) {
        mapElement.textContent = t("monitor.content.mapValue", { value: map });
    }
}


    /* =====================================
       SICHTBARKEIT AN ANDERE MODULE MELDEN
    ===================================== */

    function publishVisibility() {

        window.dispatchEvent(
            new CustomEvent("lb15:visibility", {
                detail: {
                    curves: { ...curveVisibility },
                    vitals: { ...vitalVisibility }
                }
            })
        );
    }


    /* =====================================
       SICHTBARKEIT DER VITALWERTE
    ===================================== */

    function applyVitalVisibility(visibility) {

        if (!visibility) return;

        const mapping = {
            hr: "HR",
            bp: "NIBP",
            af: "AF",
            co2: "CO2",
            spo2: "SpO2"
        };

        Object.entries(mapping).forEach(([key, vital]) => {

            if (typeof visibility[key] !== "boolean") return;

            vitalVisibility[key] = visibility[key];
        });

        updateVitalDisplay();

        normalizeSelection();
        updateSelection();

        publishVisibility();
    }


    /* =====================================
       SICHTBARKEIT DER KURVEN
    ===================================== */

    function applyCurveVisibility(visibility) {

        if (!visibility) return;

        const mapping = {
            ecg: "ecg",
            spo2: "spo2",
            co2: "co2",
            af: "af",
            rr: "rr",
            resp: "af",
            art: "rr"
        };

        Object.entries(mapping).forEach(([sourceKey, targetKey]) => {

            if (typeof visibility[sourceKey] !== "boolean") return;

            curveVisibility[targetKey] = visibility[sourceKey];
        });

        updateNIBDDisplay();

        window.dispatchEvent(
            new CustomEvent("lb15:visibility", {
                detail: {
                    curves: { ...curveVisibility },
                    vitals: { ...vitalVisibility }
                }
            })
        );

        if (typeof window.setLB15CurveVisibility === "function") {

    window.setLB15CurveVisibility(curveVisibility);

} else {

    const visibilityKeys = ["ecg", "spo2", "co2", "af", "rr"];

    waveforms.forEach((waveform, index) => {

        const key = visibilityKeys[index];

        waveform.style.display =
            curveVisibility[key] === true ? "" : "none";

    });
}

        normalizeSelection();
        updateSelection();

        publishVisibility();
        updateVitalDisplay();
    }


    /* =====================================
       SICHTBARKEIT VON DER DOZENTENANSICHT
       ÜBERNEHMEN
    ===================================== */

    function applySimulationVisibility(visibility) {

        if (!visibility) return;

        if (visibility.vitals) {
            applyVitalVisibility(visibility.vitals);
        }

        if (visibility.curves) {
            applyCurveVisibility(visibility.curves);
        }

        evaluateLimitAlarms();
    }

    applyCurveVisibility(curveVisibility);


    /* =====================================
       SICHTBARE ELEMENTE ERMITTELN
    ===================================== */

    function isWaveformVisible(index) {

        const keys = [
            "ecg",
            "spo2",
            "co2",
            "af",
            "rr"
        ];

        return curveVisibility[keys[index]] !== false;
    }

    function isVitalVisible(index) {

        const box = vitalBoxes[index];

        if (!box) return false;

        const mapping = {
            HR: "hr",
            NIBP: "bp",
            AF: "af",
            CO2: "co2",
            SpO2: "spo2"
        };

        const key = mapping[box.dataset.vital];

        return key ? vitalVisibility[key] !== false : true;
    }

    function getVisibleIndices() {

        const indices = [];

        waveforms.forEach((waveform, index) => {

            if (isWaveformVisible(index)) {
                indices.push(index);
            }
        });

        vitalBoxes.forEach((box, index) => {

            if (isVitalVisible(index)) {
                indices.push(waveforms.length + index);
            }
        });

        return indices;
    }

    function normalizeSelection() {

        const visibleIndices = getVisibleIndices();

        if (visibleIndices.length === 0) {
            selectedIndex = 0;
            return;
        }

        if (!visibleIndices.includes(selectedIndex)) {
            selectedIndex = visibleIndices[0];
        }
    }


    /* =====================================
       PACER-ZUSTAND
    ===================================== */

    let pacerIsActive = false;

    function setPacerState(active) {

        pacerIsActive = active;

        if (!pacerButton) return;

        pacerButton.classList.toggle(
            "pacer-active",
            pacerIsActive
        );

        pacerButton.setAttribute(
            "aria-pressed",
            pacerIsActive ? "true" : "false"
        );

        if (displayMessage) {
            displayMessage.textContent = pacerIsActive
                ? t("monitor.status.pacerOn")
                : t("monitor.status.pacerOff");
        }
    }

    function togglePacer() {
        if (!monitorIsOn) return;
        // PACER verwendet dasselbe Funktionsfenster wie CPR, ersetzt dort aber den CPR-Inhalt.
        if (functionMode !== "CPR") openCPROverlay("PACER");
        else {
            setCPRWindowView("PACER");
            if (nibpFunctionScreen?.classList.contains("active") || !cprScreen?.classList.contains("active")) {
                showFunctionScreen(cprScreen);
            }
        }
        if (pacerRunning) {
            stopPacing("monitor.messages.pacingPaused");
        } else {
            startPacing();
        }
    }

    // Transkutanes Pacing: Einstellungen und Freigabe
    let pacerCurrent = 0;
    let pacerRate = 70;
    let pacerSyncEnabled = false;
    let pacerRunning = false;
    let pacerThreshold = 50;

    const pacerStatus = document.getElementById("pacer-status");
    const pacerHint = document.getElementById("pacer-hint");
    const pacerCurrentValue = document.getElementById("pacer-current-value");
    const pacerRateValue = document.getElementById("pacer-rate-value");
    const cprAEDContent = document.getElementById("cpr-aed-content");
    const cprPacerContent = document.getElementById("cpr-pacer-content");
    const cprWindowTitle = document.getElementById("cpr-window-title");
    const cprWindowFooter = document.getElementById("cpr-window-footer");
    const pacerCurrentSelect = document.getElementById("pacer-current-select");
    const pacerRateSelect = document.getElementById("pacer-rate-select");
    let pacerViewActive = false;
    let pacerSelectedParameter = null;
    let pacerDraftValue = null;

    function setCPRWindowView(view) {
        pacerViewActive = view === "PACER";
        if (cprAEDContent) cprAEDContent.hidden = pacerViewActive;
        if (cprPacerContent) cprPacerContent.hidden = !pacerViewActive;
        if (cprWindowTitle) cprWindowTitle.textContent = t(
            pacerViewActive ? "monitor.status.transcutaneousPacing" : "monitor.status.cprAed"
        );
        if (cprWindowFooter) cprWindowFooter.textContent = t(
            pacerViewActive
                ? "monitor.status.pacerControlRateCurrentSyncPause"
                : "monitor.status.aedResuscitationMode"
        );

        // AED-Reanimationsübersicht im PACER-Modus ausblenden.
        const aedProgressPanel = document.getElementById("aed-cpr-stats");
        if (aedProgressPanel) aedProgressPanel.hidden = pacerViewActive;

        if (!pacerViewActive) {
            pacerSelectedParameter = null;
            pacerDraftValue = null;
        }
        renderPacerControls();
    }

    function selectPacerParameter(parameter) {
        if (!pacerViewActive) return;
        pacerSelectedParameter = parameter;
        pacerDraftValue = parameter === "current" ? pacerCurrent : pacerRate;
        renderPacerControls();
        if (pacerHint) {
            pacerHint.textContent = parameter === "current"
                ? t("monitor.form.currentSelectedTurnTheDialThenPress")
                : t("monitor.form.rateSelectedTurnTheDialThenPress");
        }
    }

    function adjustPacerDraft(direction) {
        if (!pacerSelectedParameter) return false;
        if (pacerSelectedParameter === "current") {
            pacerDraftValue = Math.max(0, Math.min(200, Number(pacerDraftValue) + direction * 5));
        } else {
            pacerDraftValue = Math.max(30, Math.min(180, Number(pacerDraftValue) + direction * 5));
        }
        renderPacerControls();
        return true;
    }

    function confirmPacerDraft() {
        if (!pacerSelectedParameter || pacerDraftValue === null) return false;
        if (pacerSelectedParameter === "current") pacerCurrent = pacerDraftValue;
        else pacerRate = pacerDraftValue;
        const selected = pacerSelectedParameter;
        pacerSelectedParameter = null;
        pacerDraftValue = null;
        renderPacerControls();
        if (pacerHint) pacerHint.textContent = t("monitor.messages.pacerParameterApplied", {
            parameter: t(selected === "current" ? "monitor.content.current" : "instructor.content.pacingRate")
        });
        if (pacerRunning) sendPacerState();
        return true;
    }

    function renderPacerControls() {
        if (pacerCurrentValue) pacerCurrentValue.textContent = String(pacerSelectedParameter === "current" && pacerDraftValue !== null ? pacerDraftValue : pacerCurrent);
        if (pacerRateValue) pacerRateValue.textContent = String(pacerSelectedParameter === "rate" && pacerDraftValue !== null ? pacerDraftValue : pacerRate);
        if (pacerStatus) pacerStatus.textContent = t(
            pacerRunning
                ? pacerCurrent > pacerThreshold + 10
                    ? "monitor.status.pacingActiveCapture"
                    : "monitor.status.pacingActiveNoCapture"
                : "monitor.content.pacerReadyPaused"
        );
        if (pacerCurrentSelect) pacerCurrentSelect.classList.toggle("pacer-value-selected", pacerSelectedParameter === "current");
        if (pacerRateSelect) pacerRateSelect.classList.toggle("pacer-value-selected", pacerSelectedParameter === "rate");
    }

    function sendPacerState() {
        const state = {
            active: pacerRunning,
            sync: pacerSyncEnabled,
            current: pacerCurrent,
            rate: pacerRate,
            capture: pacerRunning && pacerCurrent > pacerThreshold + 10,
            threshold: pacerThreshold
        };
        if (monitorSocket && monitorSocket.connected) {
            monitorSocket.emit("pacer_control", state, response => {
                if (response && response.success === false) {
                    console.error("Pacer-Befehl fehlgeschlagen:", response.error);
                    if (pacerHint) pacerHint.textContent = t("instructor.errors.pacerCommandFailed");
                }
            });
        }
        if (typeof window.setLB15ECGPacerState === "function") {
            window.setLB15ECGPacerState(state);
        }
    }

    function startPacing() {
        if (!pacerSyncEnabled) {
            if (pacerHint) pacerHint.textContent = t("monitor.content.pleaseActivateSyncFirst");
            return;
        }
        if (!defibPadsConnected) {
            if (pacerHint) pacerHint.textContent = t(
                "monitor.errors.pacingUnavailableDefibrillationPadsAreNotConnected"
            );
            if (displayMessage) displayMessage.textContent = t("monitor.status.connectPads");
            return;
        }
        pacerRunning = true;
        setPacerState(true);
        const capture = pacerCurrent > pacerThreshold + 10;
        if (pacerHint) pacerHint.textContent = capture
            ? t("monitor.messages.electricalCaptureReachedTargetHeartRate", {
                rate: pacerRate
            })
            : t("monitor.content.noCaptureYetAdjustCurrent");
        renderPacerControls();
        sendPacerState();
    }

    function stopPacing(messageKey = "monitor.content.pacingEndedOriginalRhythmRestored") {
        pacerRunning = false;
        setPacerState(false);
        if (pacerHint) pacerHint.textContent = t(messageKey);
        renderPacerControls();
        sendPacerState();
    }

    // RATE/CURRENT wählen den Parameter; das Drehrad verändert und bestätigt ihn.
    document.querySelector('[data-action="Frequenz"]')?.addEventListener("click", () => selectPacerParameter("rate"));
    document.querySelector('[data-action="Strom"]')?.addEventListener("click", () => selectPacerParameter("current"));
    document.querySelector('[data-action="Pause"]')?.addEventListener("click", () => {
        if (pacerRunning) {
            stopPacing("monitor.messages.pacingPausedOriginalRhythmRestoredPressPauseAgainToRestart");
        } else {
            startPacing();
        }
    });
    document.querySelector('[data-action="Synchronisation"]')?.addEventListener("click", () => {
        pacerSyncEnabled = !pacerSyncEnabled;
        renderPacerControls();
        if (pacerHint) pacerHint.textContent = t(
            pacerSyncEnabled ? "monitor.status.syncEnabled" : "monitor.status.syncDisabled"
        );
        sendPacerState();
    });

    renderPacerControls();


    /* =====================================
       DEFIBRILLATOR-ZUSTÄNDE
    ===================================== */

    const energyOptions = [50, 100, 150, 200, 300];

    let selectedEnergyIndex = 0;
    let functionMode = null;
    let currentResusRhythm = "NONE";

    // AED – Analysezustand
    const AED_SHOCKABLE_RHYTHMS = [
        "VF_LOW", "VF", "PVT", "TORSADES"
    ];

    const AED_RHYTHM_LABELS = {
        VF_LOW: "monitor.rhythms.lowVoltageVentricularFibrillation",
        VF: "monitor.rhythms.ventricularFibrillation",
        PVT: "monitor.rhythms.pulselessVentricularTachycardia",
        TORSADES: "monitor.rhythms.torsadesDePointes",
        P_ASYSTOLE: "monitor.rhythms.pWaveAsystole",
        ASYSTOLE: "monitor.rhythms.asystole",
        NONE: "monitor.rhythms.noResuscitationRhythm"
    };

    let currentAEDRhythm = "NONE";
    let aedModeActive = false;
    let aedCPRFirstActivationLogged = false;
    let aedAnalysisInProgress = false;
    let aedAnalysisTimeout = null;
    let aedLastDecision = null;
    let aedShockSequenceActive = false;
    let aedCPRResumeRequired = false;
    const AED_ANALYSIS_DURATION = 8000;

    // AED-Schritt 4: CPR-Zyklus und Reanimationsstatistik
    const AED_CPR_CYCLE_DURATION = 120 * 1000;
    let aedCPRCycleInterval = null;
    let lastSentAEDCountdown = null;
    let aedCPRCycleStartedAt = null;
    let aedCPRCycleEndsAt = null;
    let aedTotalCPRTimeMs = 0;
    let aedAnalysisCount = 0;
    let aedShockCount = 0;
    let aedCPRPromptPending = false;
    let aedCPRStatsPanel = null;
    let aedCPRProgressBar = null;
    let aedCPRRemainingText = null;
    let aedCPRTotalText = null;
    let aedAnalysisCountText = null;
    let aedShockCountText = null;


    function logHelperAction(
        titleKey,
        { titleParams = {}, categoryKey, note = "" } = {}
    ) {
        if (!monitorSocket?.connected) return;
        const localizedTitleParams = Object.fromEntries(
            Object.entries(titleParams).map(([key, value]) => [
                key,
                typeof value === "string"
                    && /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*){2}$/.test(value)
                    ? t(value)
                    : value
            ])
        );
        const title = t(titleKey, localizedTitleParams);
        const category = categoryKey ? t(categoryKey) : "";
        monitorSocket.emit("participant_action", {
            title,
            titleKey,
            titleParams,
            category,
            categoryKey,
            note,
            runtime: formatSimulationRuntime()
        }, response => {
            if (!response?.success) console.warn("Aktion nicht protokolliert:", response?.error);
        });
    }

    // =========================================
    // AED – CPR-ZYKLUS UND STATISTIK
    // =========================================

    function formatAEDDuration(milliseconds) {
        const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return String(minutes).padStart(2, "0") + ":" +
            String(seconds).padStart(2, "0");
    }

    function getAEDTotalCPRTime() {
        const activeElapsed = aedCPRCycleStartedAt !== null
            ? Math.min(getSimulationNow() - aedCPRCycleStartedAt, AED_CPR_CYCLE_DURATION)
            : 0;
        return aedTotalCPRTimeMs + Math.max(0, activeElapsed);
    }

    function createAEDCPRStatsPanel() {
        if (!cprScreen) return;

        if (aedCPRStatsPanel && aedCPRStatsPanel.isConnected) return;

        aedCPRStatsPanel = document.createElement("section");
        aedCPRStatsPanel.id = "aed-cpr-stats";
        Object.assign(aedCPRStatsPanel.style, {
            boxSizing: "border-box",
            width: "100%",
            marginTop: "14px",
            padding: "12px",
            border: "1px solid #53636b",
            borderRadius: "6px",
            background: "rgba(0, 0, 0, 0.82)",
            color: "#f2f5f6",
            fontFamily: "Arial, sans-serif",
            textAlign: "left"
        });

        const heading = document.createElement("div");
        heading.textContent = t("monitor.status.resuscitationOverview");
        Object.assign(heading.style, {
            fontSize: "12px",
            fontWeight: "700",
            letterSpacing: "1px",
            marginBottom: "9px"
        });

        const timerRow = document.createElement("div");
        Object.assign(timerRow.style, {
            display: "flex",
            justifyContent: "space-between",
            gap: "10px",
            fontSize: "13px",
            marginBottom: "6px"
        });

        const timerLabel = document.createElement("span");
        timerLabel.textContent = t("monitor.content.cprUntilRhythmAnalysis");
        aedCPRRemainingText = document.createElement("strong");
        aedCPRRemainingText.textContent = "02:00";
        timerRow.append(timerLabel, aedCPRRemainingText);

        const progressTrack = document.createElement("div");
        Object.assign(progressTrack.style, {
            width: "100%",
            height: "9px",
            overflow: "hidden",
            borderRadius: "5px",
            background: "#354047",
            marginBottom: "10px"
        });

        aedCPRProgressBar = document.createElement("div");
        Object.assign(aedCPRProgressBar.style, {
            width: "0%",
            height: "100%",
            borderRadius: "5px",
            background: "#35c98a",
            transition: "width 0.2s linear"
        });
        progressTrack.appendChild(aedCPRProgressBar);

        const statsRow = document.createElement("div");
        Object.assign(statsRow.style, {
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: "6px",
            fontSize: "12px",
            marginBottom: "8px"
        });

        const totalBox = document.createElement("div");
        const totalLabel = document.createElement("span");
        totalLabel.textContent = t("monitor.content.resuscitationTime");
        totalLabel.style.display = "block";
        aedCPRTotalText = document.createElement("strong");
        aedCPRTotalText.textContent = "00:00";
        totalBox.append(totalLabel, aedCPRTotalText);

        const analysisBox = document.createElement("div");
        const analysisLabel = document.createElement("span");
        analysisLabel.textContent = t("monitor.content.aedAnalyses");
        analysisLabel.style.display = "block";
        aedAnalysisCountText = document.createElement("strong");
        aedAnalysisCountText.textContent = "0";
        analysisBox.append(analysisLabel, aedAnalysisCountText);

        const shockBox = document.createElement("div");
        const shockLabel = document.createElement("span");
        shockLabel.textContent = t("monitor.content.deliveredShocks");
        shockLabel.style.display = "block";
        aedShockCountText = document.createElement("strong");
        aedShockCountText.textContent = "0";
        shockBox.append(shockLabel, aedShockCountText);

        statsRow.append(totalBox, analysisBox, shockBox);

        aedCPRStatsPanel.append(
            heading,
            timerRow,
            progressTrack,
            statsRow
        );
        const cprContent = cprScreen.querySelector(".cpr-function-content");
        (cprContent || cprScreen).appendChild(aedCPRStatsPanel);
        aedCPRStatsPanel.hidden = pacerViewActive;
        updateAEDCPRStatsDisplay();
    }

    function updateAEDCPRStatsDisplay() {
        const now = getSimulationNow();
        const remaining = aedCPRCycleEndsAt !== null
            ? Math.max(0, aedCPRCycleEndsAt - now)
            : AED_CPR_CYCLE_DURATION;
        const elapsed = aedCPRCycleStartedAt !== null
            ? Math.min(now - aedCPRCycleStartedAt, AED_CPR_CYCLE_DURATION)
            : 0;
        const progress = aedCPRCycleStartedAt !== null
            ? Math.min(100, (elapsed / AED_CPR_CYCLE_DURATION) * 100)
            : (aedCPRPromptPending ? 100 : 0);

        if (aedCPRRemainingText) {
            aedCPRRemainingText.textContent = aedCPRPromptPending
                ? t("monitor.status.analyze")
                : formatAEDDuration(remaining);
        }
        if (aedCPRProgressBar) {
            aedCPRProgressBar.style.width = progress + "%";
            aedCPRProgressBar.style.background = aedCPRPromptPending
                ? "#e0a12f"
                : "#35c98a";
        }
        if (aedCPRTotalText) {
            aedCPRTotalText.textContent =
                formatAEDDuration(getAEDTotalCPRTime());
        }
        if (aedAnalysisCountText) {
            aedAnalysisCountText.textContent = String(aedAnalysisCount);
        }
        if (aedShockCountText) {
            aedShockCountText.textContent = String(aedShockCount);
        }

        // Die Dozentenansicht zeigt ganze Sekunden; häufiger senden bringt nichts.
        const active = aedCPRCycleStartedAt !== null;
        const countdown = active ? Math.ceil(remaining / 1000) : null;
        if (monitorSocket?.connected && countdown !== lastSentAEDCountdown) {
            lastSentAEDCountdown = countdown;
            monitorSocket.emit("resus_analysis_countdown_update", {
                active,
                remaining: countdown
            });
        }
    }

    function stopAEDCPRCycle(reasonKey = "") {
        if (aedCPRCycleInterval !== null) {
            clearInterval(aedCPRCycleInterval);
            aedCPRCycleInterval = null;
        }

        if (aedCPRCycleStartedAt !== null) {
            const elapsed = Math.min(
                Math.max(0, getSimulationNow() - aedCPRCycleStartedAt),
                AED_CPR_CYCLE_DURATION
            );
            aedTotalCPRTimeMs += elapsed;
            aedCPRCycleStartedAt = null;
            aedCPRCycleEndsAt = null;

            if (reasonKey) {
                logHelperAction(
                    "monitor.events.cprCycleEnded",
                    {
                        titleParams: {
                            duration: formatAEDDuration(elapsed),
                            reason: reasonKey,
                            total: formatAEDDuration(aedTotalCPRTimeMs)
                        },
                        categoryKey: "monitor.eventCategories.cpr"
                    }
                );
            }
        }

        updateAEDCPRStatsDisplay();
    }

    function startAEDCPRCycle(reason = "CPR fortsetzen") {
        stopAEDCPRCycle();

        aedCPRPromptPending = false;
        aedCPRCycleStartedAt = getSimulationNow();
        aedCPRCycleEndsAt = aedCPRCycleStartedAt + AED_CPR_CYCLE_DURATION;

        logHelperAction(
            "monitor.events.cprCycleStarted",
            {
                categoryKey: "monitor.eventCategories.cpr",
                note: reason
            }
        );

        updateAEDCPRStatsDisplay();

        aedCPRCycleInterval = setInterval(() => {
            const remaining = aedCPRCycleEndsAt - getSimulationNow();

            if (remaining <= 0) {
                // Den vollständigen 120-Sekunden-Zyklus exakt verbuchen.
                aedTotalCPRTimeMs += AED_CPR_CYCLE_DURATION;
                aedCPRCycleStartedAt = null;
                aedCPRCycleEndsAt = null;

                if (aedCPRCycleInterval !== null) {
                    clearInterval(aedCPRCycleInterval);
                    aedCPRCycleInterval = null;
                }

                aedCPRPromptPending = true;
                aedLastDecision = null;
                updateAEDCPRStatsDisplay();
                updateCPRElectrodeDisplay();

                if (displayMessage) {
                    displayMessage.textContent =
                        t("monitor.status.aedRepeatRhythmAnalysis");
                }

                logHelperAction(
                    "monitor.events.cprCycleCompleted",
                    {
                        categoryKey: "monitor.eventCategories.cpr",
                        note: "Kumulierte Reanimationszeit: " +
                            formatAEDDuration(aedTotalCPRTimeMs)
                    }
                );
                announceAED(
                    "monitor.messages.twoMinutesOfCprCompletedAnalyzeTheRhythmAgainDoNotTouchThePatient"
                );
                return;
            }

            updateAEDCPRStatsDisplay();
        }, 250);
    }

    function exitAEDMode() {
        stopAEDCPRCycle("monitor.reasons.aedModeExited");

        if (aedAnalysisTimeout !== null) {
            clearTimeout(aedAnalysisTimeout);
            aedAnalysisTimeout = null;
        }

        if (aedAnalysisInProgress) {
            logHelperAction(
                "monitor.events.aedAnalysisCancelledOnExit",
                { categoryKey: "monitor.eventCategories.aed" }
            );
        }

        stopCharging();
        stopShockHold();

        if (window.LB15Audio) {
            window.LB15Audio.stopChargeReadyAlarm();
        }
        if ("speechSynthesis" in window) {
            window.speechSynthesis.cancel();
        }

        if (shockCloseTimer !== null) {
            clearTimeout(shockCloseTimer);
            shockCloseTimer = null;
        }

        aedAnalysisInProgress = false;
        aedShockSequenceActive = false;
        aedCPRResumeRequired = false;
        aedLastDecision = null;
        aedModeActive = false;
        shockDelivered = false;

        if (analyzeButton) {
            analyzeButton.classList.remove("analyze-active");
        }

        closeFunctionOverlay();

        logHelperAction(
            "monitor.events.aedModeEnded",
            {
                categoryKey: "monitor.eventCategories.aed",
                note: "Reanimationszeit: " + formatAEDDuration(aedTotalCPRTimeMs) +
                    "; Analysen: " + aedAnalysisCount +
                    "; Schocks: " + aedShockCount
            }
        );

        updateAEDCPRStatsDisplay();

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.aedModeEnded");
        }
    }

    let chargingInterval = null;
    let chargingStartTime = null;
    let chargingDuration = 0;

    let shockHoldTimer = null;
    let shockHoldStarted = false;
    let shockDelivered = false;
    let shockCloseTimer = null;


    /* =====================================
       DISPLAY AKTUALISIEREN
    ===================================== */

    // =========================================
// VITALWERTE ANZEIGEN
// =========================================

function updateVitalDisplay() {

    const hrElement = document.getElementById("hr-value");
    const spo2Element = document.getElementById("spo2-value");
    const co2Element = document.getElementById("co2-value");
    const afElement = document.getElementById("af-value");

    // Während eines Reanimationsrhythmus
    // keine physiologischen Vitalwerte anzeigen.
    if (resuscitationRhythmActive) {

        if (hrElement) {
            hrElement.textContent = "--";
        }

        if (spo2Element) {
            spo2Element.textContent = "--";
        }

        if (co2Element) {
            co2Element.textContent = "--";
        }

        if (afElement) {
            afElement.textContent = "--";
        }

        updateNIBDDisplay();

        return;
    }

    // =====================================
    // NORMALE VITALWERTANZEIGE
    // =====================================

    const showHeartRate =
        vitalVisibility.hr === true ||
        curveVisibility.ecg === true ||
        curveVisibility.spo2 === true;

    if (hrElement) {
        hrElement.textContent = showHeartRate
            ? (measuredECGHeartRate ?? vitalValues.HR)
            : "--";
    }

    if (spo2Element) {
        spo2Element.textContent = lb15Spo2SensorConnected && vitalVisibility.spo2
            ? Math.round(vitalValues.SpO2)
            : "--";
    }

    if (co2Element) {
        co2Element.textContent = vitalVisibility.co2
            ? Math.round(vitalValues.CO2)
            : "--";
    }

    if (afElement) {
        afElement.textContent = vitalVisibility.af
            ? Math.round(vitalValues.AF)
            : "--";
    }

    updateNIBDDisplay();
}

    // Die ECG-Simulation meldet die aus echten RR-Abständen berechnete HF.
// Die ECG-Simulation meldet die Frequenz aus den tatsächlich
// dargestellten QRS-Komplexen – unabhängig von der gewählten Pathologie.
window.addEventListener("lb15:heart-rate", function (event) {
    const detail = event.detail || {};

    measuredECGHeartRate = Number.isFinite(detail.rate)
        ? Math.round(detail.rate)
        : null;

    updateVitalDisplay();
});


    /* =====================================
       AUTOMATISCHE GRENZWERTÜBERWACHUNG
    ===================================== */

    const alarmStates = {};

    // =====================================
// TECHNISCHE WARNMELDUNGEN
// =====================================

let alarmNoticeActive = false;
let alarmNoticeTimeout = null;


function showAlarmNotice(messageKey, duration = 3000) {

    if (!alarmBanner || !alarmMessage) return;

    alarmNoticeActive = true;

    if (alarmNoticeTimeout !== null) {
        clearTimeout(alarmNoticeTimeout);
    }

    alarmMessage.textContent = t(messageKey);

    alarmBanner.classList.remove("alarm-visible");
    alarmBanner.classList.add("alarm-notice-visible");

    // Vorhandene Alarmzustände berücksichtigen
    updateAlarmDisplay();

    alarmNoticeTimeout = setTimeout(() => {

        alarmNoticeActive = false;
        alarmNoticeTimeout = null;

        alarmBanner.classList.remove("alarm-notice-visible");

        // Normale Alarmanzeige wiederherstellen
        updateAlarmDisplay();

    }, duration);
}

    /* =====================================
       ALARMZUSTÄNDE ERMITTELN
    ===================================== */

    function evaluateLimitAlarms() {

        if (resuscitationRhythmActive) {
    return;
}

        if (!monitorIsOn) return;

        const checks = [

            {
                id: "HR_HIGH",
                curveVisible:
                    curveVisibility.ecg || curveVisibility.spo2,
                value: vitalValues.HR,
                limit: settings.HR.upper,
                condition: vitalValues.HR > settings.HR.upper,
                messageKey: "monitor.alarms.heartRateHigh",
                unit: "bpm"
            },

            {
                id: "HR_LOW",
                curveVisible:
                    curveVisibility.ecg || curveVisibility.spo2,
                value: vitalValues.HR,
                limit: settings.HR.lower,
                condition: vitalValues.HR < settings.HR.lower,
                messageKey: "monitor.alarms.heartRateLow",
                unit: "bpm"
            },

            {
                id: "SPO2_HIGH",
                curveVisible: curveVisibility.spo2 && lb15Spo2SensorConnected,
                value: vitalValues.SpO2,
                limit: settings.SpO2.upper,
                condition: vitalValues.SpO2 > settings.SpO2.upper,
                messageKey: "monitor.alarms.oxygenSaturationHigh",
                unit: "%"
            },

            {
                id: "SPO2_LOW",
                curveVisible: curveVisibility.spo2 && lb15Spo2SensorConnected,
                value: vitalValues.SpO2,
                limit: settings.SpO2.lower,
                condition: vitalValues.SpO2 < settings.SpO2.lower,
                messageKey: "monitor.alarms.oxygenSaturationLow",
                unit: "%"
            },

            {
                id: "CO2_HIGH",
                curveVisible: curveVisibility.co2,
                value: vitalValues.CO2,
                limit: settings.CO2.upper,
                condition: vitalValues.CO2 > settings.CO2.upper,
                messageKey: "monitor.alarms.etco2High",
                unit: "mmHg"
            },

            {
                id: "CO2_LOW",
                curveVisible: curveVisibility.co2,
                value: vitalValues.CO2,
                limit: settings.CO2.lower,
                condition: vitalValues.CO2 < settings.CO2.lower,
                messageKey: "monitor.alarms.etco2Low",
                unit: "mmHg"
            },

            {
                id: "NIBP_HIGH",
                curveVisible: curveVisibility.rr,
                value: vitalValues.NIBP.systolic,
                limit: settings.NIBP.upper,
                condition: vitalValues.NIBP.systolic > settings.NIBP.upper,
                messageKey: "monitor.alarms.nibpHigh",
                unit: "mmHg"
            },

            {
                id: "NIBP_LOW",
                curveVisible: curveVisibility.rr,
                value: vitalValues.NIBP.systolic,
                limit: settings.NIBP.lower,
                condition: vitalValues.NIBP.systolic < settings.NIBP.lower,
                messageKey: "monitor.alarms.nibpLow",
                unit: "mmHg"
            }

        ];

        checks.forEach(check => {

            const validValue =
                Number.isFinite(check.value) &&
                Number.isFinite(check.limit);

            const isActive =
                check.curveVisible && validValue && check.condition;

            const previousState =
                alarmStates[check.id];

            if (isActive && !previousState) {

                alarmStates[check.id] = {
                    active: true,
                    acknowledged: false,
                    messageKey: check.messageKey,
                    value: check.value,
                    limit: check.limit,
                    unit: check.unit
                };

                console.warn(
                    "TAVIQ LB15 ALARM:",
                    t(check.messageKey),
                    check.value,
                    check.unit
                );

                return;
            }

            if (isActive && previousState) {

                previousState.active = true;
                previousState.value = check.value;
                previousState.limit = check.limit;

                return;
            }

            if (!isActive && previousState) {

                delete alarmStates[check.id];

                console.log(
                    "TAVIQ LB15 ALARM BEENDET:",
                    check.id
                );
            }

        });

        updateAlarmDisplay();
    }


    /* =====================================
       ALARMANZEIGE AKTUALISIEREN
    ===================================== */

    function updateAlarmDisplay() {

        if (!alarmBanner || !alarmMessage) return;

        const activeAlarms = Object.values(alarmStates)
            .filter(alarm => alarm.active);

        const unacknowledgedAlarms = activeAlarms
            .filter(alarm => !alarm.acknowledged);

        // =====================================
// TECHNISCHE WARNMELDUNG HAT VORRANG
// =====================================

if (alarmNoticeActive) {

    alarmBanner.classList.remove("alarm-visible");
    alarmBanner.classList.add("alarm-notice-visible");

    // Physiologische Alarme behalten ihren Alarmton
    if (unacknowledgedAlarms.length > 0) {

        if (window.LB15Audio) {
            window.LB15Audio.startAlarm();
        }

    } else {

        if (window.LB15Audio) {
            window.LB15Audio.stopAlarm();
        }

    }

    return;
}

        if (activeAlarms.length === 0) {

            alarmBanner.classList.remove("alarm-visible");

            if (window.LB15Audio) {
                window.LB15Audio.stopAlarm();
            }

            return;
        }

        if (unacknowledgedAlarms.length === 0) {

            alarmBanner.classList.remove("alarm-visible");

            if (window.LB15Audio) {
                window.LB15Audio.stopAlarm();
            }

            return;
        }

        const messages = unacknowledgedAlarms.map(
            alarm => t(alarm.messageKey)
        );

        alarmMessage.textContent =
            messages.join(" | ");

        alarmBanner.classList.add("alarm-visible");

        if (window.LB15Audio) {
            window.LB15Audio.startAlarm();
        }

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.alarmActive");
        }
    }


    /* =====================================
       ALARM QUITTIEREN
    ===================================== */

    function acknowledgeAlarm() {

        const activeAlarms = Object.values(alarmStates)
            .filter(alarm => alarm.active);

        if (activeAlarms.length === 0) {

            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.noActiveAlarm");
            }

            return;
        }

        Object.values(alarmStates).forEach(alarm => {

            if (alarm.active) {
                alarm.acknowledged = true;
            }

        });

        updateAlarmDisplay();

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.alarmAcknowledged");
        }
    }


    /* =====================================
       ALARME ZURÜCKSETZEN
    ===================================== */

    function resetAllAlarms() {

        Object.keys(alarmStates).forEach(key => {
            delete alarmStates[key];
        });

        if (alarmBanner) {
            alarmBanner.classList.remove("alarm-visible");
        }

        if (alarmMessage) {
            alarmMessage.textContent = "";
        }

        if (window.LB15Audio) {
            window.LB15Audio.stopAlarm();
        }
    }


    /* =====================================
       AUSWAHL VON KURVEN UND VITALWERTEN
    ===================================== */

    function updateSelection() {

        waveforms.forEach((waveform, index) => {

            waveform.classList.toggle(
                "selected",
                index === selectedIndex
            );

            waveform.classList.toggle(
                "confirmed",
                index === confirmedCurve
            );
        });

        const vitalIndex = selectedIndex - waveforms.length;

        vitalBoxes.forEach((box, index) => {

            box.classList.toggle(
                "vital-selected",
                index === vitalIndex
            );
        });

        if (selectedIndex < waveforms.length) {

            if (!isWaveformVisible(selectedIndex)) return;

            if (displayMessage) {
                displayMessage.textContent =
                    t("monitor.messages.waveformSelected", {
                        waveform: t(curveNames[selectedIndex])
                    });
            }

        } else {

            const box = vitalBoxes[vitalIndex];

            if (!box || !isVitalVisible(vitalIndex)) return;

            const vital = box.dataset.vital;

            selectedVital = vital;

            if (displayMessage && vitalConfig[vital]) {
                displayMessage.textContent = t("monitor.messages.vitalSelected", {
                    vital: t(vitalConfig[vital].labelKey)
                });
            }
        }
    }


    function turnDial(direction) {

        const visibleIndices = getVisibleIndices();

        if (visibleIndices.length === 0) return;

        let currentPosition =
            visibleIndices.indexOf(selectedIndex);

        if (currentPosition === -1) {
            currentPosition = 0;
        }

        currentPosition =
            (currentPosition + direction + visibleIndices.length) %
            visibleIndices.length;

        selectedIndex = visibleIndices[currentPosition];

        updateSelection();
    }


    /* =====================================
       EINSTELLUNGS-OVERLAY
    ===================================== */

    function createNumberOptions(
        labelKey,
        key,
        min,
        max,
        step,
        unit = "",
        startValue = min
    ) {
        return {
            labelKey,
            key,
            type: "number",
            min,
            max,
            step,
            unit,
            value: startValue
        };
    }


    function getOverlayItems(context) {

        if (context === "HR") {

            return [
                createNumberOptions(
                    "monitor.content.qrsVolume",
                    "qrsVolume",
                    1, 10, 1, "", 1
                ),

                createNumberOptions(
                    "monitor.form.upperLimit",
                    "upper",
                    50, 200, 5, " bpm", 50
                ),

                createNumberOptions(
                    "monitor.form.lowerLimit",
                    "lower",
                    0, 150, 5, " bpm", 0
                )
            ];
        }

        if (context === "SpO2") {

            return [
                createNumberOptions(
                    "monitor.form.upperLimit",
                    "upper",
                    50, 100, 1, " %", 50
                ),

                createNumberOptions(
                    "monitor.form.lowerLimit",
                    "lower",
                    50, 100, 1, " %", 50
                )
            ];
        }

        if (context === "CO2") {

            return [
                createNumberOptions(
                    "monitor.form.upperLimit",
                    "upper",
                    20, 80, 1, " mmHg", 20
                ),

                createNumberOptions(
                    "monitor.form.lowerLimit",
                    "lower",
                    0, 50, 1, " mmHg", 0
                )
            ];
        }

        if (context === "AF") {

            return [
                createNumberOptions(
                    "monitor.form.upperLimit",
                    "upper",
                    10, 60, 1, " /min", 10
                ),

                createNumberOptions(
                    "monitor.form.lowerLimit",
                    "lower",
                    1, 40, 1, " /min", 1
                )
            ];
        }

        if (context === "NIBP") {

            return [
                {
                    labelKey: "monitor.status.start",
                    key: "start",
                    type: "action",
                    unit: ""
                },

                {
                    labelKey: "monitor.form.measurementInterval",
                    key: "interval",
                    type: "select",
                    values: [1, 2, 3, 5, 10, 15, 30],
                    unit: " min"
                },

                {
                    labelKey: "monitor.form.initialPressure",
                    key: "initialPressure",
                    type: "readonly",
                    unit: " mmHg"
                },

                createNumberOptions(
                    "monitor.form.upperSystolicLimit",
                    "upper",
                    50, 200, 5, " mmHg", 50
                ),

                createNumberOptions(
                    "monitor.form.lowerSystolicLimit",
                    "lower",
                    0, 200, 5, " mmHg", 0
                )
            ];
        }

        if (context === "ECG") {

            return [
                {
                    labelKey: "monitor.form.waveformSelection",
                    key: "lead",
                    type: "select",
                    values: [
                        "Alle EKG-Ableitungen",
                        "Defi-Elektroden"
                    ],
                    valueLabelKeys: {
                        "Alle EKG-Ableitungen": "monitor.content.allEcgLeads",
                        "Defi-Elektroden": "monitor.content.defibrillationPads"
                    },
                    unit: ""
                }
            ];
        }

        return [];
    }


    /* =====================================
       EINSTELLUNGS-OVERLAY ÖFFNEN
    ===================================== */

    function openOverlay(context) {

        if (functionMode !== null) return;

        if (!overlay || !overlayTitle || !overlayList) return;

        overlayContext = context;
        overlayItems = getOverlayItems(context);

        if (!overlayItems.length) return;

        overlayIndex = 0;
        overlayEditing = false;
        overlayOpen = true;

        if (context === "ECG") {

            overlayTitle.textContent = t("monitor.status.ecgSettings");

        } else {

            overlayTitle.textContent = t("monitor.messages.vitalSettings", {
                vital: t(vitalConfig[context].labelKey)
            });
        }

        overlay.classList.add("overlay-open");
        overlay.setAttribute("aria-hidden", "false");

        renderOverlay();

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.settingsOpened");
        }
    }


    function closeOverlay() {

        if (!overlayOpen) return;

        closeOverlaySilently();

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.settingsClosed");
        }

        updateSelection();
    }


    function closeOverlaySilently() {

        if (!overlayOpen) return;

        overlayOpen = false;
        overlayEditing = false;
        overlayContext = null;

        if (overlay) {
            overlay.classList.remove("overlay-open");
            overlay.setAttribute("aria-hidden", "true");
        }

        if (overlayList) {
            overlayList.innerHTML = "";
        }
    }


    /* =====================================
       WERTANZEIGE IM EINSTELLUNGS-OVERLAY
    ===================================== */

    function getOptionValue(item) {

        const value =
            settings[overlayContext][item.key];

        if (item.type === "action") {
            return "";
        }

        if (item.type === "readonly") {
            return value + item.unit;
        }

        if (item.type === "select") {

            if (item.key === "interval") {
                return value + item.unit;
            }

            const valueLabelKey = item.valueLabelKeys?.[value];
            return valueLabelKey ? t(valueLabelKey) : value;
        }

        return value + item.unit;
    }


    /* =====================================
       EINSTELLUNGS-OVERLAY DARSTELLEN
    ===================================== */

    function renderOverlay() {

        if (!overlayList || !overlayMode || !overlayHint) return;

        overlayList.innerHTML = "";

        overlayItems.forEach((item, index) => {

            const row = document.createElement("div");

            row.className = "overlay-option";

            if (item.type === "action") {
                row.classList.add("nibp-start");
            }

            if (index === overlayIndex) {
                row.classList.add("selected");
            }

            if (index === overlayIndex && overlayEditing) {
                row.classList.add("editing");
            }

            if (item.type === "readonly") {
                row.classList.add("readonly");
            }

            const label = document.createElement("span");
            label.textContent = t(item.labelKey);

            const value = document.createElement("span");
            value.className = "option-value";
            value.textContent = getOptionValue(item);

            row.appendChild(label);
            row.appendChild(value);

            overlayList.appendChild(row);
        });

        if (overlayEditing) {

            overlayMode.textContent = t("monitor.status.changeValue");
            overlayHint.textContent = t("monitor.form.turnChangeValuePressApply");

        } else {

            overlayMode.textContent = t("monitor.form.select");
            overlayHint.textContent = t("monitor.form.turnSelectPressEdit");
        }
    }


    /* =====================================
       EINSTELLUNGSWERTE VERÄNDERN
    ===================================== */

    function changeOverlayValue(direction) {

        const item = overlayItems[overlayIndex];

        if (
            !item ||
            item.type === "readonly" ||
            item.type === "action"
        ) {
            return;
        }

        const currentValue =
            settings[overlayContext][item.key];

        if (item.type === "number") {

            const nextValue =
                currentValue + direction * item.step;

            settings[overlayContext][item.key] =
                Math.max(
                    item.min,
                    Math.min(item.max, nextValue)
                );

            if (
                overlayContext === "HR" &&
                item.key === "qrsVolume"
            ) {
                updateQRSVolume();
            }

            if (
                ["upper", "lower"].includes(item.key) &&
                ["HR", "SpO2", "CO2", "NIBP"].includes(overlayContext)
            ) {
                evaluateLimitAlarms();
            }
        }

        if (item.type === "select") {

            const currentIndex =
                item.values.indexOf(currentValue);

            const nextIndex =
                (currentIndex + direction + item.values.length) %
                item.values.length;

            settings[overlayContext][item.key] =
                item.values[nextIndex];
        }

        renderOverlay();
    }


    /* =====================================
       EINSTELLUNGS-NAVIGATION
    ===================================== */

    function moveOverlaySelection(direction) {

        overlayIndex =
            (overlayIndex + direction + overlayItems.length) %
            overlayItems.length;

        renderOverlay();
    }


    /* =====================================
       NIBP-MESSUNG STARTEN
    ===================================== */

    function startNIBPMeasurement() {

        closeOverlaySilently();

        if (!monitorIsOn) return;

        if (nibpMeasurementActive) {

            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.nibpMeasurementAlreadyActive");
            }

            return;
        }

        nibpMeasurementActive = true;
        window.LB15Audio?.startNIBPInflation();

        const measurementValues = {
            systolic: Number(pendingNIBPValues.systolic),
            diastolic: Number(pendingNIBPValues.diastolic)
        };
        if (!Number.isFinite(measurementValues.systolic)) {
            measurementValues.systolic = vitalValues.NIBP.systolic;
        }
        if (!Number.isFinite(measurementValues.diastolic)) {
            measurementValues.diastolic = vitalValues.NIBP.diastolic;
        }
        const stopPressure = Math.max(0, measurementValues.diastolic - 20);

        const initialPressure = settings.NIBP.initialPressure;
        const startTime = getSimulationNow();
        nibpMeasurementStartedAt = startTime;

        const totalDuration =
            NIBP_INFLATION_DURATION +
            NIBP_DEFLATION_DURATION;

        let deflationAnimationStarted = false;

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.nibpMeasurementStarted");
        }

        if (bpCuffPressure) {
            bpCuffPressure.style.display = "block";
            bpCuffPressure.classList.remove("nibp-cuff-deflating");
        }

        console.log(
            "NIBP-Messung gestartet. Initialdruck:",
            initialPressure
        );

        if (nibpMeasurementInterval !== null) {
            clearInterval(nibpMeasurementInterval);
        }

        nibpMeasurementInterval = setInterval(() => {

            const elapsed = getSimulationNow() - startTime;

            let cuffPressure = 0;

            // PHASE 1: MANSCHETTE AUFPUMPEN

            if (elapsed < NIBP_INFLATION_DURATION) {

                const progress =
                    elapsed / NIBP_INFLATION_DURATION;

                cuffPressure = Math.round(
                    initialPressure * progress
                );

                if (displayMessage) {
                    displayMessage.textContent = t("monitor.status.nibpInflatingCuff");
                }

                if (bpCuffPressure) {
                    bpCuffPressure.classList.remove(
                        "nibp-cuff-deflating"
                    );
                }
            }

            // PHASE 2: DRUCK ABLASSEN

            else if (elapsed < totalDuration) {

                const deflationElapsed =
                    elapsed - NIBP_INFLATION_DURATION;

                const progress =
                    deflationElapsed / NIBP_DEFLATION_DURATION;

                const basePressure =
                    initialPressure * (1 - progress);

                const fluctuationStrength =
                    3 * (1 - progress);

                const fluctuation =
                    (Math.random() - 0.5) *
                    2 *
                    fluctuationStrength;

                cuffPressure = Math.round(
                    Math.max(
                        0,
                        basePressure + fluctuation
                    )
                );

                if (displayMessage) {
                    displayMessage.textContent = t("monitor.status.nibpMeasurementInProgress");
                }

                if (!deflationAnimationStarted) {
                    if (bpCuffPressure) {
                        bpCuffPressure.classList.add(
                            "nibp-cuff-deflating"
                        );
                    }
                    window.LB15Audio?.startNIBPDeflation();
                    deflationAnimationStarted = true;
                }

                if (cuffPressure <= stopPressure) {
                    finishNIBPMeasurement(cuffPressure, measurementValues);
                    return;
                }
            }

            // PHASE 3: MESSUNG BEENDET

            else {
                finishNIBPMeasurement(cuffPressure, measurementValues);
                return;
            }

            if (bpCuffPressure) {

                bpCuffPressure.textContent = t("monitor.content.cuffPressureValue", {
                    pressure: cuffPressure
                });
            }

        }, 50);
    }

    function stopNIBPMeasurement() {
        if (nibpMeasurementInterval !== null) clearInterval(nibpMeasurementInterval);
        window.LB15Audio?.stopNIBP();
        nibpMeasurementInterval = null;
        nibpMeasurementActive = false;
        nibpMeasurementStartedAt = null;
        if (bpCuffPressure) {
            bpCuffPressure.classList.remove("nibp-cuff-deflating");
            bpCuffPressure.style.display = "none";
            bpCuffPressure.textContent = "";
        }
        if (displayMessage) displayMessage.textContent = t("monitor.status.nibpMeasurementCancelled");
    }


    /* =====================================
       EINSTELLUNG BESTÄTIGEN
    ===================================== */

    function confirmOverlaySelection() {

        const item = overlayItems[overlayIndex];

        if (!item) return;

        if (item.type === "action") {

            startNIBPMeasurement();
            return;
        }

        if (item.type === "readonly") {

            if (displayMessage) {
                displayMessage.textContent = t("monitor.messages.settingValue", {
                    setting: t(item.labelKey),
                    value: getOptionValue(item)
                });
            }

            return;
        }

        if (!overlayEditing) {

            overlayEditing = true;
            renderOverlay();

            return;
        }

        overlayEditing = false;
        renderOverlay();

        if (displayMessage) {
            displayMessage.textContent = t("monitor.messages.settingApplied", {
                setting: t(item.labelKey)
            });
        }
    }


    /* =====================================
       FUNKTIONS-OVERLAY
    ===================================== */

    function showFunctionScreen(screen) {

        [
            cprScreen,
            energyScreen,
            chargingScreen,
            shockScreen,
            nibpFunctionScreen
        ].forEach(element => {

            if (element) {
                element.classList.remove("active");
            }
        });

        if (screen) {
            screen.classList.add("active");
        }

        if (functionOverlay) {
            functionOverlay.classList.add("function-open");
            functionOverlay.setAttribute("aria-hidden", "false");
        }
    }


    function closeFunctionOverlay() {

        if (window.LB15Audio) {
            window.LB15Audio.stopCharging();
            window.LB15Audio.stopChargeReadyAlarm();
        }

        [
            cprScreen,
            energyScreen,
            chargingScreen,
            shockScreen,
            nibpFunctionScreen
        ].forEach(element => {

            if (element) {
                element.classList.remove("active");
            }
        });

        if (functionOverlay) {
            functionOverlay.classList.remove("function-open");
            functionOverlay.setAttribute("aria-hidden", "true");
        }

        stopCharging();
        stopShockHold();

        if (shockCloseTimer !== null) {

            clearTimeout(shockCloseTimer);
            shockCloseTimer = null;
        }

        functionMode = null;
        shockDelivered = false;

        if (chargingBar) {
            chargingBar.style.width = "0%";
        }

        if (chargingStatus) {
            chargingStatus.textContent = t("monitor.status.chargingInProgress");
        }

        if (shockInstruction) {
            shockInstruction.textContent = t("monitor.status.deliverShock");
            shockInstruction.classList.remove("shock-delivered");
        }

        if (shockHint) {
            shockHint.textContent = t("monitor.status.holdTheShockButtonFor1Second");

            shockHint.classList.remove("shock-delivered");
        }
    }


    // =========================================
    // AED – CPR-ANZEIGE AKTUALISIEREN
    // =========================================

    function updateCPRElectrodeDisplay() {

        if (
            !cprElectrodeIcon ||
            !cprElectrodeState ||
            !cprElectrodeInstruction
        ) {
            return;
        }

        cprElectrodeState.classList.remove(
            "electrodes-connected",
            "aed-analysis",
            "aed-shockable",
            "aed-nonshockable"
        );

        if (!defibPadsConnected) {
            cprElectrodeIcon.textContent = "🩹 🫀 🩹";
            cprElectrodeState.textContent = t("monitor.status.connectDefibrillationPads");
            cprElectrodeInstruction.textContent = t("monitor.content.placeThePadsOnThePatientSChest");
            return;
        }

        cprElectrodeIcon.textContent = "🫀 ⚡";
        cprElectrodeState.classList.add("electrodes-connected");

        if (aedAnalysisInProgress) {
            cprElectrodeState.textContent = t("monitor.status.analysisInProgress");
            cprElectrodeState.classList.add("aed-analysis");
            cprElectrodeInstruction.textContent = t("monitor.status.doNotTouchThePatient");
            return;
        }

        if (aedCPRPromptPending) {
            cprElectrodeState.textContent = t("monitor.status.repeatAnalysisRequired");
            cprElectrodeState.classList.add("aed-analysis");
            cprElectrodeInstruction.textContent = t("monitor.status.cprCycleCompleteAnalyzeRhythm");
            return;
        }

        if (aedCPRResumeRequired) {
            cprElectrodeState.textContent = t("monitor.status.shockDelivered");
            cprElectrodeState.classList.add("aed-nonshockable");
            cprElectrodeInstruction.textContent = t("monitor.status.resumeCprImmediately");
            return;
        }

        if (aedLastDecision) {
            if (aedLastDecision.shockable) {
                cprElectrodeState.textContent = t("monitor.status.shockAdvised");
                cprElectrodeState.classList.add("aed-shockable");
            } else {
                cprElectrodeState.textContent = t("monitor.status.noShockAdvised");
                cprElectrodeState.classList.add("aed-nonshockable");
            }

            const rhythmLabelKey = AED_RHYTHM_LABELS[aedLastDecision.rhythm];
            cprElectrodeInstruction.textContent = rhythmLabelKey
            ? t(rhythmLabelKey)
            : aedLastDecision.rhythm;
            return;
        }

        cprElectrodeState.textContent = t("monitor.status.defibrillationPadsConnected");
        cprElectrodeInstruction.textContent = t("monitor.status.readyForAnalysis");
    }


    // =========================================
    // AED – SPRACHAUSGABE
    // =========================================

    let speechOutputPrimed = false;

    // Mobile Browser (insbesondere iOS Safari) initialisieren die
    // Sprach-Engine häufig erst nach einer ersten Nutzerinteraktion.
    function primeSpeechOutput() {
        if (!("speechSynthesis" in window) || speechOutputPrimed) return;
        speechOutputPrimed = true;
        try {
            window.speechSynthesis.getVoices();
            const primer = new SpeechSynthesisUtterance(" ");
            primer.lang = window.TaviqI18n?.locale?.() || "de-DE";
            primer.volume = 0;
            window.speechSynthesis.speak(primer);
        } catch (error) {
            speechOutputPrimed = false;
        }
    }

    document.addEventListener("pointerdown", primeSpeechOutput, { once: true, capture: true });
    document.addEventListener("touchend", primeSpeechOutput, { once: true, capture: true, passive: true });
    document.addEventListener("click", primeSpeechOutput, { once: true, capture: true });

    function announceAED(message) {

        if (!("speechSynthesis" in window)) return;

        const speech = window.speechSynthesis;
        speech.cancel();

        const spokenMessage = t(message);
        const utterance = new SpeechSynthesisUtterance(spokenMessage);
        utterance.lang = window.TaviqI18n?.locale?.() || "de-DE";
        utterance.rate = 0.95;
        utterance.pitch = 1.0;
        utterance.volume = 1.0;

        // Eine Stimme passend zur gewählten Oberfläche bevorzugen.
        const preferredPrefix = utterance.lang.startsWith("en") ? /^en(-|_)/i : /^de(-|_)/i;
        const preferredVoice = speech.getVoices().find(voice => preferredPrefix.test(voice.lang));
        if (preferredVoice) utterance.voice = preferredVoice;

        speech.speak(utterance);
    }


    // =========================================
    // AED – WARNTON
    // =========================================

    function playAEDWarningTone() {
        if (window.LB15Audio?.playStandaloneTone) {
            window.LB15Audio.playStandaloneTone(880, 0.45, 0.08);
        }
    }


    // =========================================
    // AED – ANALYSE STARTEN
    // =========================================

    function startAEDAnalysis() {

        if (!aedModeActive) return;

        if (!defibPadsConnected) {
            playAEDWarningTone();
            announceAED("monitor.content.connectTheDefibrillationPads");

            logHelperAction(
                "monitor.events.aedAnalysisUnavailable",
                { categoryKey: "monitor.eventCategories.aed" }
            );

            updateCPRElectrodeDisplay();

            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.connectPads");
            }
            return;
        }

        if (aedAnalysisInProgress) return;

        // Während der Rhythmusanalyse wird keine CPR-Zeit addiert.
        if (aedCPRCycleStartedAt !== null) {
            stopAEDCPRCycle("monitor.reasons.rhythmAnalysisStarted");
        }
        aedCPRPromptPending = false;

        aedAnalysisInProgress = true;
        aedLastDecision = null;
        aedCPRResumeRequired = false;

        if (analyzeButton) {
            analyzeButton.classList.add("analyze-active");
        }

        updateCPRElectrodeDisplay();

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.aedRhythmAnalysis");
        }

        logHelperAction(
            "monitor.events.aedAnalysisStarted",
            { categoryKey: "monitor.eventCategories.aedAnalysis" }
        );
        playAEDWarningTone();
        announceAED("monitor.messages.analysisInProgressDoNotTouchThePatient");

        aedAnalysisTimeout = setTimeout(() => {

            aedAnalysisTimeout = null;
            aedAnalysisInProgress = false;

            if (analyzeButton) {
                analyzeButton.classList.remove("analyze-active");
            }

            const rhythm = currentAEDRhythm || "NONE";
            const shockable = AED_SHOCKABLE_RHYTHMS.includes(rhythm);

            aedLastDecision = {
                rhythm: rhythm,
                shockable: shockable
            };

            aedAnalysisCount += 1;
            updateAEDCPRStatsDisplay();

            const decision = shockable
                ? "Schock empfohlen"
                : "Kein Schock empfohlen";

            if (displayMessage) {
                displayMessage.textContent = t(
                    shockable ? "monitor.status.shockAdvised" : "monitor.status.noShockAdvised"
                );
            }

            if (shockable) {
                playAEDWarningTone();
                announceAED("monitor.messages.shockAdvisedChargingTo200JoulesDoNotTouchThePatient");

                // AED stellt die Energie automatisch auf 200 Joule.
                const aedEnergyIndex = energyOptions.indexOf(200);
                if (aedEnergyIndex === -1) {
                    console.error("AED: 200 Joule sind in energyOptions nicht vorhanden.");
                    announceAED("monitor.errors.energySelectionFailed");
                    return;
                }

                selectedEnergyIndex = aedEnergyIndex;
                aedShockSequenceActive = true;
                updateEnergyDisplay();

                logHelperAction(
                    "monitor.events.aedShockRecommended",
                    {
                        categoryKey: "monitor.eventCategories.aed",
                        note: "Automatische Energieauswahl: 200 J"
                    }
                );

                // Vorhandenen Ladeablauf wiederverwenden.
                functionMode = "ENERGY";
                startCharging();
            } else {
                aedShockSequenceActive = false;
                announceAED("monitor.content.noShockAdvisedContinueCpr");
                startAEDCPRCycle("Kein Schock empfohlen – CPR fortsetzen");
            }

            updateCPRElectrodeDisplay();

            const rhythmLabelKey = AED_RHYTHM_LABELS[rhythm];
            const rhythmLabel = rhythmLabelKey ? t(rhythmLabelKey) : rhythm;

            logHelperAction(
                "monitor.events.aedAnalysisCompleted",
                {
                    titleParams: {
                        decision: shockable
                            ? "monitor.status.shockAdvised"
                            : "monitor.status.noShockAdvised",
                        rhythm: rhythmLabelKey || rhythm
                    },
                    categoryKey: "monitor.eventCategories.aedAnalysis",
                    note: "Analyse Nr. " + aedAnalysisCount +
                        "; Rhythmus: " + rhythm +
                        "; Entscheidung: " + decision
                }
            );

        }, AED_ANALYSIS_DURATION);
    }


    function openCPROverlay(view = "CPR") {

        closeOverlaySilently();
        functionMode = "CPR";
        setCPRWindowView(view);
        aedModeActive = true;

        if (!aedCPRFirstActivationLogged) {
            aedCPRFirstActivationLogged = true;
            logHelperAction(
                "monitor.events.cprModeActivated",
                { categoryKey: "monitor.eventCategories.aedCpr" }
            );
        }

        createAEDCPRStatsPanel();
        updateAEDCPRStatsDisplay();
        updateCPRElectrodeDisplay();
        showFunctionScreen(cprScreen);
    }


    /* =====================================
       ENERGIEAUSWAHL
    ===================================== */

    function openEnergyOverlay() {

        closeOverlaySilently();

        functionMode = "ENERGY";

        updateEnergyDisplay();

        showFunctionScreen(energyScreen);
    }


    function updateEnergyDisplay() {

        const energy = energyOptions[selectedEnergyIndex];

        if (energyValue) {
            energyValue.textContent = energy;
        }
    }


    function changeEnergy(direction) {

        if (functionMode !== "ENERGY") return;

        selectedEnergyIndex = Math.max(
            0,
            Math.min(
                energyOptions.length - 1,
                selectedEnergyIndex + direction
            )
        );

        updateEnergyDisplay();

        if (displayMessage) {
            displayMessage.textContent = t("monitor.messages.energySelected", {
                energy: energyOptions[selectedEnergyIndex]
            });
        }
    }


    /* =====================================
       DEFIBRILLATOR: LADEVORGANG
    ===================================== */

    function startCharging() {

        if (functionMode !== "ENERGY") return;

        stopCharging();

        if (window.LB15Audio) {
            window.LB15Audio.stopChargeReadyAlarm();
        }

        functionMode = "CHARGING";

        const energy = energyOptions[selectedEnergyIndex];

        if (chargingEnergyValue) {
            chargingEnergyValue.textContent = energy;
        }

        if (chargingBar) {
            chargingBar.style.width = "0%";
        }

        if (chargingStatus) {
            chargingStatus.textContent = t("monitor.status.chargingInProgress");
        }

        showFunctionScreen(chargingScreen);

        chargingDuration = (energy / 300) * 5000;
        chargingStartTime = getSimulationNow();

        if (window.LB15Audio) {
            window.LB15Audio.startCharging(chargingDuration);
        }

        chargingInterval = setInterval(function () {

            if (functionMode !== "CHARGING") {
                stopCharging();
                return;
            }

            const elapsed =
                getSimulationNow() - chargingStartTime;

            const progress = Math.min(
                100,
                (elapsed / chargingDuration) * 100
            );

            if (chargingBar) {
                chargingBar.style.width = progress + "%";
            }

            if (progress >= 100) {

                stopCharging();

                if (chargingStatus) {
                    chargingStatus.textContent = t("monitor.status.chargingComplete");
                }

                if (window.LB15Audio) {
                    window.LB15Audio.playChargeComplete();
                }

                setTimeout(function () {

                    if (functionMode !== "CHARGING") return;

                    openShockReadyScreen();

                }, 300);
            }

        }, 30);
    }


    function stopCharging() {

        if (chargingInterval !== null) {

            clearInterval(chargingInterval);
            chargingInterval = null;
        }

        if (window.LB15Audio) {
            window.LB15Audio.stopCharging();
        }
    }


    /* =====================================
       DEFIBRILLATOR: SCHOCK BEREIT
    ===================================== */

    function openShockReadyScreen() {

        functionMode = "SHOCK_READY";

        shockDelivered = false;

        if (shockInstruction) {
            shockInstruction.textContent = aedShockSequenceActive
                ? t("monitor.status.doNotTouchThePatientDeliverShock")
                : t("monitor.status.deliverShock");
            shockInstruction.classList.remove("shock-delivered");
        }

        if (shockHint) {
            shockHint.textContent = aedShockSequenceActive
                ? t("monitor.status.allPersonsStandClearHoldTheShockButtonFor1Second")
                : t("monitor.status.holdTheShockButtonFor1Second");

            shockHint.classList.remove("shock-delivered");
        }

        showFunctionScreen(shockScreen);

        if (aedShockSequenceActive) {
            announceAED("monitor.messages.chargingCompleteDoNotTouchThePatientPressAndHoldTheShockButton");
        }

        if (window.LB15Audio) {
            window.LB15Audio.startChargeReadyAlarm();
        }
    }


    /* =====================================
       DEFIBRILLATOR: SCHOCKTASTE HALTEN
    ===================================== */

    function startShockHold() {

        if (functionMode !== "SHOCK_READY") return;

        if (shockHoldStarted || shockDelivered) return;

        shockHoldStarted = true;

        shockHoldTimer = setTimeout(function () {

            if (!shockHoldStarted) return;

            deliverShock();

        }, 1000);
    }


    function stopShockHold() {

        shockHoldStarted = false;

        if (shockHoldTimer !== null) {

            clearTimeout(shockHoldTimer);
            shockHoldTimer = null;
        }
    }


    /* =====================================
       DEFIBRILLATOR: SCHOCK ABGEGEBEN
    ===================================== */

    function deliverShock() {

        if (functionMode !== "SHOCK_READY") return;

        stopShockHold();

        if (window.LB15Audio) {
            window.LB15Audio.stopChargeReadyAlarm();
        }

        shockDelivered = true;
        functionMode = "SHOCK_DELIVERED";
            if (typeof window.startLB15ShockAnimation === "function") {

        window.startLB15ShockAnimation({
            energy: energyOptions[selectedEnergyIndex]
        });

    }
        const wasAEDShock = aedShockSequenceActive;
        logHelperAction(
            wasAEDShock
                ? "monitor.events.aedShockDelivered"
                : "monitor.events.shockDelivered",
            {
                titleParams: wasAEDShock ? { number: aedShockCount + 1 } : {},
                categoryKey: "monitor.eventCategories.defibrillation",
                note: energyOptions[selectedEnergyIndex] + " Joule"
            }
        );

        if (wasAEDShock) {
            aedShockCount += 1;
            updateAEDCPRStatsDisplay();
        }

        if (shockInstruction) {
            shockInstruction.textContent = t("monitor.status.shockDelivered");
            shockInstruction.classList.add("shock-delivered");
        }

        if (shockHint) {
            shockHint.textContent = t("monitor.status.shockDeliveredSuccessfully");

            shockHint.classList.add("shock-delivered");
        }

        if (aedShockSequenceActive) {
            aedShockSequenceActive = false;
            aedLastDecision = null;
            aedCPRResumeRequired = true;

            // CPR-Zeit beginnt unmittelbar nach der Schockabgabe.
            startAEDCPRCycle("Schock abgegeben – CPR sofort fortsetzen");

            announceAED("monitor.messages.shockDeliveredResumeCprImmediately");

            shockCloseTimer = setTimeout(function () {
                shockCloseTimer = null;
                shockDelivered = false;
                functionMode = "CPR";
                setCPRWindowView("CPR");
                updateCPRElectrodeDisplay();
                showFunctionScreen(cprScreen);
            }, 2500);
        } else {
            shockCloseTimer = setTimeout(function () {
                closeFunctionOverlay();
            }, 5000);
        }
    }


    /* =====================================
       DREHRAD-BEDIENUNG
    ===================================== */

    let isDragging = false;
    let pointerMoved = false;

    let lastAngle = 0;
    let accumulatedAngle = 0;

    let pointerStartX = 0;
    let pointerStartY = 0;

    let dialRotation = 0;

    const rotationThreshold = 30;
    const movementThreshold = 8;


    function getPointerAngle(event) {

        if (!dial) return 0;

        const rect = dial.getBoundingClientRect();

        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;

        return Math.atan2(
            event.clientY - centerY,
            event.clientX - centerX
        ) * (180 / Math.PI);
    }


    function turnDialInActiveMode(direction) {

        if (functionMode === "ENERGY") {
            changeEnergy(direction);
            return;
        }
        if (functionMode === "CPR" && pacerViewActive) {
            adjustPacerDraft(direction);
            return;
        }
        if (functionMode !== null) {
            return;
        }

        if (overlayOpen) {

            if (overlayEditing) {
                changeOverlayValue(direction);
            } else {
                moveOverlaySelection(direction);
            }

            return;
        }

        turnDial(direction);
    }


    function rotateDial(angle) {

        dialRotation += angle;

        if (dial) {
            dial.style.transform =
                `rotate(${dialRotation}deg)`;
        }

        accumulatedAngle += angle;

        while (accumulatedAngle >= rotationThreshold) {

            turnDialInActiveMode(1);
            accumulatedAngle -= rotationThreshold;
        }

        while (accumulatedAngle <= -rotationThreshold) {

            turnDialInActiveMode(-1);
            accumulatedAngle += rotationThreshold;
        }
    }


    /* =====================================
       DREHRAD BESTÄTIGEN
    ===================================== */

    function confirmSelection() {

        if (functionMode === "CPR" && pacerViewActive) {
            confirmPacerDraft();
            return;
        }
        if (functionMode !== null) {
            return;
        }

        if (overlayOpen) {

            confirmOverlaySelection();
            return;
        }

        if (selectedIndex < waveforms.length) {

            if (!isWaveformVisible(selectedIndex)) return;

            const curveIndex = selectedIndex;

            confirmedCurve = curveIndex;
            updateSelection();

            if (curveIndex === 0) {

                openOverlay("ECG");

            } else if (displayMessage) {

                displayMessage.textContent = t("monitor.messages.waveformConfirmed", {
                    waveform: t(curveNames[curveIndex])
                });
            }

            return;
        }

        const vitalIndex =
            selectedIndex - waveforms.length;

        const box = vitalBoxes[vitalIndex];

        if (!box || !isVitalVisible(vitalIndex)) return;

        const vital = box.dataset.vital;

        selectedVital = vital;

        openOverlay(vital);
    }


    /* =====================================
       POINTER-STEUERUNG DES DREHRADS
    ===================================== */

    function stopDial() {

        if (!isDragging) return;

        isDragging = false;

        if (dial) {
            dial.classList.remove("dial-dragging");
        }

        if (!pointerMoved) {
            confirmSelection();
        }

        accumulatedAngle = 0;
    }


    if (dial) {

        dial.addEventListener("pointerdown", function (event) {

            event.preventDefault();

            isDragging = true;
            pointerMoved = false;

            pointerStartX = event.clientX;
            pointerStartY = event.clientY;

            lastAngle = getPointerAngle(event);
            accumulatedAngle = 0;

            dial.classList.add("dial-dragging");

            dial.setPointerCapture(event.pointerId);
        });


        dial.addEventListener("pointermove", function (event) {

            if (!isDragging) return;

            const distanceX =
                event.clientX - pointerStartX;

            const distanceY =
                event.clientY - pointerStartY;

            const distance = Math.sqrt(
                distanceX * distanceX +
                distanceY * distanceY
            );

            if (distance > movementThreshold) {
                pointerMoved = true;
            }

            if (!pointerMoved) return;

            event.preventDefault();

            const currentAngle = getPointerAngle(event);

            let difference = currentAngle - lastAngle;

            if (difference > 180) difference -= 360;
            if (difference < -180) difference += 360;

            rotateDial(difference);

            lastAngle = currentAngle;
        });


        dial.addEventListener("pointerup", stopDial);
        dial.addEventListener("pointercancel", stopDial);
        dial.addEventListener("lostpointercapture", stopDial);
    }


    /* =====================================
       VITALWERTE PER MAUS AUSWÄHLEN
    ===================================== */

    vitalBoxes.forEach(box => {

        box.addEventListener("click", function () {

            if (functionMode !== null || overlayOpen) return;

            const vital = this.dataset.vital;

            if (!isVitalVisible(vitalBoxes.indexOf(this))) return;

            selectedIndex =
                waveforms.length +
                vitalBoxes.indexOf(this);

            selectedVital = vital;

            updateSelection();
        });


        box.addEventListener("keydown", function (event) {

            if (event.key === "Enter" || event.key === " ") {

                event.preventDefault();

                if (functionMode !== null || overlayOpen) return;

                const index = vitalBoxes.indexOf(this);

                if (!isVitalVisible(index)) return;

                const vital = this.dataset.vital;

                selectedIndex =
                    waveforms.length + index;

                selectedVital = vital;

                updateSelection();
                openOverlay(vital);
            }
        });
    });


    /* =====================================
       KURVEN PER MAUS AUSWÄHLEN
    ===================================== */

    waveforms.forEach((waveform, index) => {

        waveform.addEventListener("click", function () {

            if (functionMode !== null || overlayOpen) return;

            if (!isWaveformVisible(index)) return;

            selectedIndex = index;
            updateSelection();
        });
    });

        /* =====================================
       12-KANAL-EKG: AUFZEICHNUNG, DRUCK UND ARCHIV
    ===================================== */

    const ECG_RECORDING_DURATION = 20;

    const ECG_LEADS = [
        "I", "II", "III",
        "aVR", "aVL", "aVF",
        "V1", "V2", "V3",
        "V4", "V5", "V6",
        "II-long"
    ];

    let ecgRecordingActive = false;
    let ecgRecordingInterval = null;
    let ecgRecordingEnd = null;

    let ecgRecords = [];
    let latestECGRecord = null;
    let selectedECGRecord = null;

    let ecgRecordingOverlay = null;
    let ecgPaperOverlay = null;
    let ecgArchiveOverlay = null;


    /* =====================================
       EKG-OVERLAYS ERZEUGEN
    ===================================== */

    function createECGOverlays() {

        if (!lb15Device) {
            console.error("Taviq LB15-Gerät für EKG-Overlays nicht gefunden.");
            return;
        }

        // Grundlegende Positionierung des Geräts sicherstellen.
        if (getComputedStyle(lb15Device).position === "static") {
            lb15Device.style.position = "relative";
        }

        /* AUFZEICHNUNGS-OVERLAY */

               /* AUFZEICHNUNGS-OVERLAY */

        ecgRecordingOverlay = document.createElement("div");
        ecgRecordingOverlay.id = "ecg-recording-overlay";

        // Das Overlay direkt am Display ausrichten.
        if (display && getComputedStyle(display).position === "static") {
            display.style.position = "relative";
        }

        Object.assign(ecgRecordingOverlay.style, {
            position: "absolute",
            left: "3px",
            right: "3px",
            bottom: "3px",
            width: "auto",
            boxSizing: "border-box",
            padding: "5px 9px 4px",
            background: "#555d60",
            border: "1px solid #929b9e",
            borderRadius: "3px",
            color: "#ffffff",
            zIndex: "150",
            display: "none",
            textAlign: "left",
            boxShadow: "0 2px 8px rgba(0,0,0,0.45)",
            fontFamily: "Arial, sans-serif"
        });

        ecgRecordingOverlay.innerHTML = `
            <div style="
                display:flex;
                align-items:center;
                justify-content:space-between;
                gap:10px;
            ">
                <div style="
                    font-size:10px;
                    font-weight:bold;
                    letter-spacing:0.7px;
                    color:#ffffff;
                ">
                    ${t("monitor.status.twelveLeadEcg")}
                </div>

                <div id="ecg-recording-countdown" style="
                    font-size:13px;
                    font-weight:bold;
                    color:#ffffff;
                    font-variant-numeric:tabular-nums;
                    white-space:nowrap;
                ">
                    20 s
                </div>
            </div>

            <div id="ecg-recording-text" style="
                font-size:9px;
                margin-top:3px;
                color:#e0e5e6;
            ">
                ${t("monitor.content.pleaseRemainStillEcgIsBeingRecorded")}
            </div>

            <div style="
                width:100%;
                height:3px;
                background:#343b3e;
                overflow:hidden;
                margin-top:5px;
            ">
                <div id="ecg-recording-progress" style="
                    width:0%;
                    height:100%;
                    background:#35c9a1;
                    transition:width 0.2s linear;
                "></div>
            </div>
        `;

        // Anders als Papier und Archiv liegt die Aufzeichnungsanzeige
        // direkt innerhalb des Monitor-Displays.
        display.appendChild(ecgRecordingOverlay);


        /* PAPIER-OVERLAY */

        ecgPaperOverlay = document.createElement("div");
        ecgPaperOverlay.id = "ecg-paper-overlay";

        Object.assign(ecgPaperOverlay.style, {
            position: "absolute",
            inset: "0",
            zIndex: "180",
            display: "none",
            overflow: "hidden",
            pointerEvents: "none"
        });

        ecgPaperOverlay.innerHTML = `
            <div id="ecg-paper-sheet" style="
                position:absolute;
                left:50%;
                top:50%;
                width:92%;
                max-height:94%;
                overflow-y:auto;
                transform:translate(-50%, 120%);
                background:#fffdf8;
                color:#202020;
                padding:16px;
                box-sizing:border-box;
                box-shadow:0 5px 30px rgba(0,0,0,0.65);
                border:1px solid #c7c1b8;
                pointer-events:auto;
                font-family:Arial,sans-serif;
            ">

                <div style="
                    display:flex;
                    justify-content:space-between;
                    align-items:center;
                    border-bottom:1px solid #aaa;
                    padding-bottom:8px;
                    margin-bottom:10px;
                    gap:10px;
                ">
                    <div>
                        <div style="
                            font-size:17px;
                            font-weight:bold;
                            letter-spacing:1px;
                        ">${t("monitor.status.twelveLeadEcg")}</div>

                        <div id="ecg-paper-date" style="
                            font-size:10px;
                            color:#555;
                            margin-top:3px;
                        "></div>
                    </div>

                    <button id="ecg-paper-close" type="button" aria-label="${t("monitor.accessibility.closePrintout")}" style="
                        flex:none;
                        width:30px;
                        height:30px;
                        border:0;
                        border-radius:4px;
                        background:#b83232;
                        color:white;
                        font-size:21px;
                        line-height:1;
                        cursor:pointer;
                    ">×</button>
                </div>

                <div id="ecg-paper-vitals" style="
                    display:flex;
                    flex-wrap:wrap;
                    gap:12px;
                    font-size:10px;
                    margin-bottom:10px;
                    padding-bottom:8px;
                    border-bottom:1px solid #bbb;
                "></div>

                <div id="ecg-paper-leads"></div>

                <div style="
                    display:flex;
                    justify-content:space-between;
                    gap:10px;
                    border-top:1px solid #aaa;
                    margin-top:10px;
                    padding-top:7px;
                    font-size:9px;
                    color:#555;
                ">
                    <span>25 mm/s</span>
                    <span>10 mm/mV</span>
                    <span>${t("monitor.content.simulationNotDiagnosticEcg")}</span>
                </div>
            </div>
        `;

        lb15Device.appendChild(ecgPaperOverlay);


        /* ARCHIV-OVERLAY */

        ecgArchiveOverlay = document.createElement("div");
        ecgArchiveOverlay.id = "ecg-archive-overlay";

        Object.assign(ecgArchiveOverlay.style, {
            position: "absolute",
            inset: "0",
            zIndex: "190",
            display: "none",
            alignItems: "center",
            justifyContent: "center",
            padding: "15px",
            boxSizing: "border-box",
            background: "rgba(0,0,0,0.78)",
            color: "#fff",
            fontFamily: "Arial,sans-serif"
        });

        ecgArchiveOverlay.innerHTML = `
            <div style="
                width:min(520px, 100%);
                max-height:90%;
                display:flex;
                flex-direction:column;
                background:#172127;
                border:1px solid #53636c;
                border-radius:7px;
                box-shadow:0 8px 30px rgba(0,0,0,0.6);
                overflow:hidden;
            ">
                <div style="
                    display:flex;
                    justify-content:space-between;
                    align-items:center;
                    padding:13px 16px;
                    border-bottom:1px solid #53636c;
                ">
                    <strong style="letter-spacing:1px;">${t("monitor.status.ecgArchive")}</strong>

                    <button id="ecg-archive-close" type="button" aria-label="${t("monitor.accessibility.closeArchive")}" style="
                        width:29px;
                        height:29px;
                        border:0;
                        border-radius:4px;
                        background:#b83232;
                        color:white;
                        font-size:21px;
                        cursor:pointer;
                    ">×</button>
                </div>

                <div id="ecg-archive-list" style="
                    padding:12px;
                    overflow-y:auto;
                "></div>
            </div>
        `;

        lb15Device.appendChild(ecgArchiveOverlay);


        /* SCHLIESSEN-BUTTONS */

        document.getElementById("ecg-paper-close")
            ?.addEventListener("click", closeECGPaper);

        document.getElementById("ecg-archive-close")
            ?.addEventListener("click", closeECGArchive);
    }


    /* =====================================
       SYNTHETISCHES EKG ERZEUGEN
    ===================================== */

    function gaussian(x, center, width) {

        const distance = (x - center) / width;

        return Math.exp(-0.5 * distance * distance);
    }


    function createECGPath(heartRate, amplitude, polarity = 1, duration = 2.5) {

        const width = 600;
        const height = 70;
        const baseline = 36;

        const safeHeartRate = Math.max(
            20,
            Math.min(250, Number(heartRate) || 73)
        );

        const cycleLength = 60 / safeHeartRate;
        const samples = 600;

        let path = "";

        for (let i = 0; i <= samples; i++) {

            const time = (i / samples) * duration;

            const phase =
                ((time + 0.12) % cycleLength) / cycleLength;

            // Vereinfachte P-QRS-T-Morphologie.
            const pWave =
                0.12 * gaussian(phase, 0.18, 0.035);

            const qWave =
                -0.16 * gaussian(phase, 0.37, 0.012);

            const rWave =
                1.00 * gaussian(phase, 0.40, 0.014);

            const sWave =
                -0.28 * gaussian(phase, 0.435, 0.018);

            const tWave =
                0.30 * gaussian(phase, 0.68, 0.075);

            const signal =
                (pWave + qWave + rWave + sWave + tWave) *
                amplitude *
                polarity;

            // Dezente Grundlinienbewegung.
            const baselineWander =
                Math.sin(time * 2 * Math.PI * 0.25) * 0.5;

            const y = Math.max(
                3,
                Math.min(
                    height - 3,
                    baseline - signal * 23 - baselineWander
                )
            );

            const x = (i / samples) * width;

            path +=
                (i === 0 ? "M" : "L") +
                x.toFixed(1) + " " +
                y.toFixed(1) + " ";
        }

        return path.trim();
    }


    function generateECGLeadPaths(heartRate) {

    const leadSettings = {

        // Extremitätenableitungen
        "I":       { amplitude: 0.75, polarity: 1 },
        "II":      { amplitude: 1.00, polarity: 1 },
        "III":     { amplitude: 0.65, polarity: 1 },
        "aVR":     { amplitude: 0.75, polarity: -1 },
        "aVL":     { amplitude: 0.45, polarity: 1 },
        "aVF":     { amplitude: 0.80, polarity: 1 },

        // Brustwandableitungen
        "V1":      { amplitude: 0.55, polarity: -1 },
        "V2":      { amplitude: 0.75, polarity: -1 },
        "V3":      { amplitude: 0.90, polarity: 1 },
        "V4":      { amplitude: 1.10, polarity: 1 },
        "V5":      { amplitude: 0.95, polarity: 1 },
        "V6":      { amplitude: 0.80, polarity: 1 },

        // Langer Rhythmusstreifen
        "II-long": {
            amplitude: 1.00,
            polarity: 1,
            duration: 10
        }
    };

    const paths = {};

    Object.entries(leadSettings).forEach(([lead, settings]) => {

        // Im 6-Kanal-Modus keine Brustwandableitungen erzeugen.
        if (
            currentECGMode === 6 &&
            lead.startsWith("V")
        ) {
            return;
        }

        paths[lead] = createECGPath(
            heartRate,
            settings.amplitude,
            settings.polarity,
            settings.duration || 2.5
        );
    });

    return paths;
}


    /* =====================================
       EKG-AUFZEICHNUNG: OVERLAY ANZEIGEN
    ===================================== */

    function updateECGRecordingDisplay(remaining) {

        const countdown = document.getElementById(
            "ecg-recording-countdown"
        );

        const progress = document.getElementById(
            "ecg-recording-progress"
        );

        const text = document.getElementById(
            "ecg-recording-text"
        );

        if (countdown) {
            countdown.textContent = remaining + " s";
        }

        if (progress) {

            const completed =
                ((ECG_RECORDING_DURATION - remaining) /
                ECG_RECORDING_DURATION) * 100;

            progress.style.width =
                Math.max(0, Math.min(100, completed)) + "%";
        }

        if (text) {
            text.textContent = t("monitor.content.pleaseRemainStillEcgIsBeingRecorded");
        }
    }


    /* =====================================
       EKG-AUFZEICHNUNG STARTEN
    ===================================== */

    function startECGRecording() {

        if (!monitorIsOn) return;

            // =====================================
    // PRÜFEN, OB EKG-KURVE SICHTBAR IST
    // =====================================

    if (curveVisibility.ecg !== true) {

    showAlarmNotice("monitor.status.ecgWaveformNotVisibleRecordingNotPossible");

    return;
}


        if (functionMode !== null || overlayOpen) {

            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.ecgRecordingNotPossible");
            }

            return;
        }

        if (ecgRecordingActive) {

            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.ecgRecordingAlreadyInProgress");
            }

            return;
        }

        if (!monitorSocket || !monitorSocket.connected) {
            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.connectingPreparingEcg");
            }
            if (monitorSocket) {
                ecgStartPending = true;
                monitorSocket.connect();
            }
            return;
        }

        if (!ecgRecordingOverlay) {
            createECGOverlays();
        }

        if (!ecgRecordingOverlay) return;

        closeECGPaper();
        closeECGArchive();

        ecgRecordingActive = true;

        ecgRecordingEnd =
            getSimulationNow() + ECG_RECORDING_DURATION * 1000;

        ecgRecordingOverlay.style.display = "block";

        if (displayMessage) {
            displayMessage.textContent = t("monitor.messages.ecgRecordingStarted", {
                leadCount: currentECGMode
            });
        }

        function updateCountdown() {

            const remaining = Math.max(
                0,
                Math.ceil(
                    (ecgRecordingEnd - getSimulationNow()) / 1000
                )
            );

            updateECGRecordingDisplay(remaining);

            if (remaining <= 0) {

                clearInterval(ecgRecordingInterval);
                ecgRecordingInterval = null;

                finishECGRecording();
            }
        }

        updateCountdown();

        ecgRecordingInterval = setInterval(
            updateCountdown,
            200
        );
    }


    /* =====================================
       EKG-AUFZEICHNUNG ABBRECHEN
    ===================================== */

    function stopECGRecording() {

        ecgRecordingActive = false;
        ecgRecordingEnd = null;

        if (ecgRecordingInterval !== null) {

            clearInterval(ecgRecordingInterval);
            ecgRecordingInterval = null;
        }

        if (ecgRecordingOverlay) {
            ecgRecordingOverlay.style.display = "none";
        }
    }


    /* =====================================
       EKG-AUFZEICHNUNG ABSCHLIESSEN
    ===================================== */

    function finishECGRecording() {

        if (!ecgRecordingActive) return;

        ecgRecordingActive = false;
        ecgRecordingEnd = null;

        if (ecgRecordingOverlay) {
            ecgRecordingOverlay.style.display = "none";
        }

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.ecgRecordedSavingData");
        }

        const recordPayload = {
            vitals: {
                hr: Math.round(vitalValues.HR),
                spo2: Math.round(vitalValues.SpO2),
                co2: Math.round(vitalValues.CO2),
                af: Math.round(vitalValues.AF),
                systolic: Math.round(pendingNIBPValues.systolic),
                diastolic: Math.round(pendingNIBPValues.diastolic)
            },

            // EKG-Pfade aus der tatsächlichen Monitor-Simulation beziehen.
lead_paths: (
    typeof window.getLB15ECGRecordLeadPaths === "function"
        ? window.getLB15ECGRecordLeadPaths({
            mode: currentECGMode
        })
        : null
) || generateECGLeadPaths(vitalValues.HR)
        };

        if (!monitorSocket || !monitorSocket.connected) {
            // Mobile Browser wechseln beim Energiesparen/Tabwechsel teils kurz
            // offline. Den fertigen Snapshot puffern und nach Reconnect senden.
            pendingECGSavePayload = recordPayload;
            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.connectionLostEcgWillBeSavedAfterReconnection");
            }
            if (monitorSocket) monitorSocket.connect();
            return;
        }

        saveECGRecordPayload(recordPayload);
    }

    function saveECGRecordPayload(recordPayload) {
        if (!monitorSocket?.connected) {
            pendingECGSavePayload = recordPayload;
            if (monitorSocket) monitorSocket.connect();
            return;
        }

        // Socket.IO-ACK mit Timeout: auf Mobilgeräten kann eine Verbindung
        // als verbunden erscheinen, obwohl der ACK den Browser nicht erreicht.
        const handleSaveResult = function (ackError, response) {
            if (ackError || !response || !response.success || !response.record) {
                const reason = ackError
                    ? t("monitor.content.noServerResponseWithin12Seconds")
                    : t("monitor.content.theServerDidNotConfirmTheSaveOperation");

                console.error("EKG-Speicherung fehlgeschlagen:", {
                    reason,
                    ackError: ackError || null,
                    response: response || null,
                    socketConnected: Boolean(monitorSocket && monitorSocket.connected),
                    transport: monitorSocket && monitorSocket.io &&
                        monitorSocket.io.engine ? monitorSocket.io.engine.transport.name : "unbekannt"
                });

                if (displayMessage) {
                    displayMessage.textContent = t("monitor.messages.ecgNotSavedReason", { reason });
                }
                return;
            }

            latestECGRecord = response.record;
            selectedECGRecord = response.record;

            if (!ecgRecords.some(record => record.id === response.record.id)) {
                ecgRecords.push(response.record);
            }

            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.twelveLeadEcgRecordedAndSaved");
            }

            console.log("EKG-Aufzeichnung gespeichert:", response.record.id);
        };

        if (typeof monitorSocket.timeout === "function") {
            monitorSocket.timeout(12000).emit(
                "ecg_record_save",
                recordPayload,
                handleSaveResult
            );
        } else {
            monitorSocket.emit("ecg_record_save", recordPayload, function (response) {
                handleSaveResult(null, response);
            });
        }
    }


    /* =====================================
       EKG-HISTORIE ÜBERNEHMEN
    ===================================== */

    function updateECGHistory(records) {

        if (!Array.isArray(records)) return;

        ecgRecords = records.slice().sort(
            (a, b) =>
                new Date(b.created_at) - new Date(a.created_at)
        );

        if (ecgRecords.length > 0) {
            latestECGRecord = ecgRecords[0];
        } else {
            latestECGRecord = null;
        }

        console.log(
            "EKG-Archiv aktualisiert:",
            ecgRecords.length,
            "Aufzeichnungen"
        );
    }


    /* =====================================
       EKG-PAPIER: SVG-KURVE ERZEUGEN
    ===================================== */

    function createECGLeadSVG(leadName, path, longStrip = false) {

        const width = 600;
        const height = longStrip ? 85 : 75;

        const svg = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "svg"
        );

        svg.setAttribute(
            "viewBox",
            `0 0 ${width} ${height}`
        );

        svg.setAttribute("preserveAspectRatio", "none");

        svg.style.width = "100%";
        svg.style.height = longStrip ? "75px" : "62px";
        svg.style.display = "block";

        const defs = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "defs"
        );

        const pattern = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "pattern"
        );

        pattern.setAttribute("id", "ecg-small-grid-" + leadName.replace(/[^a-z0-9]/gi, ""));
        pattern.setAttribute("width", "5");
        pattern.setAttribute("height", "5");
        pattern.setAttribute("patternUnits", "userSpaceOnUse");

        const smallGrid = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "path"
        );

        smallGrid.setAttribute(
            "d",
            "M 5 0 L 0 0 0 5"
        );

        smallGrid.setAttribute("fill", "none");
        smallGrid.setAttribute("stroke", "#f3caca");
        smallGrid.setAttribute("stroke-width", "0.45");

        pattern.appendChild(smallGrid);

        const largePattern = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "pattern"
        );

        largePattern.setAttribute(
            "id",
            "ecg-large-grid-" + leadName.replace(/[^a-z0-9]/gi, "")
        );

        largePattern.setAttribute("width", "25");
        largePattern.setAttribute("height", "25");
        largePattern.setAttribute("patternUnits", "userSpaceOnUse");

        const largeGrid = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "rect"
        );

        largeGrid.setAttribute("width", "25");
        largeGrid.setAttribute("height", "25");
        largeGrid.setAttribute("fill", "url(#ecg-small-grid-" + leadName.replace(/[^a-z0-9]/gi, "") + ")");
        largeGrid.setAttribute("stroke", "#df9f9f");
        largeGrid.setAttribute("stroke-width", "0.65");

        largePattern.appendChild(largeGrid);

        defs.appendChild(pattern);
        defs.appendChild(largePattern);
        svg.appendChild(defs);

        const background = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "rect"
        );

        background.setAttribute("width", width);
        background.setAttribute("height", height);
        background.setAttribute(
            "fill",
            "url(#ecg-large-grid-" + leadName.replace(/[^a-z0-9]/gi, "") + ")"
        );

        svg.appendChild(background);

        const curve = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "path"
        );

        curve.setAttribute("d", path || "");
        curve.setAttribute("fill", "none");
        curve.setAttribute("stroke", "#172b31");
        curve.setAttribute("stroke-width", "1.5");
        curve.setAttribute("stroke-linejoin", "round");
        curve.setAttribute("stroke-linecap", "round");

        svg.appendChild(curve);

        return svg;
    }


    /* =====================================
       EKG-PAPIER: AUSDRUCK DARSTELLEN
    ===================================== */

    function renderECGPaper(record) {

        if (!record || !record.lead_paths) return;

        if (!ecgPaperOverlay) {
            createECGOverlays();
        }

        const sheet = document.getElementById(
            "ecg-paper-sheet"
        );

        const dateElement = document.getElementById(
            "ecg-paper-date"
        );

        const vitalsElement = document.getElementById(
            "ecg-paper-vitals"
        );

        const leadsElement = document.getElementById(
            "ecg-paper-leads"
        );

        if (
            !sheet ||
            !dateElement ||
            !vitalsElement ||
            !leadsElement
        ) {
            return;
        }

        const date = new Date(record.created_at);

        dateElement.textContent =
            t("monitor.content.recordingAt") + ": " +
            date.toLocaleDateString((window.TaviqI18n?.locale?.() || "de-DE")) +
            " – " +
            date.toLocaleTimeString((window.TaviqI18n?.locale?.() || "de-DE"));


        const vitals = record.vitals || {};

        vitalsElement.innerHTML = `
            <span><strong>${t("monitor.content.heartRate")}:</strong> ${vitals.hr ?? "--"} bpm</span>
            <span><strong>${t("monitor.content.spo2")}:</strong> ${vitals.spo2 ?? "--"} %</span>
            <span><strong>${t("monitor.content.respiratoryRate")}:</strong> ${vitals.af ?? "--"} /min</span>
            <span><strong>${t("monitor.content.etco2")}:</strong> ${vitals.co2 ?? "--"} mmHg</span>
            <span><strong>${t("monitor.status.nibp")}:</strong> ${vitals.systolic ?? "--"}/${vitals.diastolic ?? "--"} mmHg</span>
        `;

        leadsElement.innerHTML = "";

        // Vorhandene Ableitungen anhand der gespeicherten
// Aufzeichnung bestimmen.
const hasChestLeads = [
    "V1", "V2", "V3", "V4", "V5", "V6"
].some(lead => Boolean(record.lead_paths[lead]));

const leadRows = hasChestLeads

    // 12-Kanal-EKG
    ? [
        ["I", "aVR", "V1", "V4"],
        ["II", "aVL", "V2", "V5"],
        ["III", "aVF", "V3", "V6"]
    ]

    // 6-Kanal-EKG
    : [
        ["I", "II", "III"],
        ["aVR", "aVL", "aVF"]
    ];

        leadRows.forEach(row => {

            const rowElement = document.createElement("div");

            rowElement.style.display = "grid";
            rowElement.style.gridTemplateColumns =
    `repeat(${row.length}, minmax(0, 1fr))`;
            rowElement.style.gap = "3px";
            rowElement.style.marginBottom = "5px";

            row.forEach(lead => {

                const cell = document.createElement("div");

                cell.style.minWidth = "0";

                const label = document.createElement("div");

                label.textContent = lead;
                label.style.fontSize = "10px";
                label.style.fontWeight = "bold";
                label.style.marginBottom = "1px";

                cell.appendChild(label);

                cell.appendChild(
                    createECGLeadSVG(
                        lead,
                        record.lead_paths[lead]
                    )
                );

                rowElement.appendChild(cell);
            });

            leadsElement.appendChild(rowElement);
        });


        // Langer Rhythmusstreifen II
        const longLabel = document.createElement("div");

        longLabel.textContent = t("monitor.content.iiRhythmStrip");
        longLabel.style.fontSize = "10px";
        longLabel.style.fontWeight = "bold";
        longLabel.style.marginTop = "7px";

        leadsElement.appendChild(longLabel);

        leadsElement.appendChild(
            createECGLeadSVG(
                "II-long",
                record.lead_paths["II-long"],
                true
            )
        );

        ecgPaperOverlay.style.display = "block";
        ecgPaperOverlay.style.pointerEvents = "auto";

        sheet.style.transition = "none";
        sheet.style.transform = "translate(-50%, 120%)";

        // Animation im nächsten Frame starten.
        requestAnimationFrame(() => {

            sheet.style.transition =
                "transform 900ms cubic-bezier(0.2, 0.75, 0.25, 1)";

            sheet.style.transform =
                "translate(-50%, -50%)";
        });

        selectedECGRecord = record;
    }


    /* =====================================
       EKG-PAPIER SCHLIESSEN
    ===================================== */

    function closeECGPaper() {

        if (!ecgPaperOverlay) return;

        const sheet = document.getElementById(
            "ecg-paper-sheet"
        );

        if (sheet) {

            sheet.style.transition = "transform 350ms ease-in";
            sheet.style.transform = "translate(-50%, 120%)";
        }

        setTimeout(() => {

            if (ecgPaperOverlay) {
                ecgPaperOverlay.style.display = "none";
            }

        }, 360);
    }


    /* =====================================
       EKG DRUCKEN
    ===================================== */

    function printECGRecord(record = null) {

        if (!monitorIsOn) return;

        const recordToPrint =
            record ||
            selectedECGRecord ||
            latestECGRecord;

        if (!recordToPrint) {

            if (displayMessage) {
                displayMessage.textContent = t("monitor.status.noSavedEcgAvailable");
            }

            return;
        }

        closeECGArchive();

        renderECGPaper(recordToPrint);

        if (displayMessage) {
            displayMessage.textContent = t("monitor.messages.ecgPrinting", {
                leadCount: recordToPrint.lead_paths && recordToPrint.lead_paths.V1
                    ? 12
                    : 6
            });
        }
    }


    /* =====================================
       EKG-ARCHIV ÖFFNEN
    ===================================== */

    function openECGArchive() {

        if (!monitorIsOn) return;

        if (!ecgArchiveOverlay) {
            createECGOverlays();
        }

        if (!ecgArchiveOverlay) return;

        closeECGPaper();

        const list = document.getElementById(
            "ecg-archive-list"
        );

        if (!list) return;

        list.innerHTML = "";

        if (!ecgRecords.length) {

            const empty = document.createElement("div");

            empty.textContent = t("monitor.content.noEcgRecordingsAvailableYet");

            empty.style.padding = "20px 8px";
            empty.style.textAlign = "center";
            empty.style.color = "#bdc7cc";

            list.appendChild(empty);

        } else {

            ecgRecords.forEach(record => {

                const date = new Date(record.created_at);

                const entry = document.createElement("div");

                Object.assign(entry.style, {
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                    padding: "12px 8px",
                    borderBottom: "1px solid #46545b"
                });

                const info = document.createElement("div");

                const dateText = document.createElement("strong");

                dateText.textContent =
                    date.toLocaleDateString((window.TaviqI18n?.locale?.() || "de-DE")) +
                    " – " +
                    date.toLocaleTimeString((window.TaviqI18n?.locale?.() || "de-DE"));

                dateText.style.display = "block";
                dateText.style.fontSize = "13px";

                const vitalText = document.createElement("small");

                vitalText.textContent = t("monitor.content.ecgArchiveVitals", {
                    heartRate: record.vitals?.hr ?? "--",
                    systolic: record.vitals?.systolic ?? "--",
                    diastolic: record.vitals?.diastolic ?? "--"
                });

                vitalText.style.display = "block";
                vitalText.style.color = "#b7c4ce";
                vitalText.style.marginTop = "4px";

                info.appendChild(dateText);
                info.appendChild(vitalText);

                const actions = document.createElement("div");

                actions.style.display = "flex";
                actions.style.gap = "5px";
                actions.style.flexShrink = "0";

                const openButton = document.createElement("button");

                openButton.type = "button";
                openButton.textContent = t("monitor.content.open");

                Object.assign(openButton.style, {
                    padding: "7px 10px",
                    border: "1px solid #35c9a1",
                    borderRadius: "4px",
                    background: "#24483f",
                    color: "#fff",
                    cursor: "pointer"
                });

                openButton.addEventListener("click", () => {
                    printECGRecord(record);
                });

                const printButton = document.createElement("button");

                printButton.type = "button";
                printButton.textContent = t("monitor.content.print");

                Object.assign(printButton.style, {
                    padding: "7px 10px",
                    border: "1px solid #6b8491",
                    borderRadius: "4px",
                    background: "#34434c",
                    color: "#fff",
                    cursor: "pointer"
                });

                printButton.addEventListener("click", () => {
                    printECGRecord(record);
                });

                actions.appendChild(openButton);
                actions.appendChild(printButton);

                entry.appendChild(info);
                entry.appendChild(actions);

                list.appendChild(entry);
            });
        }

        ecgArchiveOverlay.style.display = "flex";

        if (displayMessage) {
            displayMessage.textContent = t("monitor.status.ecgArchiveOpened");
        }
    }


    /* =====================================
       EKG-ARCHIV SCHLIESSEN
    ===================================== */

    function closeECGArchive() {

        if (ecgArchiveOverlay) {
            ecgArchiveOverlay.style.display = "none";
        }
    }


    /* =====================================
       EKG-TASTENAKTIONEN
    ===================================== */

    function handleECGAction(action) {

        if (action === "12-Kanal") {

            startECGRecording();
            return true;
        }

        if (action === "Drucken") {

            printECGRecord();
            return true;
        }

        if (
            action === "EKGArchiv" ||
            action === "EKG-Archiv" ||
            action === "Archiv"
        ) {

            openECGArchive();
            return true;
        }

        return false;
    }

    /* =====================================
       BEDIENTASTEN
    ===================================== */


    async function leaveMonitorSession() {
        const sessionConfig = window.SIMULATION_SESSION;
        if (!sessionConfig?.id || !sessionConfig.role) {
            window.location.replace("/");
            return;
        }

        const storageKey = `simulation:${sessionConfig.id}:token`;
        const token = sessionStorage.getItem(storageKey);
        if (!token) {
            alert(t("monitor.errors.sessionTokenMissing"));
            return;
        }

        try {
            const response = await fetch(
                `/api/sessions/${encodeURIComponent(sessionConfig.id)}/leave`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "same-origin",
                    body: JSON.stringify({
                        role: sessionConfig.role,
                        token
                    })
                }
            );
            if (!response.ok) {
                throw new Error("Abmeldung fehlgeschlagen.");
            }

            sessionStorage.removeItem(storageKey);
            window.location.replace("/");
        } catch (error) {
            console.error("Sitzung konnte nicht verlassen werden:", error);
            alert(t("monitor.errors.sessionLeaveFailed"));
        }
    }

    document.querySelectorAll(
        '.lb15-button[data-action]:not(.side-button):not([data-action="Schock"])'
    ).forEach(button => {

        button.addEventListener("click", function () {

            const action = this.dataset.action;

            this.classList.add("button-pressed");

            if (handleECGAction(action)) {
                return;
            }

            setTimeout(() => {
                this.classList.remove("button-pressed");
            }, 150);

            if (action === "Pacer") {

                togglePacer();
                return;
            }

            if (action === "K3NIBPStart") {
                startNIBPMeasurement();
                return;
            }

            if (action === "K3NIBPStop") {
                stopNIBPMeasurement();
                return;
            }

            if (action === "K3Back") {
                if (aedModeActive) {
                    exitAEDMode();
                } else {
                    closeFunctionOverlay();
                    closeOverlaySilently();
                }
                return;
            }

            if (action === "Analyse") {

                if (aedModeActive) {
                    startAEDAnalysis();
                    return;
                }

                if (analyzeButton) {

                    analyzeButton.classList.toggle("analyze-active");

                    logHelperAction(
                        analyzeButton.classList.contains("analyze-active")
                            ? "monitor.events.analysisStartedFromButton"
                            : "monitor.events.analysisEndedFromButton",
                        { categoryKey: "monitor.eventCategories.analysis" }
                    );

                    if (displayMessage) {
                        displayMessage.textContent =
                            analyzeButton.classList.contains("analyze-active")
                                ? t("monitor.status.analysisActive")
                                : t("monitor.status.analysisEnded");
                    }
                }

                return;
            }

            if (action === "CPR") {

                logHelperAction(
                    "monitor.events.cprButtonPressed",
                    { categoryKey: "monitor.eventCategories.cpr" }
                );
                openCPROverlay("CPR");
                return;
            }

            if (
                action === "EXIT" ||
                action === "Exit" ||
                action === "AED-Exit"
            ) {
                exitAEDMode();
                return;
            }

            if (action === "Beenden") {

                if (aedModeActive) {
                    exitAEDMode();
                    return;
                }

                if (!monitorIsOn) {
                    void leaveMonitorSession();
                    return;
                }

                closeFunctionOverlay();
                closeOverlaySilently();

                return;
            }

            if (action === "Optionen") {

                if (functionMode !== null || overlayOpen) return;

                if (selectedIndex < waveforms.length) {

                    if (selectedIndex === 0) {

                        openOverlay("ECG");

                    } else if (displayMessage) {

                        displayMessage.textContent = t("monitor.status.noOptionsForThisWaveform");
                    }

                } else {

                    const vitalIndex =
                        selectedIndex - waveforms.length;

                    const box = vitalBoxes[vitalIndex];

                    if (!box || !isVitalVisible(vitalIndex)) return;

                    const vital = box.dataset.vital;

                    openOverlay(vital);
                }

                return;
            }

            // NIBP-Taste: Messung direkt starten
            if (action === "NIBP") {

                if (functionMode !== null) return;

                const nibpIndex = vitalBoxes.findIndex(
                    box => box.dataset.vital === "NIBP"
                );

                if (nibpIndex === -1) return;

                selectedIndex =
                    waveforms.length + nibpIndex;

                selectedVital = "NIBP";

                updateSelection();

                startNIBPMeasurement();

                return;
            }

            if (action === "Alarm") {

                acknowledgeAlarm();
                return;
            }

            if (action === "EnergiePlus") {

                if (functionMode !== "ENERGY") {
                    openEnergyOverlay();
                }

                changeEnergy(1);
                return;
            }

            if (action === "EnergieMinus") {

                if (functionMode !== "ENERGY") {
                    openEnergyOverlay();
                }

                changeEnergy(-1);
                return;
            }

            if (action === "Laden") {

                startCharging();
                return;
            }

            if (displayMessage) {
                displayMessage.textContent = t("monitor.messages.actionPressed", {
                    action: this.textContent.trim()
                });
            }
        });
    });


    /* =====================================
       SCHOCKTASTE: 1 SEKUNDE HALTEN
    ===================================== */

    if (shockButton) {

        shockButton.addEventListener("pointerdown", function (event) {

            event.preventDefault();

            this.classList.add("button-pressed");

            if (functionMode !== "SHOCK_READY") return;

            shockButton.setPointerCapture(event.pointerId);

            startShockHold();
        });


        shockButton.addEventListener("pointerup", function () {

            this.classList.remove("button-pressed");

            if (functionMode === "SHOCK_READY") {
                stopShockHold();
            }
        });


        shockButton.addEventListener("pointercancel", function () {

            this.classList.remove("button-pressed");
            stopShockHold();
        });


        shockButton.addEventListener("lostpointercapture", function () {

            this.classList.remove("button-pressed");

            if (functionMode === "SHOCK_READY") {
                stopShockHold();
            }
        });
    }


        /* =====================================
       LINKE FUNKTIONSTASTEN
    ===================================== */

    sideButtons.forEach(button => {

        button.addEventListener("click", function () {

            const action = this.dataset.action;

            // EKG-Aktionen direkt behandeln
            if (handleECGAction(action)) {
                return;
            }

            if (functionMode !== null || overlayOpen) return;

            // Vorherige Auswahl entfernen
            sideButtons.forEach(otherButton => {
                otherButton.classList.remove("side-selected");
            });

            // Aktuelle Taste markieren
            this.classList.add("side-selected");

            if (displayMessage) {
                displayMessage.textContent = t("monitor.messages.actionSelected", {
                    action: this.textContent.trim()
                });
            }
        });

    });
    /* =====================================
       AED-EXIT – VORHANDENE HTML-TASTE
    ===================================== */

    document.querySelectorAll(
        '#aed-exit, #cpr-exit, [data-action="EXIT"], [data-action="Exit"], [data-action="AED-Exit"]'
    ).forEach(button => {
        if (button.id === "aed-exit-button") return;
        button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            exitAEDMode();
        });
    });


    /* =====================================
       POWER-TASTE
    ===================================== */

    if (powerButton) {

        powerButton.addEventListener("click", function () {

            monitorIsOn = !monitorIsOn;

            if (window.LB15Audio) {
                window.LB15Audio.setMonitorOn(monitorIsOn);
            }

            if (display) {
                display.classList.toggle("display-off", !monitorIsOn);
            }

            powerButton.classList.toggle(
                "power-active",
                monitorIsOn
            );

            if (monitorIsOn) {

                if (displayMessage) {
                    displayMessage.textContent = t("monitor.status.systemReady");
                }

                powerButton.textContent = t("monitor.status.powerOn");

                evaluateLimitAlarms();

            } else {

                if (aedModeActive) {
                    stopAEDCPRCycle("monitor.reasons.monitorSwitchedOff");
                    aedModeActive = false;
                    aedAnalysisInProgress = false;
                    if (aedAnalysisTimeout !== null) {
                        clearTimeout(aedAnalysisTimeout);
                        aedAnalysisTimeout = null;
                    }
                    logHelperAction(
                        "monitor.events.aedModeEndedByMonitorPowerOff",
                        { categoryKey: "monitor.eventCategories.aed" }
                    );
                }

                closeFunctionOverlay();
                closeOverlaySilently();
                stopECGRecording();
                closeECGPaper();
                closeECGArchive();

                resetAllAlarms();

                if (nibpMeasurementActive) stopNIBPMeasurement();
                if (pacerRunning) stopPacing();
                setPacerState(false);

                if (analyzeButton) {
                    analyzeButton.classList.remove("analyze-active");
                }

                if (displayMessage) {
                    displayMessage.textContent = t("monitor.status.monitorOff");
                }

                powerButton.textContent = t("monitor.status.powerOff");
            }
        });
    }


    /* =====================================
       UHRZEIT
    ===================================== */

    function updateClock() {

        const clockElement = document.getElementById("monitor-clock");

        if (!clockElement) return;

        const now = new Date();

        clockElement.textContent =
            now.toLocaleTimeString((window.TaviqI18n?.locale?.() || "de-DE"), {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            });
    }


    /* =====================================
       VERLAUFSAUFZEICHNUNG UND SIMULATIONSENDE
    ===================================== */
    function applySimulationPauseState(data) {
        if (!data || typeof data.paused !== "boolean") return;

        const nextPaused = data.paused;
        const incomingTotal = Number(data.pausedTotalMs);
        const hasPauseHistory = Number.isFinite(incomingTotal) && incomingTotal > 0;
        const runtimeSeconds = parseSimulationRuntime(data.runtime);

        // Der Dozent liefert beim Pausieren/Fortsetzen die bereits pausenkorrigierte
        // Laufzeit mit. Damit bleibt die Anzeige auch bei leicht abweichenden
        // Geräteuhren synchron. Die lokale virtuelle Uhr übernimmt danach die
        // weitere Zeitmessung auf diesem Monitor.
        if (runtimeSeconds !== null && (nextPaused || simulationPaused)) {
            simulationStartedAt = getSimulationNow() - runtimeSeconds * 1000;
            simulationRuntimeSynced = true;
        } else if (
            simulationStartedAt === null &&
            !nextPaused &&
            hasPauseHistory
        ) {
            // Bei einer Wiederverbindung nach einer bereits beendeten Pause
            // kommt zuerst der gespeicherte Gesamt-Pausenwert, danach der
            // Pager-Zeitstempel. Beide werden in derselben Zeitbasis verrechnet.
            simulationPausedTotalMs = Math.max(0, incomingTotal);
        }

        if (!simulationPaused && nextPaused) {
            simulationPauseStartedAt = Date.now();
            simulationPaused = true;
            pauseSimulationTimers();
        } else if (simulationPaused && !nextPaused) {
            if (simulationPauseStartedAt !== null) {
                simulationPausedTotalMs += Math.max(
                    0,
                    Date.now() - simulationPauseStartedAt
                );
            }
            simulationPaused = false;
            simulationPauseStartedAt = null;
            resumeSimulationTimers();
        }

        if (simulationPauseOverlay) {
            simulationPauseOverlay.hidden = !simulationPaused;
            simulationPauseOverlay.setAttribute(
                "aria-hidden",
                simulationPaused ? "false" : "true"
            );
        }

        if (typeof window.setLB15ECGPaused === "function") {
            window.setLB15ECGPaused(simulationPaused);
        }

        if (window.LB15Audio && typeof window.LB15Audio.setMonitorAudioEnabled === "function") {
            window.LB15Audio.setMonitorAudioEnabled(
                !simulationPaused && pagerPhase === "monitor" && monitorIsOn
            );

            if (!simulationPaused && pagerPhase === "monitor" && monitorIsOn) {
                if (functionMode === "CHARGING" && chargingInterval !== null) {
                    const remainingChargeMs = Math.max(
                        100,
                        chargingDuration - (getSimulationNow() - chargingStartTime)
                    );
                    window.LB15Audio.startCharging(remainingChargeMs);
                } else if (functionMode === "SHOCK_READY" && aedShockSequenceActive) {
                    window.LB15Audio.startChargeReadyAlarm();
                }
            }
        }

        if (simulationPaused) {
            stopMonitorTimeline();
        } else if (pagerPhase === "monitor") {
            startMonitorTimeline();
        }

        updateVitalDisplay();
    }

    function parseSimulationRuntime(value) {
        if (typeof value !== "string") return null;
        const parts = value.trim().split(":").map(part => Number(part));
        if (!parts.length || parts.some(part => !Number.isFinite(part) || part < 0)) {
            return null;
        }
        if (parts.length === 2) return parts[0] * 60 + parts[1];
        if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
        return null;
    }

    function formatSimulationRuntime() {
        if (!simulationStartedAt) return "00:00";
        const total = Math.max(0, Math.floor((getSimulationNow() - simulationStartedAt) / 1000));
        return String(Math.floor(total / 60)).padStart(2, "0") + ":" +
            String(total % 60).padStart(2, "0");
    }

    function sendMonitorSnapshot() {
        if (simulationPaused || !monitorSocket?.connected || pagerPhase !== "monitor") return;

        // Ausschließlich den Wert protokollieren, der im HF-Feld des
        // Teilnehmermonitors tatsächlich sichtbar ist. Bei "--" bleibt
        // der Messpunkt leer, statt eine Soll-/Grundfrequenz einzusetzen.
        const hrElement = document.getElementById("hr-value");
        const displayedHrText = hrElement?.textContent?.trim() || "";
        const displayedHrMatch = displayedHrText.match(/^-?\d+(?:[.,]\d+)?$/);
        const displayedHeartRate = displayedHrMatch
            ? Number(displayedHrText.replace(",", "."))
            : null;

        const toSnapshotNumber = value => {
            if (value === null || value === undefined || value === "") return null;
            const number = Number(String(value).replace(",", "."));
            return Number.isFinite(number) ? number : null;
        };

        monitorSocket.emit("monitor_snapshot", {
            timestamp: new Date().toISOString(),
            runtime: formatSimulationRuntime(),
            hr: Number.isFinite(displayedHeartRate) ? displayedHeartRate : null,
            spo2: toSnapshotNumber(vitalValues.SpO2),
            co2: toSnapshotNumber(vitalValues.CO2),
            af: toSnapshotNumber(vitalValues.AF),
            systolic: toSnapshotNumber(vitalValues.NIBP?.systolic),
            diastolic: toSnapshotNumber(vitalValues.NIBP?.diastolic)
        }, response => {
            if (!response?.success) {
                console.warn("Monitor-Verlauf konnte nicht gespeichert werden:", response?.error || response);
            }
        });
    }

    function startMonitorTimeline() {
        if (simulationPaused || monitorTimelineInterval !== null) return;
        sendMonitorSnapshot();
        monitorTimelineInterval = setInterval(sendMonitorSnapshot, 1000);
    }

    function stopMonitorTimeline() {
        if (monitorTimelineInterval !== null) {
            clearInterval(monitorTimelineInterval);
            monitorTimelineInterval = null;
        }
    }

    function showEndConfirmation() {
        if (endConfirmationOverlay) return;
        stopMonitorTimeline();
        endConfirmationOverlay = document.createElement("div");
        endConfirmationOverlay.className = "simulation-end-overlay";
        endConfirmationOverlay.innerHTML = `
            <div class="simulation-end-dialog" role="dialog" aria-modal="true"
                 aria-labelledby="simulation-end-title">
                <div class="simulation-end-mark">✓</div>
                <h2 id="simulation-end-title">${t("monitor.content.simulationEnded")}</h2>
                <p>${t("monitor.content.instructorEndedSimulationPleaseConfirm")}</p>
                <button type="button" id="openSimulationReport">${t("monitor.content.completeSimulation")}</button>
            </div>`;
        const lb15Page = document.getElementById("lb15-page");
        (lb15Page || document.body).appendChild(endConfirmationOverlay);
        document.getElementById("openSimulationReport").addEventListener("click", () => {
            const button = document.getElementById("openSimulationReport");
            button.disabled = true;
            button.textContent = t("monitor.content.confirmingCompletion");
            if (!monitorSocket?.connected) {
                button.disabled = false;
                button.textContent = t("monitor.content.completeSimulation");
                return;
            }
            monitorSocket.emit("simulation_end_confirm", response => {
                if (response?.success && response.url) {
                    window.location.assign(response.url);
                } else {
                    button.disabled = false;
                    button.textContent = t("monitor.content.confirmAgain");
                    console.error(
                        "Bericht konnte nicht geöffnet werden:",
                        response?.error
                    );
                    alert(t("monitor.errors.theReportCouldNotBeOpened"));
                }
            });
        });
    }

    /* =====================================
       SOCKET.IO – SIMULATION EMPFANGEN
    ===================================== */

    const sessionConfig = window.SIMULATION_SESSION;

    if (
        sessionConfig &&
        sessionConfig.id &&
        sessionConfig.role === "monitor" &&
        window.io
    ) {

        const token = sessionStorage.getItem(
            `simulation:${sessionConfig.id}:token`
        );

        if (token) {

            monitorSocket = io({

                auth: {
                    session_id: sessionConfig.id,
                    role: sessionConfig.role,
                    token: token
                }
            });


            monitorSocket.on("connect", () => {

                console.log(
                    "Taviq LB15 mit Simulationsserver verbunden."
                );

                // Initialdaten erst nach abgeschlossenem Socket.IO-Connect
                // anfordern. Der Server liest dafür den aktuellen Zustand
                // unmittelbar beim Request unter seinem Sitzungs-Lock.
                monitorSocket.emit("request_initial_state", response => {
                    if (!response?.success) {
                        console.error(
                            "Initialer Monitorzustand konnte nicht geladen werden:",
                            response?.error || "Unbekannter Serverfehler"
                        );
                    }
                });

                if (ecgStartPending) {
                    ecgStartPending = false;
                    startECGRecording();
                }
                if (pendingECGSavePayload) {
                    const queuedRecord = pendingECGSavePayload;
                    pendingECGSavePayload = null;
                    saveECGRecordPayload(queuedRecord);
                }

                if (displayMessage) {
                    displayMessage.textContent = t("monitor.status.connectedWaitingForSimulation");
                }
                if (pagerPhase === "monitor") startMonitorTimeline();
            });


            /* =====================================
               PAGERSTATUS VOM SERVER EMPFANGEN
            ===================================== */

            monitorSocket.on("pager_state", data => {

                console.log(
                    "Pagerstatus empfangen:",
                    data
                );

                if (!data) return;

                setPagerPhase(data);
            });

                        /* =====================================
               EKG-HISTORIE VOM SERVER EMPFANGEN
            ===================================== */

            monitorSocket.on("ecg_history", data => {

                if (!data || !Array.isArray(data.records)) {
                    return;
                }

                updateECGHistory(data.records);
            });


            monitorSocket.on("simulation_end_requested", () => {
                showEndConfirmation();
            });

            monitorSocket.on("simulation_report_ready", data => {
                if (data?.url) window.location.assign(data.url);
            });

            monitorSocket.on("session_closed", data => {
                window.location.assign(data?.url || "/");
            });

            monitorSocket.on("connect_error", error => {

                console.error(
                    "Monitor-Verbindung fehlgeschlagen:",
                    error
                );
            });


            monitorSocket.on("etco2_pathology_update", data => {
                if (data?.pathology && typeof window.setLB15CapnographyPathology === "function") {
                    window.setLB15CapnographyPathology(data.pathology);
                }
            });

            monitorSocket.on("simulation_update", data => {

                if (!data) return;

                applySimulationPauseState(data);

                // Pacer-Schwelle und Pacerstatus übernehmen
                const previousPacerThreshold = pacerThreshold;
                if (data.ecgPathologies && Number.isFinite(Number(data.ecgPathologies.pacerThreshold))) {
                    pacerThreshold = Number(data.ecgPathologies.pacerThreshold);
                }
                if (data.pacer && typeof data.pacer === "object") {
                    if (typeof window.setLB15ECGPacerState === "function") {
                        window.setLB15ECGPacerState(data.pacer);
                    }
                }
                // Capture sofort neu bewerten, nicht erst bei der nächsten Eingabe.
                if (pacerRunning && pacerThreshold !== previousPacerThreshold) {
                    renderPacerControls();
                    sendPacerState();
                }

                // AED: Defibrillationselektroden übernehmen
                if (typeof data.defibPadsConnected === "boolean") {

                    defibPadsConnected = data.defibPadsConnected;

                    if (!defibPadsConnected) {

                        if (pacerRunning) stopPacing();

                        if (aedShockSequenceActive) {
                            stopCharging();
                            stopShockHold();
                            if (window.LB15Audio) {
                                window.LB15Audio.stopChargeReadyAlarm();
                            }
                            aedShockSequenceActive = false;
                            shockDelivered = false;
                            if (shockCloseTimer !== null) {
                                clearTimeout(shockCloseTimer);
                                shockCloseTimer = null;
                            }
                            functionMode = "CPR";
                            logHelperAction(
                                "monitor.events.aedShockSequenceCancelledPadsRemoved",
                                { categoryKey: "monitor.eventCategories.aed" }
                            );
                            showFunctionScreen(cprScreen);
                        }

                        if (aedAnalysisTimeout !== null) {
                            clearTimeout(aedAnalysisTimeout);
                            aedAnalysisTimeout = null;
                        }

                        if (aedAnalysisInProgress) {
                            logHelperAction(
                                "monitor.events.aedAnalysisCancelledPadsRemoved",
                                { categoryKey: "monitor.eventCategories.aed" }
                            );
                        }

                        aedAnalysisInProgress = false;
                        aedLastDecision = null;
                        aedCPRResumeRequired = false;

                        if (analyzeButton) {
                            analyzeButton.classList.remove("analyze-active");
                        }
                    }

                    updateCPRElectrodeDisplay();
                }

                /* =====================================
                EKG-PATHOLOGIEN ÜBERNEHMEN
                ===================================== */

                /* =====================================
   REANIMATIONSRHYTHMUS ERKENNEN
===================================== */

if (data.ecgPathologies) {

    const rhythmKey = data.ecgPathologies.rhythm || "NONE";
    currentAEDRhythm = rhythmKey;

    if (rhythmKey !== currentResusRhythm) {

        currentResusRhythm = rhythmKey;

        logHelperAction(
            "monitor.events.resuscitationRhythmSet",
            {
                titleParams: {
                    rhythm: AED_RHYTHM_LABELS[rhythmKey] || rhythmKey
                },
                categoryKey: "monitor.eventCategories.resuscitationRhythm"
            }
        );
    }

    // Reanimationsrhythmus für Vitalwertanzeige übernehmen
    updateResuscitationRhythm(data.ecgPathologies);
}
                if (
                    data.ecgPathologies &&
                    typeof window.setLB15ECGPathologies === "function"
                ) {

                    window.setLB15ECGPathologies(
                        data.ecgPathologies
                    );

                    console.log(
                        "LB15: EKG-Pathologien übernommen:",
                        data.ecgPathologies
                    );
                }
                                /* =====================================
                EKG-MODUS ÜBERNEHMEN
                ===================================== */

                if (data.ecgMode === 6 || data.ecgMode === 12) {

                    currentECGMode = data.ecgMode;

                    console.log(
                        "LB15: EKG-Modus übernommen:",
                        currentECGMode,
                        "- Kanal"
                    );
                }


                /* =====================================
                   SICHTBARKEIT ÜBERNEHMEN
                ===================================== */

                if (typeof data.spo2SensorConnected === "boolean") {
                    const wasConnected = lb15Spo2SensorConnected;
                    lb15Spo2SensorConnected = data.spo2SensorConnected;
                    window.dispatchEvent(new CustomEvent("lb15:spo2-sensor", {
                        detail: { connected: lb15Spo2SensorConnected }
                    }));
                    if (wasConnected && !lb15Spo2SensorConnected) {
                        showAlarmNotice("monitor.errors.spo2SensorDisconnected", 5000);
                    }
                    updateVitalDisplay();
                }

                if (data.visibility) {

                    applySimulationVisibility(
                        data.visibility
                    );
                }


                /* =====================================
                   VITALWERTE ÜBERNEHMEN
                ===================================== */

                if (data.vitals) {

                    // Herzfrequenz
                    if (Number.isFinite(data.vitals.hr?.current)) {

    vitalValues.HR =
        data.vitals.hr.current;

    if (typeof window.setLB15TargetHeartRate === "function") {
        window.setLB15TargetHeartRate(vitalValues.HR);
    }
}


                    // BLUTDRUCK – NIBP / ART

                    if (
                        Number.isFinite(data.vitals.bp?.currentSystolic) &&
                        Number.isFinite(data.vitals.bp?.currentDiastolic)
                    ) {

                        pendingNIBPValues.systolic =
                            data.vitals.bp.currentSystolic;

                        pendingNIBPValues.diastolic =
                            data.vitals.bp.currentDiastolic;
                    }


                    // Sauerstoffsättigung
                    if (Number.isFinite(data.vitals.spo2?.current)) {

                        vitalValues.SpO2 =
                            data.vitals.spo2.current;
                    }


                    // Kapnometrie
                    if (Number.isFinite(data.vitals.co2?.current)) {

                        vitalValues.CO2 =
                            data.vitals.co2.current;
                    }


                    // Atemfrequenz
                    if (Number.isFinite(data.vitals.af?.current)) {

                        vitalValues.AF =
                            data.vitals.af.current;

                        if (
                            typeof window.setRespiratoryRate === "function"
                        ) {

                            window.setRespiratoryRate(
                                data.vitals.af.current
                            );
                        }
                    }


                    // Display aktualisieren
                    updateVitalDisplay();


                    // Grenzwerte überprüfen
                    if (monitorIsOn) {
                        evaluateLimitAlarms();
                    }
                }


                /* =====================================
                   STATUSMELDUNG
                ===================================== */

                const hasUnacknowledgedAlarm =
                    Object.values(alarmStates).some(
                        alarm => alarm.active && !alarm.acknowledged
                    );

                if (!hasUnacknowledgedAlarm && displayMessage) {

                    displayMessage.textContent = t("monitor.status.newSimulationDataReceived");
                }

            });


            monitorSocket.on("disconnect", reason => {

                console.warn(
                    "LB15-Verbindung getrennt:",
                    reason
                );
            });

        } else {

            console.error(
                "Kein Sitzungstoken für den Taviq LB15-Monitor gefunden."
            );
        }
    }


    /* =====================================
       INITIALISIERUNG
    ===================================== */

        // EKG-Aufzeichnungs-, Druck- und Archivfenster erzeugen
    createECGOverlays();

    updateVitalDisplay();

    normalizeSelection();
    updateSelection();

    updateEnergyDisplay();
    updateClock();

    updateQRSVolume();

    if (window.LB15Audio) {
    window.LB15Audio.setMonitorOn(monitorIsOn);
}

    publishVisibility();

    evaluateLimitAlarms();

    // Monitorrolle startet zunächst auf dem Pager
    if (
        sessionConfig &&
        sessionConfig.role === "monitor" &&
        pagerScreen &&
        lb15Device
    ) {

        pagerScreen.style.display = "flex";
        lb15Device.style.display = "none";
    }

    window.setInterval(updateClock, 1000);

    /* =====================================
       VOLLBILD (DESKTOP + MOBILE FALLBACK)
    ===================================== */
    const fullscreenButton = document.getElementById("lb15-fullscreen-toggle");
    const lb15Page = document.getElementById("lb15-page");

    if (fullscreenButton && lb15Page) {
        const syncFullscreenButton = () => {
            const active = document.fullscreenElement === lb15Page ||
                lb15Page.classList.contains("is-fullscreen");
            fullscreenButton.setAttribute("aria-pressed", String(active));
            fullscreenButton.setAttribute(
                "aria-label",
                active
                    ? t("monitor.accessibility.exitFullscreen")
                    : t("monitor.accessibility.activateFullscreen")
            );
            fullscreenButton.title = active
                ? t("monitor.accessibility.exitFullscreen")
                : t("monitor.accessibility.fullscreen");
            fullscreenButton.querySelector("span").textContent = active ? "⤢" : "⛶";
        };

        fullscreenButton.addEventListener("click", async () => {
            const active = lb15Page.classList.contains("is-fullscreen") ||
                document.fullscreenElement === lb15Page;
            if (active) {
                lb15Page.classList.remove("is-fullscreen");
                if (document.fullscreenElement && document.exitFullscreen) {
                    try { await document.exitFullscreen(); } catch (error) {}
                }
            } else {
                lb15Page.classList.add("is-fullscreen");
                if (lb15Page.requestFullscreen) {
                    try {
                        await lb15Page.requestFullscreen();
                        lb15Page.classList.remove("is-fullscreen");
                    } catch (error) {
                        // CSS-Fallback bleibt aktiv, z. B. in iOS Safari.
                    }
                }
            }
            syncFullscreenButton();
        });

        document.addEventListener("fullscreenchange", syncFullscreenButton);
        document.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                lb15Page.classList.remove("is-fullscreen");
                syncFullscreenButton();
            }
        });
        syncFullscreenButton();
    }

    /* =====================================
       TESTALARM
    ===================================== */

    // Zum Testen beispielsweise:
    // vitalValues.HR = 130;
    // updateVitalDisplay();
    // evaluateLimitAlarms();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeLB15, { once: true });
} else {
    initializeLB15();
}
