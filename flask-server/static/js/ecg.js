(() => {
    "use strict";

    // ==========================================
    // KONFIGURATION
    // ==========================================

    let spo2SensorConnected = false;
    window.addEventListener("lb15:spo2-sensor", event => {
        spo2SensorConnected = event.detail?.connected !== false;
    });

    const CONFIG = {
        sweepSpeed: 100,
        sweepWidth: 4,
        updateInterval: 250,
        twelveLeadUpdateInterval: 1000 / 30,
        monitorWindowSeconds: 5,
        arterialPulseTransitTime: 0.04,

        heartRateSelector: "#hr-value",
        co2Selector: "#co2-value",
        bpSelector: "#bp-value",
        spo2Selector: "#spo2-value",

        respiratoryRate: 16,

        ecg: {
            baseline: 25,
            amplitude: 13
        },

        spo2: {
            baseline: 36,
            amplitude: 25,
            pulseTransitTime: 0.16
        },

        co2: {
            baseline: 42
        },

        art: {
            baseline: 36
        },

        resp: {
            baseline: 25,
            amplitude: 10
        },

        twelveLead: {
            width: 220,
            height: 60,
            rhythmWidth: 900,
            rhythmHeight: 70,
            duration: 2.2,
            rhythmDuration: 9
        }
    };

    // ==========================================
    // KURVENDEFINITIONEN
    // ==========================================

    const channels = [
        {
            name: "ECG",
            key: "ecg",
            svgSelector: "#ecg-svg",
            pathSelector: "#ecg-path",
            baseline: CONFIG.ecg.baseline
        },
        {
            name: "SpO2",
            key: "spo2",
            svgSelector: "#spo2-svg",
            pathSelector: "#spo2-path",
            baseline: CONFIG.spo2.baseline
        },
        {
            name: "CO2",
            key: "co2",
            svgSelector: "#co2-svg",
            pathSelector: "#co2-path",
            baseline: CONFIG.co2.baseline
        },
        {
            name: "AF",
            key: "af",
            svgSelector: "#af-svg",
            pathSelector: "#af-path",
            baseline: CONFIG.resp.baseline
        },
        {
            name: "RR",
            key: "rr",
            svgSelector: "#rr-svg",
            pathSelector: "#rr-path",
            baseline: CONFIG.art.baseline
        }
    ];

    // ==========================================
    // 12-KANAL-ABLEITUNGEN
    // ==========================================

    const LEAD_NAMES = [
        "I", "II", "III",
        "aVR", "aVL", "aVF",
        "V1", "V2", "V3",
        "V4", "V5", "V6"
    ];

    const LEAD_MORPHOLOGY = {
        I: {
            p: 0.10, q: -0.10, r: 0.75, s: -0.12, t: 0.28
        },
        II: {
            p: 0.12, q: -0.16, r: 1.00, s: -0.28, t: 0.32
        },
        III: {
            p: 0.08, q: -0.12, r: 0.65, s: -0.24, t: 0.20
        },
        aVR: {
            p: -0.09, q: 0.10, r: -0.65, s: 0.16, t: -0.22
        },
        aVL: {
            p: 0.06, q: -0.08, r: 0.45, s: -0.10, t: 0.16
        },
        aVF: {
            p: 0.10, q: -0.14, r: 0.85, s: -0.24, t: 0.27
        },
        V1: {
            p: 0.04, q: -0.03, r: 0.18, s: -0.85, t: -0.10
        },
        V2: {
            p: 0.06, q: -0.06, r: 0.40, s: -0.75, t: 0.10
        },
        V3: {
            p: 0.08, q: -0.08, r: 0.72, s: -0.48, t: 0.24
        },
        V4: {
            p: 0.10, q: -0.10, r: 1.00, s: -0.22, t: 0.32
        },
        V5: {
            p: 0.10, q: -0.12, r: 0.95, s: -0.12, t: 0.30
        },
        V6: {
            p: 0.09, q: -0.10, r: 0.82, s: -0.10, t: 0.28
        }
    };

    /*
     * Feste Ableitungsprojektionen für die monomorphe VT.
     */

    const VT_LEAD_FACTORS = {
        I: 0.72,
        II: 1.00,
        III: 0.72,
        aVR: -0.70,
        aVL: 0.30,
        aVF: 0.92,
        V1: -0.88,
        V2: -0.55,
        V3: 0.20,
        V4: 0.78,
        V5: 0.95,
        V6: 0.88
    };

    /*
     * Näherungsweise Ableitungswinkel für die rotierende
     * elektrische Achse bei Torsade de pointes.
     */

    const TORSADES_LEAD_ANGLES = {
        I: 0,
        II: Math.PI / 3,
        III: 2 * Math.PI / 3,
        aVR: -5 * Math.PI / 6,
        aVL: -Math.PI / 6,
        aVF: Math.PI / 2,
        V1: 2.6,
        V2: 2.1,
        V3: 1.55,
        V4: 1.0,
        V5: 0.5,
        V6: 0.1
    };

    const leadPaths = {};

    let selectedECGLead = "II";
    let twelveLeadLastUpdate = -Infinity;
    let twelveLeadRenderScheduled = false;
    let twelveLeadForceRenderPending = false;

    // ==========================================
    // PATHOLOGIE-KONFIGURATION
    // ==========================================

    let ecgPathologies = {};

    const PATHOLOGY_DEFAULTS = {
        extrasystoles: {
            sves: 0,
            ves: 0
        },

        stElevation: {
            leads: [],
            amplitude: 0.25
        },

        stDepression: {
            leads: [],
            amplitude: 0.15
        },

        bundleBranchBlock: null,
        selected: [],
        avBlock: null,
        axis: "normal",
        rhythm: null
    };

    function normalizePathologies(input = {}) {

        const result = {
            extrasystoles: {
                ...PATHOLOGY_DEFAULTS.extrasystoles
            },

            stElevation: {
                ...PATHOLOGY_DEFAULTS.stElevation
            },

            stDepression: {
                ...PATHOLOGY_DEFAULTS.stDepression
            },

            bundleBranchBlock: null,
            selected: [],
            avBlock: null,
            axis: "normal",
            rhythm: null,
            pacerThreshold: 50
        };

        if (!input || typeof input !== "object") {
            return result;
        }
        result.pacerThreshold = clamp(Number(input.pacerThreshold) || 50, 0, 150);

        if (
            input.extrasystoles &&
            typeof input.extrasystoles === "object"
        ) {
            result.extrasystoles = {
                sves: clamp(
                    Math.round(Number(input.extrasystoles.sves) || 0),
                    0,
                    3
                ),

                ves: clamp(
                    Math.round(Number(input.extrasystoles.ves) || 0),
                    0,
                    3
                )
            };
        }

        if (input.stElevation) {
            result.stElevation = {
                ...result.stElevation,
                ...input.stElevation
            };

            result.stElevation.leads =
                Array.isArray(input.stElevation.leads)
                    ? [...input.stElevation.leads]
                    : [];
        }

        if (input.stDepression) {
            result.stDepression = {
                ...result.stDepression,
                ...input.stDepression
            };

            result.stDepression.leads =
                Array.isArray(input.stDepression.leads)
                    ? [...input.stDepression.leads]
                    : [];
        }

        if (
            ["RBBB", "LBBB"].includes(input.bundleBranchBlock)
        ) {
            result.bundleBranchBlock =
                input.bundleBranchBlock;
        }

        if (Array.isArray(input.selected)) {
            result.selected = input.selected.filter(
                item => typeof item === "string"
            );
        }

        if (
            ["I", "IIA", "IIB", "III"].includes(input.avBlock)
        ) {
            result.avBlock = input.avBlock;
        }

        const allowedAxes = [
            "extreme_left",
            "left",
            "normal",
            "steep",
            "right",
            "extreme_right"
        ];

        if (allowedAxes.includes(input.axis)) {
            result.axis = input.axis;
        }

        const allowedRhythms = [
            "VF_LOW",
            "VF",
            "PVT",
            "P_ASYSTOLE",
            "ASYSTOLE",
            "TORSADES"
        ];

        if (allowedRhythms.includes(input.rhythm)) {
            result.rhythm = input.rhythm;
        }

        // --------------------------------------
        // INFARKT-MORPHOLOGIE
        // --------------------------------------

        function addElevation(leads, amplitude = 0.35) {

            result.stElevation.leads = [
                ...new Set([
                    ...result.stElevation.leads,
                    ...leads
                ])
            ];

            result.stElevation.amplitude = Math.max(
                Number(result.stElevation.amplitude) || 0,
                amplitude
            );
        }

        function addDepression(leads, amplitude = 0.20) {

            result.stDepression.leads = [
                ...new Set([
                    ...result.stDepression.leads,
                    ...leads
                ])
            ];

            result.stDepression.amplitude = Math.max(
                Number(result.stDepression.amplitude) || 0,
                amplitude
            );
        }

        const selected = result.selected;

        if (selected.includes("stAnterior")) {
            addElevation(
                ["V1", "V2", "V3", "V4"],
                0.35
            );

            addDepression(
                ["II", "III", "aVF"],
                0.18
            );
        }

        if (selected.includes("stInferior")) {
            addElevation(
                ["II", "III", "aVF"],
                0.35
            );

            addDepression(
                ["I", "aVL"],
                0.20
            );
        }

        if (selected.includes("stLateral")) {
            addElevation(
                ["I", "aVL", "V5", "V6"],
                0.35
            );

            addDepression(
                ["III", "aVF"],
                0.18
            );
        }

        if (selected.includes("stHighLateral")) {
            addElevation(
                ["I", "aVL"],
                0.35
            );

            addDepression(
                ["III", "aVF"],
                0.18
            );
        }

        if (selected.includes("stAnterolateral")) {
            addElevation(
                ["I", "aVL", "V3", "V4", "V5", "V6"],
                0.35
            );

            addDepression(
                ["II", "III", "aVF"],
                0.18
            );
        }

        if (selected.includes("stInferolateral")) {
            addElevation(
                ["II", "III", "aVF", "V5", "V6"],
                0.35
            );

            addDepression(
                ["aVL"],
                0.20
            );
        }

        if (selected.includes("stPosterior")) {
            addDepression(
                ["V1", "V2", "V3"],
                0.25
            );
        }

        if (selected.includes("stDepression")) {
            addDepression(
                ["I", "II", "V4", "V5", "V6"],
                0.18
            );
        }

        return result;
    }

    window.setLB15ECGPathologies = function (input) {

        ecgPathologies = normalizePathologies(input);

        resetMeasuredHeartRate();
        currentHeartRate = getNextSimulatedHeartRate();
        pendingPlethEvents.length = 0;
        updateAtrialRateForRhythm();
        if (lb15PacerState.active && lb15PacerState.capture) {
            heartRate = lb15PacerState.rate;
            currentHeartRate = lb15PacerState.rate;
        }

        updateAllPaths();

        console.log(
            "LB15: EKG-Pathologien gesetzt:",
            ecgPathologies
        );
    };

    window.addLB15ECGPathologies = function (input) {

        const merged = {
            ...ecgPathologies,
            ...input
        };

        if (
            input.extrasystoles &&
            ecgPathologies.extrasystoles
        ) {
            merged.extrasystoles = {
                ...ecgPathologies.extrasystoles,
                ...input.extrasystoles
            };
        }

        if (
            input.stElevation &&
            ecgPathologies.stElevation
        ) {
            merged.stElevation = {
                ...ecgPathologies.stElevation,
                ...input.stElevation
            };
        }

        if (
            input.stDepression &&
            ecgPathologies.stDepression
        ) {
            merged.stDepression = {
                ...ecgPathologies.stDepression,
                ...input.stDepression
            };
        }

        ecgPathologies = normalizePathologies(merged);

        resetMeasuredHeartRate();
        currentHeartRate = getNextSimulatedHeartRate();
        pendingPlethEvents.length = 0;
        updateAtrialRateForRhythm();

        updateAllPaths();
    };

    window.clearLB15ECGPathologies = function () {

        ecgPathologies = normalizePathologies({});

        resetMeasuredHeartRate();
        currentHeartRate = heartRate;
        pendingPlethEvents.length = 0;
        updateAtrialRateForRhythm();

        updateAllPaths();

        console.log("LB15: Alle EKG-Pathologien entfernt.");
    };

    window.getLB15ECGPathologies = function () {

        return JSON.parse(
            JSON.stringify(ecgPathologies)
        );
    };

    // ==========================================
    // ABLEITUNG AUSWÄHLEN
    // ==========================================

    window.setLB15ECGLead = function (lead) {

        const normalized = String(lead).toUpperCase();

        if (!LEAD_NAMES.includes(normalized)) {
            console.error(
                "LB15: Unbekannte EKG-Ableitung:",
                lead
            );

            return;
        }

        selectedECGLead = normalized;

        updateAllPaths();

        console.log(
            "LB15: Monitor-EKG auf Ableitung",
            selectedECGLead,
            "gestellt."
        );
    };

    window.getLB15ECGLead = function () {
        return selectedECGLead;
    };

    // ==========================================
    // GLOBALE VARIABLEN
    // ==========================================

    let svgWidth = 500;
    let svgHeight = 50;

    let heartRate = 73;
    let currentHeartRate = 73;
    let respiratoryRate = CONFIG.respiratoryRate;
    let lb15PacerState = { active: false, sync: false, current: 0, rate: 70, capture: false };
    let heartRateBeforePacing = null;

    window.setLB15ECGPacerState = function (state = {}) {
        const wasActive = !!lb15PacerState.active;
        const wasCapturing = wasActive && !!lb15PacerState.capture;
        lb15PacerState = {
            active: !!state.active,
            sync: !!state.sync,
            current: clamp(Number(state.current) || 0, 0, 200),
            rate: clamp(Number(state.rate) || 70, 30, 180),
            capture: !!state.capture
        };
        if (lb15PacerState.active && lb15PacerState.capture) {
            if (!wasCapturing) heartRateBeforePacing = heartRate;
            heartRate = lb15PacerState.rate;
            currentHeartRate = lb15PacerState.rate;
            updateAtrialRateForRhythm();
        } else if (wasActive && heartRateBeforePacing !== null) {
            heartRate = heartRateBeforePacing;
            heartRateBeforePacing = null;
            currentHeartRate = getNextSimulatedHeartRate();
            updateAtrialRateForRhythm();
        }
    };

    let cardiacPhase = 0;
    let atrialPhase = 0;
    let atrialRate = 80;
    let respiratoryPhase = 0;
    let currentArterialAmplitude = 22;

    let simulationTime = 0;
    let simulationPaused = false;
    let lastQrsEventTime = null;

    // Wird von der Dozenten-Pausensteuerung über lb15.js aufgerufen.
    // Der Animationsloop bleibt registriert, die EKG-Zeit schreitet aber
    // während einer Pause nicht weiter.
    window.setLB15ECGPaused = function (paused) {
        simulationPaused = !!paused;
        lastTimestamp = null;
    };

    const cardiacHistory = [];
    const pendingPlethEvents = [];

    const CARDIAC_HISTORY_SECONDS = 35;

    function resetMeasuredHeartRate() {

        lastQrsEventTime = null;

        window.dispatchEvent(new CustomEvent("lb15:heart-rate", {
            detail: { irregular: false }
        }));
    }

    let sweepPosition = 0;

    let lastTimestamp = null;
    let lastValueCheck = 0;

    let sweepBars = [];

    let heartRateElement;
    let co2Element;
    let bpElement;
    let spo2Element;

    // ==========================================
    // KURVENSICHTBARKEIT
    // ==========================================

    const curveVisibility = {
        ecg: true,
        spo2: true,
        co2: true,
        af: true,
        rr: true
    };

    // Kapnografie-Pathologie: reine Kurvenmorphologie, keine Änderung
    // des numerischen ETCO2-Wertes oder der Atemfrequenz.
    let capnographyPathology = "normal";
    window.setLB15CapnographyPathology = function (pathology) {
        const allowed = ["normal", "obstruction", "cuff_leak", "patient_effort"];
        if (allowed.includes(pathology)) {
            capnographyPathology = pathology;
        }
    };

    // ==========================================
    // HILFSFUNKTIONEN
    // ==========================================

    function modulo(value, divisor) {
        return ((value % divisor) + divisor) % divisor;
    }

    function isPulselessRhythm() {

        return (
            ecgPathologies.rhythm === "PVT" ||
            ecgPathologies.rhythm === "TORSADES" ||
            ecgPathologies.rhythm === "VF" ||
            ecgPathologies.rhythm === "VF_LOW" ||
            ecgPathologies.rhythm === "ASYSTOLE" ||
            ecgPathologies.rhythm === "P_ASYSTOLE"
        );
    }

    function getBeatState(absolutePhase) {

        const beatNumber = Math.floor(absolutePhase);
        const rhythm = ecgPathologies.rhythm;
        const avBlock = ecgPathologies.avBlock;

        let hasQRS = true;
        let qrsPosition = avBlock === "I" ? 0.425 : 0.385;

        // Bei erfolgreichem Capture erzeugt jeder Pacing-Impuls einen QRS.
        // AV-Überleitungsstörungen dürfen die stimulierten Kammerkomplexe
        // deshalb nicht mehr auslassen.
        if (lb15PacerState.active && lb15PacerState.capture) {
            return {
                beatNumber,
                hasQRS: true,
                qrsPosition: 0.385
            };
        }

        if (
            ["ASYSTOLE", "P_ASYSTOLE", "VF", "VF_LOW"].includes(rhythm)
        ) {
            hasQRS = false;
        }

        if (avBlock === "IIA" && beatNumber % 3 === 2) {
            hasQRS = false;
        }

        if (avBlock === "IIB" && beatNumber % 3 !== 0) {
            hasQRS = false;
        }

        return {
            beatNumber,
            hasQRS,
            qrsPosition
        };
    }

    function isIrregularRhythm() {

        const selected = ecgPathologies.selected || [];

        return (
            selected.includes("af") ||
            selected.includes("flutter") ||
            ecgPathologies.rhythm === "TORSADES"
        );
    }

    function getNextSimulatedHeartRate() {

        // Bei Capture bestimmt die eingestellte Pacing-Frequenz den tatsächlichen
        // Abstand der stimulierten QRS-Komplexe – unabhängig von der Grundpathologie.
        if (lb15PacerState.active && lb15PacerState.capture) {
            return clamp(lb15PacerState.rate, 20, 300);
        }

        const selected = ecgPathologies.selected || [];

        /*
         * Monomorphe pulslose VT:
         * Feste Frequenz von 300/min.
         */

        if (ecgPathologies.rhythm === "PVT") {
            return 300;
        }

        if (ecgPathologies.rhythm === "TORSADES") {

            return clamp(
                210 + Math.random() * 30,
                200,
                250
            );
        }

        if (ecgPathologies.avBlock === "III") {
            return clamp(heartRate * 0.30, 1, 300);
        }

        if (selected.includes("af")) {
            return clamp(
                heartRate * (0.72 + Math.random() * 0.56),
                20,
                300
            );
        }

        return clamp(heartRate, 20, 300);
    }

    function updateAtrialRateForRhythm() {

        const selected = ecgPathologies.selected || [];

        if (
            ecgPathologies.rhythm === "TORSADES" ||
            ecgPathologies.rhythm === "PVT"
        ) {
            atrialRate = 0;
        } else if (selected.includes("flutter")) {
            atrialRate = 300;
        } else if (selected.includes("af")) {
            atrialRate = 360;
        } else if (ecgPathologies.avBlock === "III") {
            atrialRate = heartRate;
        } else {
            atrialRate = heartRate;
        }
    }

    function advanceOtherPhases(deltaTime) {

        const dt = Math.max(0, deltaTime);

        updateAtrialRateForRhythm();

        atrialPhase += dt * atrialRate / 60;
        respiratoryPhase += dt * respiratoryRate / 60;
    }

    function advanceCardiacPhase(deltaTime) {

        let remaining = Math.max(0, deltaTime);
        const startPhase = cardiacPhase;

        while (remaining > 0) {

            const rate = Math.max(
                1,
                currentHeartRate || heartRate
            );

            const phaseInBeat = modulo(cardiacPhase, 1);

            const timeToBoundary =
                (1 - phaseInBeat) * 60 / rate;

            if (remaining < timeToBoundary) {

                cardiacPhase += remaining * rate / 60;
                remaining = 0;

            } else {

                cardiacPhase += timeToBoundary * rate / 60;
                remaining -= timeToBoundary;

                currentHeartRate = getNextSimulatedHeartRate();
            }
        }

        return cardiacPhase - startPhase;
    }

    function storeCardiacHistory() {

        cardiacHistory.push({
            time: simulationTime,
            cardiacPhase,
            atrialPhase,
            respiratoryPhase,
            heartRate: currentHeartRate,
            atrialRate
        });

        const cutoff = simulationTime - CARDIAC_HISTORY_SECONDS;

        while (
            cardiacHistory.length > 2 &&
            cardiacHistory[1].time < cutoff
        ) {
            cardiacHistory.shift();
        }
    }

    /*
     * Das 12-Kanal-Overlay benötigt beim Öffnen bereits bis zu neun
     * Sekunden Verlauf. Die Simulation selbst startet weiterhin bei
     * Zeit 0; nur die Historie wird rückwärts mit dem initialen Zustand
     * gefüllt. So entsteht vom ersten Frame an ein plausibler Rhythmus,
     * ohne Audio- oder Simulationsereignisse künstlich auszulösen.
     */
    function prefillCardiacHistory(duration = CONFIG.twelveLead.rhythmDuration) {

        cardiacHistory.length = 0;

        const safeDuration = Math.max(0, Number(duration) || 0);
        const initialRate = Math.max(1, currentHeartRate || heartRate || 1);
        const initialAtrialRate = Math.max(0, atrialRate || 0);
        const initialRespiratoryRate = Math.max(0, respiratoryRate || 0);
        const startTime = simulationTime - safeDuration;
        const offset = startTime - simulationTime;

        cardiacHistory.push({
            time: startTime,
            cardiacPhase: cardiacPhase + offset * initialRate / 60,
            atrialPhase: atrialPhase + offset * initialAtrialRate / 60,
            respiratoryPhase: respiratoryPhase + offset * initialRespiratoryRate / 60,
            heartRate: currentHeartRate,
            atrialRate: initialAtrialRate
        });

        cardiacHistory.push({
            time: simulationTime,
            cardiacPhase,
            atrialPhase,
            respiratoryPhase,
            heartRate: currentHeartRate,
            atrialRate: initialAtrialRate
        });
    }

    function getCardiacStateAt(targetTime) {

        if (!cardiacHistory.length) {
            return {
                cardiacPhase,
                atrialPhase,
                respiratoryPhase,
                heartRate: currentHeartRate,
                atrialRate
            };
        }

        if (targetTime <= cardiacHistory[0].time) {
            return cardiacHistory[0];
        }

        const last = cardiacHistory[cardiacHistory.length - 1];

        if (targetTime >= last.time) return last;

        let low = 0;
        let high = cardiacHistory.length - 1;

        while (low + 1 < high) {
            const middle = (low + high) >> 1;

            if (cardiacHistory[middle].time <= targetTime) {
                low = middle;
            } else {
                high = middle;
            }
        }

        const a = cardiacHistory[low];
        const b = cardiacHistory[high];

        const span = b.time - a.time;
        const ratio = span > 0
            ? (targetTime - a.time) / span
            : 0;

        return {
            cardiacPhase:
                a.cardiacPhase +
                (b.cardiacPhase - a.cardiacPhase) * ratio,

            atrialPhase:
                a.atrialPhase +
                (b.atrialPhase - a.atrialPhase) * ratio,

            respiratoryPhase:
                a.respiratoryPhase +
                (b.respiratoryPhase - a.respiratoryPhase) * ratio,

            heartRate: b.heartRate,
            atrialRate: b.atrialRate
        };
    }

    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    function smoothstep(value) {
        return value * value * (3 - 2 * value);
    }

    function gaussian(x, center, width, height) {

        return height * Math.exp(
            -Math.pow(x - center, 2) /
            (2 * width * width)
        );
    }

    function readNumber(element, fallback) {

        if (!element) return fallback;

        const value = parseFloat(
            element.textContent.replace(",", ".")
        );

        return Number.isFinite(value) ? value : fallback;
    }

    function readBloodPressure() {

        if (!bpElement) {
            return {
                systolic: 120,
                diastolic: 80
            };
        }

        const values = bpElement.textContent.match(/\d+/g);

        if (!values || values.length < 2) {
            return {
                systolic: 120,
                diastolic: 80
            };
        }

        return {
            systolic: parseInt(values[0], 10),
            diastolic: parseInt(values[1], 10)
        };
    }

    // ==========================================
    // AUDIO-EREIGNISSE
    // ==========================================

    function dispatchAudioEvent(name, eventTime = simulationTime) {

        const spo2 = readNumber(spo2Element, 98);

        window.dispatchEvent(
            new CustomEvent(`lb15:${name}`, {
                detail: {
                    spo2,
                    simulationTime: eventTime
                }
            })
        );
    }

    function checkCardiacAudio(
        previous,
        current,
        frameStartTime,
        frameEndTime
    ) {

        if (current <= previous) return;

        const firstBeat = Math.max(0, Math.floor(previous) - 1);
        const lastBeat = Math.floor(current);

        const phaseSpan = current - previous;
        const timeSpan = frameEndTime - frameStartTime;

        for (let beat = firstBeat; beat <= lastBeat; beat++) {

            const state = getBeatState(beat + 0.5);

            if (!state.hasQRS) continue;

            const qrsEventPhase = beat + state.qrsPosition;

            if (
                previous < qrsEventPhase &&
                current >= qrsEventPhase
            ) {

                const ratio = clamp(
                    (qrsEventPhase - previous) / phaseSpan,
                    0,
                    1
                );

                const qrsTime =
                    frameStartTime + timeSpan * ratio;

                // Elektrische QRS-Aktivität bleibt hörbar.
                dispatchAudioEvent("qrs", qrsTime);

                if (lastQrsEventTime !== null) {

                    const rrInterval =
                        qrsTime - lastQrsEventTime;

                    if (rrInterval > 0) {

                        const measuredRate =
                            clamp(60 / rrInterval, 20, 300);

                        window.dispatchEvent(
                            new CustomEvent("lb15:heart-rate", {
                                detail: {
                                    rate: Math.round(measuredRate),
                                    irregular: isIrregularRhythm(),
                                    simulationTime: qrsTime
                                }
                            })
                        );
                    }
                }

                lastQrsEventTime = qrsTime;

                /*
                 * Bei pVT und Torsade wird kein mechanischer Puls
                 * erzeugt. Deshalb darf hier auch kein Pleth-Ton
                 * in die Warteschlange gelangen.
                 */

                if (!isPulselessRhythm()) {

                    pendingPlethEvents.push(
                        qrsTime + CONFIG.spo2.pulseTransitTime
                    );
                }
            }
        }

        while (
            pendingPlethEvents.length &&
            pendingPlethEvents[0] <= frameEndTime
        ) {

            const pulseTime = pendingPlethEvents.shift();

            dispatchAudioEvent("pleth", pulseTime);
        }
    }

    // ==========================================
    // EKG-GRUNDLAGE
    // ==========================================

    function getBundleBranchBlock() {
        return ecgPathologies.bundleBranchBlock;
    }

    function getQRSWidth() {

        const block = getBundleBranchBlock();

        if (block === "RBBB" || block === "LBBB") {
            return 1.65;
        }

        if (
            (ecgPathologies.selected || [])
                .includes("hyperkalemia")
        ) {
            return 1.45;
        }

        return 1;
    }

    function getLeadSTChange(lead) {

        let change = 0;

        const elevation = ecgPathologies.stElevation;
        const depression = ecgPathologies.stDepression;

        if (
            elevation &&
            elevation.leads.includes(lead)
        ) {
            change += Number(elevation.amplitude) || 0;
        }

        if (
            depression &&
            depression.leads.includes(lead)
        ) {
            change -= Number(depression.amplitude) || 0;
        }

        return clamp(change, -1, 1);
    }

    // ==========================================
    // INFARKT-QRS-MORPHOLOGIE
    // ==========================================

    function getInfarctLeadEffects(lead) {

        const selected = ecgPathologies.selected || [];

        const effects = {
            pathologicalQ: false,
            rReduction: 1,
            posteriorTallR: false
        };

        const infarctTerritories = {
            stAnterior: ["V1", "V2", "V3", "V4"],
            stInferior: ["II", "III", "aVF"],
            stLateral: ["I", "aVL", "V5", "V6"],
            stHighLateral: ["I", "aVL"],
            stAnterolateral: [
                "I", "aVL", "V3", "V4", "V5", "V6"
            ],
            stInferolateral: [
                "II", "III", "aVF", "V5", "V6"
            ]
        };

        for (
            const [pathology, leads]
            of Object.entries(infarctTerritories)
        ) {

            if (
                selected.includes(pathology) &&
                leads.includes(lead)
            ) {

                effects.pathologicalQ = true;

                effects.rReduction = Math.min(
                    effects.rReduction,
                    0.45
                );
            }
        }

        if (
            selected.includes("stPosterior") &&
            ["V1", "V2", "V3"].includes(lead)
        ) {
            effects.posteriorTallR = true;
        }

        return effects;
    }

    // ==========================================
    // SCHENKELBLOCK-MORPHOLOGIE
    // ==========================================

    function calculateBundleBranchBlock(phase, lead) {

        const block = getBundleBranchBlock();

        if (!block) return 0;

        let signal = 0;

        if (block === "RBBB") {

            if (lead === "V1" || lead === "V2") {

                signal += gaussian(
                    phase,
                    0.455,
                    0.022,
                    lead === "V1" ? 0.55 : 0.30
                );
            }

            if (
                ["I", "aVL", "V5", "V6"].includes(lead)
            ) {

                signal -= gaussian(
                    phase,
                    0.455,
                    0.025,
                    0.25
                );
            }
        }

        if (block === "LBBB") {

            if (
                ["I", "aVL", "V5", "V6"].includes(lead)
            ) {

                signal += gaussian(
                    phase,
                    0.415,
                    0.030,
                    0.28
                );

                signal += gaussian(
                    phase,
                    0.455,
                    0.025,
                    0.18
                );
            }

            if (["V1", "V2"].includes(lead)) {

                signal -= gaussian(
                    phase,
                    0.425,
                    0.035,
                    0.50
                );
            }
        }

        return signal;
    }

    // ==========================================
    // ST-STRECKEN-VERÄNDERUNGEN
    // ==========================================

    function calculateSTChange(
        phase,
        lead,
        qrsPosition = 0.385
    ) {

        const amount = getLeadSTChange(lead);

        if (amount === 0) return 0;

        const start = qrsPosition + 0.050;
        const end = qrsPosition + 0.240;

        if (phase < start || phase > end) {
            return 0;
        }

        const position =
            (phase - start) / (end - start);

        const rise = smoothstep(
            clamp(position / 0.12, 0, 1)
        );

        const fall = 1 - smoothstep(
            clamp((position - 0.75) / 0.25, 0, 1)
        );

        return amount * rise * fall;
    }

    // ==========================================
    // PULSLOSE MONOMORPHE VT
    // ==========================================

    function calculatePulselessVT(phase, lead, beatState) {

        const qrsPosition = beatState.qrsPosition;
        const leadFactor = VT_LEAD_FACTORS[lead] ?? 1;

        /*
         * Monomorphe pulslose VT:
         *
         * - feste Frequenz von 300/min
         * - regelmäßige QRS-Abstände
         * - gleichbleibende QRS-Morphologie
         * - verbreiterte, mehrphasige Komplexe
         * - keine P-Wellen
         *
         * Bei 300/min beträgt ein Zyklus nur 200 ms.
         * Die Repolarisation wird deshalb in den breiten
         * Komplex integriert und keine separate T-Welle
         * dargestellt.
         */

        if (!beatState.hasQRS) {
            return 0;
        }

        const initialDeflection = gaussian(
            phase,
            qrsPosition - 0.060,
            0.035,
            -0.38 * leadFactor
        );

        const mainDeflection = gaussian(
            phase,
            qrsPosition,
            0.052,
            1.35 * leadFactor
        );

        const terminalDeflection = gaussian(
            phase,
            qrsPosition + 0.075,
            0.045,
            -0.92 * leadFactor
        );

        const lateTerminal = gaussian(
            phase,
            qrsPosition + 0.125,
            0.035,
            0.30 * leadFactor
        );

        return (
            initialDeflection +
            mainDeflection +
            terminalDeflection +
            lateTerminal
        );
    }

    // ==========================================
    // TORSADES DE POINTES
    // ==========================================

    function calculateTorsades(absolutePhase, phase, lead) {

        const qrsPosition = 0.385;

        const leadAngle =
            TORSADES_LEAD_ANGLES[lead] ?? 0;

        /*
         * TORSADES DE POINTES
         *
         * Charakteristisch:
         *
         * - polymorphe ventrikuläre Tachykardie
         * - kontinuierliche Änderung der QRS-Achse
         * - wechselnde Polarität
         * - zunehmende und wieder abnehmende Amplitude
         * - spindelförmiges Crescendo-Decrescendo-Muster
         */

        // --------------------------------------
        // 1. ROTATION DER ELEKTRISCHEN ACHSE
        // --------------------------------------

        /*
         * Eine vollständige Rotation über acht Schläge.
         * Dadurch verändert sich die QRS-Polarität
         * kontinuierlich von Schlag zu Schlag.
         */

        const rotationSpeed = (Math.PI * 2) / 8;

        const axisAngle =
            absolutePhase * rotationSpeed;

        // --------------------------------------
        // 2. SPINDELFÖRMIGE AMPLITUDE
        // --------------------------------------

        /*
         * Die Amplitude wächst über vier Schläge an
         * und nimmt über die folgenden vier Schläge
         * wieder ab.
         *
         * Anschließend beginnt die nächste Spindel.
         */

        const spindlePhase = modulo(absolutePhase, 8);

        const spindleEnvelope =
            Math.pow(
                Math.sin(
                    Math.PI * spindlePhase / 8
                ),
                1.15
            );

        /*
         * Mindestamplitude verhindert, dass die
         * Kurve zwischen zwei Spindeln vollständig
         * verschwindet.
         */

        const envelope =
            0.12 + 0.88 * spindleEnvelope;

        // --------------------------------------
        // 3. ABLEITUNGSPROJEKTIONEN
        // --------------------------------------

        /*
         * Unterschiedliche Projektionen erzeugen
         * die wechselnde QRS-Form und Polarität.
         */

        const initialProjection = Math.cos(
            axisAngle - 0.90 - leadAngle
        );

        const mainProjection = Math.cos(
            axisAngle - leadAngle
        );

        const terminalProjection = Math.cos(
            axisAngle + 0.95 - leadAngle
        );

        const lateProjection = Math.cos(
            axisAngle + 1.65 - leadAngle
        );

        // --------------------------------------
        // 4. BREITE POLYMORPHE QRS-KOMPLEXE
        // --------------------------------------

        const initialDeflection = gaussian(
            phase,
            qrsPosition - 0.085,
            0.050,
            0.48 * initialProjection
        );

        const mainDeflection = gaussian(
            phase,
            qrsPosition - 0.015,
            0.068,
            1.20 * mainProjection
        );

        const terminalDeflection = gaussian(
            phase,
            qrsPosition + 0.075,
            0.058,
            -0.92 * terminalProjection
        );

        const lateTerminal = gaussian(
            phase,
            qrsPosition + 0.145,
            0.045,
            0.42 * lateProjection
        );

        // --------------------------------------
        // 5. LEICHTE GRUNDLINIENBEWEGUNG
        // --------------------------------------

        const baselineWander =
            Math.sin(
                absolutePhase * 0.75 +
                leadAngle
            ) * 0.012;

        // --------------------------------------
        // 6. GESAMTSIGNAL
        // --------------------------------------

        const qrs =
            initialDeflection +
            mainDeflection +
            terminalDeflection +
            lateTerminal;

        return (
            qrs * envelope +
            baselineWander
        );
    }

    // ==========================================
    // ABLEITUNGSSPEZIFISCHE EKG-MORPHOLOGIE
    // ==========================================

    function calculateLeadSignal(
        phase,
        lead,
        atrialAbsolutePhase = phase
    ) {

        const absolutePhase = phase;
        phase = modulo(absolutePhase, 1);

        const morphology =
            LEAD_MORPHOLOGY[lead] ||
            LEAD_MORPHOLOGY.II;

        const selected = ecgPathologies.selected || [];

        const rhythm = ecgPathologies.rhythm;
        const avBlock = ecgPathologies.avBlock;

        const beatState = getBeatState(absolutePhase);

        // Transkutanes ventrikuläres Pacing: schmaler Stimulationsspike,
        // anschließend bei Capture ein verbreiterter ventrikulärer Komplex.
        if (lb15PacerState.active && lb15PacerState.capture) {
            const p = modulo(absolutePhase, 1);
            const scale = lead === "II" || lead === "II-long" ? 1 : 0.78;
            const spike = gaussian(p, 0.185, 0.0022, 1.35 * scale);
            const qrs = gaussian(p, 0.225, 0.026, -0.28 * scale)
                + gaussian(p, 0.255, 0.042, 1.05 * scale)
                + gaussian(p, 0.315, 0.030, -0.48 * scale);
            const st = gaussian(p, 0.405, 0.055, -0.12 * scale);
            const t = gaussian(p, 0.535, 0.075, -0.48 * scale);
            return spike + qrs + st + t;
        }

        let signal = 0;
        let atrialActivity = 0;

        if (rhythm === "ASYSTOLE") {
            return 0;
        }

        if (rhythm === "VF" || rhythm === "VF_LOW") {

            const amplitude =
                rhythm === "VF_LOW" ? 0.035 : 0.22;

            return (
                Math.sin(phase * Math.PI * 2 * 13) * amplitude +
                Math.sin(phase * Math.PI * 2 * 23) * amplitude * 0.45 +
                Math.sin(phase * Math.PI * 2 * 7) * amplitude * 0.3
            );
        }

        // ==========================================
        // PULSLOSE VENTRIKULÄRE TACHYKARDIE
        // ==========================================

        if (rhythm === "PVT") {

            return calculatePulselessVT(
                phase,
                lead,
                beatState
            );
        }

        // ==========================================
        // TORSADES DE POINTES
        // ==========================================

        if (rhythm === "TORSADES") {

            return calculateTorsades(
                absolutePhase,
                phase,
                lead
            );
        }

        const pAbsent =
            selected.includes("af") ||
            selected.includes("flutter") ||
            rhythm === "PVT" ||
            rhythm === "VF" ||
            rhythm === "VF_LOW" ||
            rhythm === "TORSADES";

        if (!pAbsent) {

            let pAmplitude = morphology.p;
            let pWidth = 0.035;
            let pPosition = 0.17;

            if (selected.includes("pAtrial")) {
                pWidth = 0.055;
            }

            if (selected.includes("pPulmonale")) {
                pAmplitude *= 1.8;
            }

            if (avBlock === "I") {
                pPosition = 0.14;
            }

            if (rhythm === "P_ASYSTOLE") {
                pAmplitude *= 1.4;
            }

            const pWavePhase = avBlock === "III"
                ? modulo(atrialAbsolutePhase, 1)
                : phase;

            signal += gaussian(
                pWavePhase,
                pPosition,
                pWidth,
                pAmplitude
            );
        }

        if (selected.includes("flutter")) {

            const flutterPhase =
                modulo(atrialAbsolutePhase, 1);

            const sawtooth = 1 - 2 * flutterPhase;

            atrialActivity = sawtooth * 0.18;
        }

        if (selected.includes("af")) {

            const fibrillationPhase =
                atrialAbsolutePhase * Math.PI * 2;

            atrialActivity =
                Math.sin(fibrillationPhase) * 0.060 +
                Math.sin(fibrillationPhase * 1.73 + 0.8) * 0.035 +
                Math.sin(fibrillationPhase * 2.31 + 2.1) * 0.020;
        }

        if (rhythm === "P_ASYSTOLE") {
            return signal;
        }

        const skipQRS = !beatState.hasQRS;

        const axisFactors = {

            extreme_left: {
                I: 0.35, II: -0.35, III: -0.75,
                aVL: 0.65, aVF: -0.75
            },

            left: {
                I: 0.9, II: 0.25, III: -0.45,
                aVL: 0.55, aVF: -0.25
            },

            normal: {
                I: 1, II: 1, III: 1,
                aVL: 1, aVF: 1
            },

            steep: {
                I: 0.75, II: 1.1, III: 1.25,
                aVL: 0.4, aVF: 1.3
            },

            right: {
                I: -0.25, II: 0.5, III: 1.0,
                aVL: -0.45, aVF: 0.9
            },

            extreme_right: {
                I: -0.7, II: -0.2, III: 0.8,
                aVL: -0.8, aVF: 0.25
            }
        };

        const axisFactor =
            axisFactors[ecgPathologies.axis]?.[lead] ?? 1;

        if (!skipQRS) {

            const qrsWidth = getQRSWidth();

            let q = morphology.q;
            let r = morphology.r;
            let s = morphology.s;

            const infarct = getInfarctLeadEffects(lead);

            q *= axisFactor;
            r *= axisFactor;
            s *= axisFactor;

            // ==========================================
            // ELEKTRISCHE ALTERNANS
            // ==========================================

            let alternansFactor = 1;

            if (
                selected.includes("electricalAlternans") &&
                rhythm !== "TORSADES"
            ) {
                alternansFactor =
                    beatState.beatNumber % 2 === 1
                        ? 0.55
                        : 1;
            }

            q *= alternansFactor;
            r *= alternansFactor;
            s *= alternansFactor;

            let qWidth = 0.009 * qrsWidth;

            if (infarct.pathologicalQ) {

                q = -Math.max(
                    Math.abs(q),
                    Math.abs(morphology.r) * 0.40
                );

                qWidth = 0.020 * qrsWidth;
            }

            r *= infarct.rReduction;

            if (infarct.posteriorTallR) {
                r *= 2.0;
            }

            const qrsPosition = beatState.qrsPosition;

            signal += gaussian(
                phase,
                qrsPosition - 0.020,
                qWidth,
                q
            );

            signal += gaussian(
                phase,
                qrsPosition,
                0.008 * qrsWidth,
                r
            );

            signal += gaussian(
                phase,
                qrsPosition + 0.025,
                0.012 * qrsWidth,
                s
            );

            signal += calculateBundleBranchBlock(
                phase - (beatState.qrsPosition - 0.385),
                lead
            );

            // ==========================================
            // EXTRASYSTOLEN
            // ==========================================

            const extras = ecgPathologies.extrasystoles || {};

            const svesLevel = clamp(
                Number(extras.sves) || 0,
                0,
                3
            );

            const vesLevel = clamp(
                Number(extras.ves) || 0,
                0,
                3
            );

            const ectopicIntervals = {
                1: 8,
                2: 5,
                3: 3
            };

            const svesInterval = ectopicIntervals[svesLevel];
            const vesInterval = ectopicIntervals[vesLevel];

            // --------------------------------------
            // SUPRAVENTRIKULÄRE EXTRASYSTOLE
            // --------------------------------------

            if (
                svesLevel > 0 &&
                (beatState.beatNumber + 1) % svesInterval === 0
            ) {

                signal += gaussian(
                    phase,
                    0.715,
                    0.025,
                    morphology.p * 0.65
                );

                signal += gaussian(
                    phase,
                    0.775,
                    0.012,
                    morphology.r * 0.72 * axisFactor
                );

                signal += gaussian(
                    phase,
                    0.798,
                    0.018,
                    morphology.s * 0.65 * axisFactor
                );
            }

            // --------------------------------------
            // VENTRIKULÄRE EXTRASYSTOLE
            // --------------------------------------

            if (
                vesLevel > 0 &&
                (beatState.beatNumber + 1) % vesInterval === 0
            ) {

                signal += gaussian(
                    phase,
                    0.765,
                    0.040,
                    -morphology.r * 0.95 * axisFactor
                );

                signal += gaussian(
                    phase,
                    0.805,
                    0.032,
                    morphology.s * 0.85 * axisFactor
                );
            }
        }

        // ==========================================
        // T-WELLE UND KALIUMVERÄNDERUNGEN
        // ==========================================

        if (!skipQRS) {

            let tAmplitude = morphology.t;
            let tWidth = 0.065;

            if (selected.includes("hypokalemia")) {

                tAmplitude *= 0.45;
                tWidth = 0.075;

                signal += gaussian(
                    phase,
                    beatState.qrsPosition + 0.47,
                    0.035,
                    morphology.t * 0.48
                );
            }

            if (selected.includes("hyperkalemia")) {

                tAmplitude *= 1.75;
                tWidth = 0.045;
            }

            const tPosition =
                beatState.qrsPosition + 0.295;

            signal += gaussian(
                phase,
                tPosition,
                tWidth,
                tAmplitude
            );

            if (selected.includes("hypokalemia")) {

                signal += gaussian(
                    phase,
                    beatState.qrsPosition + 0.25,
                    0.035,
                    -0.10
                );
            }

            signal += calculateSTChange(
                phase,
                lead,
                beatState.qrsPosition
            );
        }

        if (
            selected.includes("af") ||
            selected.includes("flutter")
        ) {

            let atrialVisibility = 1;

            if (!skipQRS) {

                const qrsDistance = Math.abs(
                    phase - beatState.qrsPosition
                );

                atrialVisibility = smoothstep(
                    clamp(
                        (qrsDistance - 0.055) / 0.055,
                        0,
                        1
                    )
                );
            }

            signal += atrialActivity * atrialVisibility;
        }

        if (lb15PacerState.active) {
            signal += gaussian(
                modulo(absolutePhase, 1),
                0.185,
                0.0022,
                1.2
            );
        }

        return signal;
    }

    // ==========================================
    // GEMEINSAME MONITOR-ZEITBASIS
    // ==========================================

    function getHistoricalState(targetTime) {

        if (!cardiacHistory.length) return null;

        // Rückwärts gefüllte Startwerte sind ausschließlich für das
        // 12-Kanal-Overlay gedacht. Andere Monitor-Kurven behalten ihr
        // bisheriges Verhalten vor dem Simulationsstart bei.
        if (targetTime < 0) return null;

        if (targetTime < cardiacHistory[0].time) {
            return null;
        }

        return getCardiacStateAt(targetTime);
    }

    // ==========================================
    // EKG-AUSDRUCK
    // ==========================================

    window.getLB15ECGRecordLeadPaths = function (options = {}) {

        const mode = Number(options.mode) === 12 ? 12 : 6;

        const shortDuration = 2.5;
        const longDuration = 10;

        const width = 600;
        const height = 70;
        const baseline = 36;

        const samplesPerPath = 600;

        if (
            !cardiacHistory.length ||
            simulationTime < longDuration ||
            typeof calculateLeadSignal !== "function"
        ) {
            return null;
        }

        const paths = {};

        function makeLeadPath(lead, duration) {

            const samples = samplesPerPath;

            const startTime = simulationTime - duration;
            const points = [];

            for (let i = 0; i <= samples; i++) {

                const ratio = i / samples;

                const sampleTime =
                    startTime + ratio * duration;

                const state = getHistoricalState(sampleTime);

                const signal = state
                    ? calculateLeadSignal(
                        state.cardiacPhase,
                        lead,
                        state.atrialPhase
                    )
                    : 0;

                const y = clamp(
                    baseline - signal * 23,
                    3,
                    height - 3
                );

                const x = ratio * width;

                points.push(
                    `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`
                );
            }

            return points.join(" ");
        }

        const leads = [
            "I", "II", "III",
            "aVR", "aVL", "aVF",
            "V1", "V2", "V3",
            "V4", "V5", "V6"
        ];

        leads.forEach(lead => {

            if (mode === 6 && lead.startsWith("V")) {
                return;
            }

            paths[lead] = makeLeadPath(
                lead,
                shortDuration
            );
        });

        paths["II-long"] = makeLeadPath(
            "II",
            longDuration
        );

        const pathLengths = Object.values(paths).map(
            path => path.length
        );

        const totalLength = pathLengths.reduce(
            (sum, length) => sum + length,
            0
        );

        if (
            pathLengths.some(length => length > 12000) ||
            totalLength > 100000
        ) {

            console.error(
                "LB15: EKG-Kurven überschreiten die Speichergrenzen.",
                {
                    pathLengths,
                    totalLength
                }
            );

            return null;
        }

        console.debug(
            "LB15: EKG-Kurven erfolgreich vorbereitet.",
            {
                leadCount: Object.keys(paths).length,
                maxPathLength: Math.max(...pathLengths),
                totalLength
            }
        );

        return paths;
    };

    // ==========================================
    // PULSKURVEN
    // ==========================================

    function getPulseShape(targetTime, delaySeconds, type) {

        /*
         * Bei pVT und Torsade gibt es in dieser Simulation
         * keine mechanisch wirksame Auswurfleistung.
         *
         * Deshalb bleiben Plethysmographie und arterielle
         * Druckkurve unabhängig von der elektrischen
         * QRS-Aktivität auf der Nulllinie.
         */

        if (isPulselessRhythm()) {
            return 0;
        }

        const state = getHistoricalState(
            targetTime - delaySeconds
        );

        if (!state) return 0;

        const beatState = getBeatState(state.cardiacPhase);

        if (!beatState.hasQRS) return 0;

        const phaseInBeat = modulo(state.cardiacPhase, 1);

        const pulseAge = modulo(
            phaseInBeat - beatState.qrsPosition,
            1
        );

        if (pulseAge > 0.46) return 0;

        if (type === "pleth") {

            const age = Math.max(0, pulseAge);
            const riseTime = 0.10;

            const systolic = age <= 0
                ? 0
                : (age / riseTime) *
                    Math.exp(1 - age / riseTime);

            const dicroticNotch = 0.075 * gaussian(
                age,
                0.225,
                0.022,
                1
            );

            const reflectedWave = 0.105 * gaussian(
                age,
                0.295,
                0.050,
                1
            );

            const tailFade = 1 - smoothstep(
                clamp((age - 0.36) / 0.12, 0, 1)
            );

            return clamp(
                (
                    systolic -
                    dicroticNotch +
                    reflectedWave
                ) * tailFade,
                0,
                1.15
            );
        }

        const rise = smoothstep(
            clamp(pulseAge / 0.035, 0, 1)
        );

        const decay = Math.exp(
            -Math.max(0, pulseAge - 0.035) * 4.4
        );

        const notch = 0.19 * gaussian(
            pulseAge,
            0.19,
            0.022,
            1
        );

        const diastolicWave = 0.12 * gaussian(
            pulseAge,
            0.25,
            0.045,
            1
        );

        return clamp(
            rise * decay - notch + diastolicWave,
            0,
            1.2
        );
    }

    function getRespiratorySignal(targetTime, channelKey) {

        const state = getHistoricalState(targetTime);

        if (!state) return 0;

        const phase = modulo(
            state.respiratoryPhase || 0,
            1
        );

        if (channelKey === "af") {
            return Math.sin(phase * Math.PI * 2);
        }

        // Phase I: inspiratorische Nulllinie
        if (phase < 0.08) return 0;

        if (capnographyPathology === "obstruction") {
            // Verzögerter Exspirationsanstieg und schräg ansteigendes Plateau.
            if (phase < 0.43) return 0.92 * smoothstep((phase - 0.08) / 0.35);
            if (phase < 0.76) return 0.92 - 0.18 * ((phase - 0.43) / 0.33);
            if (phase < 0.91) return 0.74 * (1 - smoothstep((phase - 0.76) / 0.15));
            return 0;
        }

        if (capnographyPathology === "cuff_leak") {
            // Cuffleckage: charakteristischer dreieckig/abfallender Exspirationszug.
            // Der Gipfel wird früh erreicht; anschließend fällt die Kurve während
            // der Exspiration kontinuierlich ab, statt ein stabiles Plateau zu bilden.
            if (phase < 0.20) return smoothstep((phase - 0.08) / 0.12);
            if (phase < 0.30) return 1 - 0.08 * ((phase - 0.20) / 0.10);
            if (phase < 0.88) return 0.92 * (1 - smoothstep((phase - 0.30) / 0.58));
            return 0;
        }

        if (phase < 0.22) return smoothstep((phase - 0.08) / 0.14);

        if (phase < 0.72) {
            let plateau = 1;
            if (capnographyPathology === "patient_effort") {
                // Einkerbung durch zusätzliche spontane Atemanstrengung.
                const notch = Math.exp(-Math.pow((phase - 0.52) / 0.035, 2)) * 0.24;
                plateau -= notch;
            }
            return plateau;
        }

        if (phase < 0.84) {
            return 1 - smoothstep((phase - 0.72) / 0.12);
        }

        return 0;
    }
    // ==========================================
    // DEFIBRILLATION: SCHOCKANIMATION
    // ==========================================

    let shockAnimationStartTime = null;
    let shockAnimationEnergyScale = 1;

    /*
     * Startet die sichtbare Schockabgabe auf dem
     * EKG-Hauptmonitor.
     *
     * Die Animation verändert ausschließlich die
     * Darstellung der EKG-Kurve.
     *
     * Es werden keine physiologischen Parameter,
     * Herzphasen oder Rhythmusdaten verändert.
     */

    window.startLB15ShockAnimation = function (options = {}) {

        const energy = Number(options.energy) || 200;

        shockAnimationStartTime = simulationTime;

        shockAnimationEnergyScale = clamp(
            Math.sqrt(energy / 200),
            0.7,
            1.3
        );

        console.log(
            "LB15: Schockanimation gestartet.",
            {
                energy,
                simulationTime
            }
        );
    };


    /*
     * Berechnet die Schockdarstellung anhand der
     * tatsächlichen Sample-Zeit des Monitor-Sweeps.
     *
     * Dadurch bleibt die Animation auch bei der
     * zeitversetzten Darstellung der Kurve korrekt.
     */

    function getShockAnimationEffect(targetTime) {

        if (shockAnimationStartTime === null) {

            return {
                artifact: 0,
                ecgScale: 1
            };
        }

        const elapsed =
            targetTime - shockAnimationStartTime;

        if (elapsed < 0 || elapsed > 1.8) {

            return {
                artifact: 0,
                ecgScale: 1
            };
        }

        const energy = shockAnimationEnergyScale;

        // --------------------------------------
        // PHASE 1: SCHOCKABGABE
        // 0–200 ms
        // --------------------------------------

        if (elapsed <= 0.2) {

            const oscillation =
                Math.sin(elapsed * Math.PI * 2 * 42) * 1.25 +
                Math.sin(elapsed * Math.PI * 2 * 71 + 0.8) * 0.45 +
                Math.sin(elapsed * Math.PI * 2 * 93 + 1.7) * 0.25;

            const damping = Math.exp(-elapsed * 12);

            const initialSpike = gaussian(
                elapsed,
                0.018,
                0.009,
                2.2
            );

            const counterSpike = gaussian(
                elapsed,
                0.045,
                0.014,
                -1.6
            );

            return {
                artifact: (
                    oscillation * damping +
                    initialSpike +
                    counterSpike
                ) * energy,

                ecgScale: 0.08
            };
        }

        // --------------------------------------
        // PHASE 2: SIGNALSTÖRUNG
        // 200–800 ms
        // --------------------------------------

        if (elapsed <= 0.8) {

            const disturbanceTime = elapsed - 0.2;

            const noise =
                Math.sin(disturbanceTime * 2 * Math.PI * 19) * 0.12 +
                Math.sin(disturbanceTime * 2 * Math.PI * 37 + 1.2) * 0.08 +
                Math.sin(disturbanceTime * 2 * Math.PI * 53 + 2.1) * 0.05;

            return {
                artifact: noise * energy,
                ecgScale: 0.35
            };
        }

        // --------------------------------------
        // PHASE 3: NORMALISIERUNG
        // 800–1800 ms
        // --------------------------------------

        const recoveryTime = clamp(
            (elapsed - 0.8) / 1.0,
            0,
            1
        );

        const recoveryEnvelope =
            1 - smoothstep(recoveryTime);

        const recoveryNoise =
            Math.sin(elapsed * 2 * Math.PI * 17) * 0.12 +
            Math.sin(elapsed * 2 * Math.PI * 31 + 1.4) * 0.07;

        const ecgRecovery =
            0.35 + 0.65 * smoothstep(recoveryTime);

        return {
            artifact:
                recoveryNoise *
                recoveryEnvelope *
                energy,

            ecgScale: ecgRecovery
        };
    }
    // ==========================================
    // MONITORWERTE
    // ==========================================

    
    // ==========================================
    // MONITORWERTE
    // ==========================================

    function getMonitorValue(channelKey, targetTime) {

        if (channelKey === "ecg") {

            const state = getHistoricalState(targetTime);

            if (!state) return CONFIG.ecg.baseline;

            let signal = calculateLeadSignal(
                state.cardiacPhase,
                selectedECGLead,
                state.atrialPhase
            );

            // ----------------------------------
            // SCHOCKANIMATION
            // ----------------------------------

            const shockEffect =
                getShockAnimationEffect(targetTime);

            // Normales EKG während des Schocks
            // grafisch abschwächen.
            signal *= shockEffect.ecgScale;

            // Schockartefakt hinzufügen.
            signal += shockEffect.artifact;

            return clamp(
                CONFIG.ecg.baseline -
                    signal * CONFIG.ecg.amplitude,
                1,
                49
            );
        }

        if (channelKey === "spo2") {

            if (!spo2SensorConnected) return CONFIG.spo2.baseline;

            const pulse = getPulseShape(
                targetTime,
                CONFIG.spo2.pulseTransitTime,
                "pleth"
            );

            return clamp(
                CONFIG.spo2.baseline -
                    pulse * CONFIG.spo2.amplitude,
                1,
                49
            );
        }

        if (channelKey === "rr") {

            const pulse = getPulseShape(
                targetTime,
                CONFIG.arterialPulseTransitTime,
                "arterial"
            );

            return clamp(
                CONFIG.art.baseline -
                    pulse * currentArterialAmplitude,
                1,
                49
            );
        }

        if (channelKey === "af") {

            return clamp(
                CONFIG.resp.baseline -
                    getRespiratorySignal(targetTime, "af") *
                    CONFIG.resp.amplitude,
                1,
                49
            );
        }
  
        if (channelKey === "co2") {
            // Die Kurvenhöhe folgt dem aktuell angezeigten numerischen ETCO2-Wert.
            // 40 mmHg entsprechen der bisherigen Referenz-Amplitude von 22 px.
            const displayedEtco2 = co2Element
                ? Number.parseFloat(String(co2Element.textContent).replace(",", "."))
                : 40;
            const etco2Value = Number.isFinite(displayedEtco2)
                ? clamp(displayedEtco2, 0, 60)
                : 40;
            const co2Amplitude = (etco2Value / 40) * 22;

            return clamp(
                CONFIG.co2.baseline -
                    getRespiratorySignal(targetTime, "co2") * co2Amplitude,
                1,
                49
            );
        }

        return 25;
    }


    // ==========================================
    // MONITOR-SWEEP MIT STEHENBLEIBENDER KURVE
    // ==========================================

    function ensureSweepCursor(channel) {

        if (!channel || !channel.svg) return;

        let cursor = channel.svg.querySelector(
            ".lb15-sweep-cursor"
        );

        if (!cursor) {

            cursor = document.createElementNS(
                "http://www.w3.org/2000/svg",
                "line"
            );

            cursor.setAttribute(
                "class",
                "lb15-sweep-cursor"
            );

            cursor.setAttribute("x1", "0");
            cursor.setAttribute("x2", "0");
            cursor.setAttribute("y1", "0");

            cursor.setAttribute(
                "y2",
                String(channel.height || 50)
            );

            cursor.setAttribute("stroke", "#ffffff");
            cursor.setAttribute("stroke-width", "1.2");
            cursor.setAttribute("opacity", "0.9");

            cursor.setAttribute(
                "pointer-events",
                "none"
            );

            channel.svg.appendChild(cursor);
        }

        channel.sweepCursor = cursor;
    }

    function updateSweepCursor(channel, position) {

        if (!channel || !channel.sweepCursor) return;

        const width = channel.width || svgWidth;

        const x = clamp(
            (position / CONFIG.monitorWindowSeconds) * width,
            0,
            width
        );

        channel.sweepCursor.setAttribute(
            "x1",
            x.toFixed(2)
        );

        channel.sweepCursor.setAttribute(
            "x2",
            x.toFixed(2)
        );
    }

    function startChannelAtCurrentSweep(channel) {

        if (!channel || !channel.path || !channel.svg) {
            return;
        }

        ensureSweepCursor(channel);

        const width = channel.width || svgWidth;

        const x = (
            sweepPosition /
            CONFIG.monitorWindowSeconds
        ) * width;

        const y = getMonitorValue(
            channel.key,
            simulationTime
        );

        channel.sweepPathData =
            `M${x.toFixed(2)} ${y.toFixed(2)}`;

        channel.path.setAttribute(
            "d",
            channel.sweepPathData
        );

        updateSweepCursor(
            channel,
            sweepPosition
        );
    }

    function resetMonitorSweep() {

        sweepPosition = 0;

        channels.forEach(channel => {

            if (!channel || !channel.path || !channel.svg) {
                return;
            }

            ensureSweepCursor(channel);

            const initialValue = getMonitorValue(
                channel.key,
                simulationTime
            );

            channel.sweepPathData =
                `M0 ${initialValue.toFixed(2)}`;

            channel.path.setAttribute(
                "d",
                channel.sweepPathData
            );

            updateSweepCursor(channel, 0);
        });
    }

    // ------------------------------------------
    // KURVENABSCHNITT ANHÄNGEN
    // ------------------------------------------

    function appendMonitorSweepSegment(
        channel,
        startX,
        endX,
        segmentEndTime
    ) {

        if (!channel || !channel.path) return;

        if (endX <= startX) return;

        const width = channel.width || svgWidth;

        const pixelsPerSecond =
            width / CONFIG.monitorWindowSeconds;

        let lastX = startX;

        function appendPoint(x) {

            const sampleTime =
                segmentEndTime -
                (endX - x) / pixelsPerSecond;

            const y = getMonitorValue(
                channel.key,
                sampleTime
            );

            channel.sweepPathData +=
                ` L${x.toFixed(2)} ${y.toFixed(2)}`;

            lastX = x;
        }

        // Erhöhte Abtastdichte:
        // 0,1 px statt 1 px, damit schmale QRS-Spitzen
        // auch bei hohen Herzfrequenzen erfasst werden.

        const sampleStep = 0.1;

        let x = startX + sampleStep;

        while (x < endX) {

            appendPoint(x);

            x += sampleStep;
        }

        if (endX - lastX > 0.001) {
            appendPoint(endX);
        }

        channel.path.setAttribute(
            "d",
            channel.sweepPathData
        );
    }

    // ------------------------------------------
    // SWEEP ZEICHNEN
    // ------------------------------------------

    function renderMonitorSweep(deltaTime) {

        const duration = CONFIG.monitorWindowSeconds;

        if (duration <= 0) return;

        const frameEndTime = simulationTime;

        let remaining = deltaTime;
        let position = sweepPosition;

        const segments = [];

        while (remaining > 0.000001) {

            let reset = false;

            if (position >= duration - 0.000001) {

                position = 0;
                reset = true;
            }

            const availableTime = duration - position;

            const segmentDuration = Math.min(
                remaining,
                availableTime
            );

            const endPosition =
                position + segmentDuration;

            const remainingAfter =
                remaining - segmentDuration;

            const segmentEndTime =
                frameEndTime - remainingAfter;

            segments.push({
                start: position,
                end: endPosition,
                endTime: segmentEndTime,
                reset
            });

            position = endPosition;
            remaining = remainingAfter;
        }

        sweepPosition = position;

        channels.forEach(channel => {

            if (
                !channel ||
                !channel.path ||
                !channel.svg
            ) {
                return;
            }

            if (curveVisibility[channel.key] === false) {
                return;
            }

            const width = channel.width || svgWidth;

            ensureSweepCursor(channel);

            segments.forEach(segment => {

                const startX =
                    (segment.start / duration) * width;

                const endX =
                    (segment.end / duration) * width;

                if (segment.reset) {

                    const startTime =
                        segment.endTime -
                        (segment.end - segment.start);

                    const initialValue = getMonitorValue(
                        channel.key,
                        startTime
                    );

                    channel.sweepPathData =
                        `M0 ${initialValue.toFixed(2)}`;

                    channel.path.setAttribute(
                        "d",
                        channel.sweepPathData
                    );
                }

                appendMonitorSweepSegment(
                    channel,
                    startX,
                    endX,
                    segment.endTime
                );
            });

            updateSweepCursor(
                channel,
                sweepPosition
            );
        });
    }

    // ==========================================
    // KURVENSICHTBARKEIT
    // ==========================================

    function updateCurveVisibility() {

        channels.forEach(channel => {

            if (!channel.svg) return;

            channel.svg.style.display =
                curveVisibility[channel.key] === false
                    ? "none"
                    : "";
        });
    }

    window.setLB15CurveVisibility = function (visibility = {}) {

        const mapping = {
            ecg: "ecg",
            spo2: "spo2",
            co2: "co2",
            af: "af",
            resp: "af",
            rr: "rr",
            art: "rr"
        };

        const previousVisibility = {
            ...curveVisibility
        };

        Object.entries(mapping).forEach(
            ([sourceKey, targetKey]) => {

                if (typeof visibility[sourceKey] === "boolean") {
                    curveVisibility[targetKey] = visibility[sourceKey];
                }
            }
        );

        updateCurveVisibility();

        channels.forEach(channel => {

            if (!channel || !channel.path || !channel.svg) {
                return;
            }

            const wasHidden =
                previousVisibility[channel.key] === false;

            const isVisible =
                curveVisibility[channel.key] !== false;

            if (wasHidden && isVisible) {
                startChannelAtCurrentSweep(channel);
            }
        });
    };

    // ==========================================
    // SIMULATIONSEINSTELLUNGEN
    // ==========================================

    window.setLB15TargetHeartRate = function (value) {

        const nextRate = Number(value);

        if (!Number.isFinite(nextRate)) return;

        const clampedRate = clamp(nextRate, 20, 300);

        if (Math.abs(clampedRate - heartRate) < 0.1) {
            return;
        }

        heartRate = clampedRate;
        currentHeartRate = getNextSimulatedHeartRate();

        updateAtrialRateForRhythm();
    };

    window.setRespiratoryRate = function (value) {

        const nextRate = Number(value);

        if (!Number.isFinite(nextRate)) return;

        respiratoryRate = clamp(nextRate, 2, 60);
    };

    function syncMonitorValues() {

        if (heartRateElement) {

            const nextRespiratoryRate = readNumber(
                document.querySelector("#af-value"),
                respiratoryRate
            );

            respiratoryRate = clamp(
                nextRespiratoryRate,
                2,
                60
            );
        }

        const pressure = readBloodPressure();

        const pulsePressure = Math.max(
            10,
            pressure.systolic - pressure.diastolic
        );

        currentArterialAmplitude = clamp(
            18 + (pulsePressure - 40) * 0.18,
            12,
            27
        );
    }

    // ==========================================
    // PFADAKTUALISIERUNG
    // ==========================================

    function updateAllPaths() {

        scheduleTwelveLeadRender(true);
    }

    // ==========================================
    // ANIMATIONSLOOP
    // ==========================================

    function updateSweep(timestamp) {

        if (simulationPaused) {
            lastTimestamp = null;
            requestAnimationFrame(updateSweep);
            return;
        }

        if (lastTimestamp === null) {

            lastTimestamp = timestamp;

            requestAnimationFrame(updateSweep);

            return;
        }

        const deltaTime = clamp(
            (timestamp - lastTimestamp) / 1000,
            0,
            0.10
        );

        lastTimestamp = timestamp;

        if (deltaTime > 0) {

            syncMonitorValues();

            const previousPhase = cardiacPhase;
            const frameStartTime = simulationTime;

            simulationTime += deltaTime;

            advanceCardiacPhase(deltaTime);
            advanceOtherPhases(deltaTime);

            storeCardiacHistory();

            checkCardiacAudio(
                previousPhase,
                cardiacPhase,
                frameStartTime,
                simulationTime
            );

            renderMonitorSweep(deltaTime);

            const overlay = document.getElementById(
                "twelve-lead-overlay"
            );

            if (
                overlay &&
                overlay.classList.contains("active") &&
                timestamp - twelveLeadLastUpdate >=
                CONFIG.twelveLeadUpdateInterval
            ) {
                // updateSweep läuft bereits in requestAnimationFrame.
                // Der Zeitabstand begrenzt das Overlay zusätzlich auf max. 30 FPS.
                renderTwelveLead(false, timestamp);
            }
        }

        requestAnimationFrame(updateSweep);
    }

    // ==========================================
    // 12-KANAL-EKG RENDERER
    // ==========================================

    /*
     * Mehrere synchrone Änderungsereignisse werden in einem einzigen
     * Browser-Frame zusammengefasst. Das hält Pathologie-/Pacing-Handler
     * frei von aufwändiger SVG-Arbeit und verhindert doppelte Renderings.
     */
    function scheduleTwelveLeadRender(force = false) {

        twelveLeadForceRenderPending =
            twelveLeadForceRenderPending || force;

        if (twelveLeadRenderScheduled) return;

        twelveLeadRenderScheduled = true;

        requestAnimationFrame(timestamp => {
            twelveLeadRenderScheduled = false;

            const shouldForce = twelveLeadForceRenderPending;
            twelveLeadForceRenderPending = false;

            renderTwelveLead(shouldForce, timestamp);
        });
    }

    /*
     * Ermittelt die Phasen für einen vollständigen Zeitbereich mit
     * einem vorwärts laufenden Historienindex. Die Zeitstempel sind
     * sortiert; dadurch entfällt die binäre Suche für jedes einzelne
     * Sample. Die beiden Phasenarrays werden anschließend von allen
     * Ableitungen gemeinsam genutzt.
     */
    function buildTwelveLeadPhaseSamples(startTime, duration, sampleCount) {

        const count = Math.max(1, Math.floor(sampleCount));
        const cardiacPhases = new Float64Array(count + 1);
        const atrialPhases = new Float64Array(count + 1);
        const historyLength = cardiacHistory.length;
        const lastHistoryIndex = historyLength - 1;

        // Einmalig den Startpunkt suchen, danach nur noch vorwärts laufen.
        let historyIndex = 0;

        if (
            historyLength > 1 &&
            startTime > cardiacHistory[0].time
        ) {
            let low = 0;
            let high = lastHistoryIndex;

            while (low + 1 < high) {
                const middle = (low + high) >> 1;

                if (cardiacHistory[middle].time <= startTime) {
                    low = middle;
                } else {
                    high = middle;
                }
            }

            historyIndex = low;
        }

        for (let i = 0; i <= count; i++) {

            const targetTime =
                startTime + (i / count) * duration;

            if (!historyLength) {
                const delta = targetTime - simulationTime;
                cardiacPhases[i] =
                    cardiacPhase + delta * (currentHeartRate || heartRate) / 60;
                atrialPhases[i] =
                    atrialPhase + delta * atrialRate / 60;
                continue;
            }

            // Historie nur vorwärts durchlaufen: O(Historie + Samples).
            while (
                historyIndex < lastHistoryIndex &&
                cardiacHistory[historyIndex + 1].time < targetTime
            ) {
                historyIndex++;
            }

            let a = cardiacHistory[historyIndex];
            let b = a;
            let ratio = 0;

            // Vor dem ersten Eintrag auf den ersten Zustand begrenzen.
            if (targetTime <= cardiacHistory[0].time) {
                a = cardiacHistory[0];
                b = a;
            } else if (historyIndex < lastHistoryIndex) {
                b = cardiacHistory[historyIndex + 1];
                const span = b.time - a.time;
                ratio = span > 0
                    ? clamp((targetTime - a.time) / span, 0, 1)
                    : 0;
            }

            cardiacPhases[i] =
                a.cardiacPhase +
                (b.cardiacPhase - a.cardiacPhase) * ratio;

            atrialPhases[i] =
                a.atrialPhase +
                (b.atrialPhase - a.atrialPhase) * ratio;
        }

        return { cardiacPhases, atrialPhases, sampleCount: count };
    }

    function renderTwelveLead(force = false, frameTimestamp = null) {

        const now = Number.isFinite(frameTimestamp)
            ? frameTimestamp
            : performance.now();

        // Zwei RAF-Callbacks können im selben Browser-Frame eintreffen
        // (z. B. Scheduler und Monitor-Loop). Ein Frame darf nur einmal
        // einen vollständigen 12-Kanal-Render auslösen.
        if (
            Number.isFinite(twelveLeadLastUpdate) &&
            now - twelveLeadLastUpdate < 1
        ) {
            return;
        }

        if (
            !force &&
            now - twelveLeadLastUpdate <
            CONFIG.twelveLeadUpdateInterval
        ) {
            return;
        }

        twelveLeadLastUpdate = now;

        const shortDuration = CONFIG.twelveLead.duration;
        const longDuration = CONFIG.twelveLead.rhythmDuration;
        const shortWidth = CONFIG.twelveLead.width;
        const shortHeight = CONFIG.twelveLead.height;
        const rhythmWidth = CONFIG.twelveLead.rhythmWidth;
        const rhythmHeight = CONFIG.twelveLead.rhythmHeight;

        // Ein Sample pro SVG-Einheit (statt zehn Samples pro Einheit).
        // Das erhält die für QRS-Spitzen nötige Auflösung und reduziert
        // String-, Berechnungs- und DOM-Arbeit um ungefähr 90 Prozent.
        const shortSampleCount = Math.max(1, Math.ceil(shortWidth));
        const rhythmSampleCount = Math.max(1, Math.ceil(rhythmWidth));

        // Pro Zeitbereich nur einmal die historischen Phasen ermitteln.
        const shortStartTime = simulationTime - shortDuration;
        const rhythmStartTime = simulationTime - longDuration;

        const shortSamples = buildTwelveLeadPhaseSamples(
            shortStartTime,
            shortDuration,
            shortSampleCount
        );

        const rhythmSamples = buildTwelveLeadPhaseSamples(
            rhythmStartTime,
            longDuration,
            rhythmSampleCount
        );

        LEAD_NAMES.forEach(lead => {

            const path = leadPaths[lead];
            if (!path) return;

            const points = new Array(shortSamples.sampleCount + 1);

            for (let i = 0; i <= shortSamples.sampleCount; i++) {

                const x = (i / shortSamples.sampleCount) * shortWidth;
                const signal = calculateLeadSignal(
                    shortSamples.cardiacPhases[i],
                    lead,
                    shortSamples.atrialPhases[i]
                );

                const y = clamp(
                    shortHeight / 2 - signal * 21,
                    2,
                    shortHeight - 2
                );

                points[i] =
                    `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(2)}`;
            }

            path.setAttribute("d", points.join(" "));
        });

        const rhythmPath = leadPaths["II-long"];

        if (rhythmPath) {

            const points = new Array(rhythmSamples.sampleCount + 1);

            for (let i = 0; i <= rhythmSamples.sampleCount; i++) {

                const x = (i / rhythmSamples.sampleCount) * rhythmWidth;
                const signal = calculateLeadSignal(
                    rhythmSamples.cardiacPhases[i],
                    "II",
                    rhythmSamples.atrialPhases[i]
                );

                const y = clamp(
                    rhythmHeight / 2 - signal * 23,
                    2,
                    rhythmHeight - 2
                );

                points[i] =
                    `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(2)}`;
            }

            rhythmPath.setAttribute("d", points.join(" "));
        }

        const hrLabel = document.getElementById("twelve-lead-hr");

        if (hrLabel) {
            hrLabel.textContent =
                `HF: ${Math.round(currentHeartRate)} /min`;
        }
    }

    // ==========================================
    // 12-KANAL-EKG INITIALISIEREN
    // ==========================================

    function initializeTwelveLead() {

        const overlay = document.getElementById(
            "twelve-lead-overlay"
        );

        if (!overlay) return;

        LEAD_NAMES.forEach(lead => {

            const path = document.getElementById(
                `lead-${lead}`
            );

            if (path) {
                leadPaths[lead] = path;
            }
        });

        const rhythmPath = document.getElementById(
            "lead-II-long"
        );

        if (rhythmPath) {
            leadPaths["II-long"] = rhythmPath;
        }

        scheduleTwelveLeadRender(true);
    }

    // ==========================================
    // MONITOR-KURVEN INITIALISIEREN
    // ==========================================

    function initializeMonitorCurves() {

        channels.forEach(channel => {

            channel.svg = document.querySelector(
                channel.svgSelector
            );

            channel.path = document.querySelector(
                channel.pathSelector
            );

            if (!channel.svg || !channel.path) {
                return;
            }

            const viewBox = channel.svg.viewBox.baseVal;

            if (viewBox && viewBox.width) {
                svgWidth = viewBox.width;
                svgHeight = viewBox.height;
            }

            channel.width = viewBox && viewBox.width
                ? viewBox.width
                : svgWidth;

            channel.height = viewBox && viewBox.height
                ? viewBox.height
                : svgHeight;

            channel.waveform = new Array(
                channel.width + 1
            ).fill(channel.baseline);

            ensureSweepCursor(channel);
        });

        heartRateElement = document.querySelector(
            CONFIG.heartRateSelector
        );

        co2Element = document.querySelector(
            CONFIG.co2Selector
        );

        bpElement = document.querySelector(
            CONFIG.bpSelector
        );

        spo2Element = document.querySelector(
            CONFIG.spo2Selector
        );

        heartRate = clamp(
            readNumber(heartRateElement, 73),
            20,
            300
        );

        // Auch wenn eine Pathologie bereits vor dem
        // DOM-Ready gesetzt wurde, wird die passende
        // Frequenz direkt bei der Initialisierung genutzt.

        currentHeartRate = getNextSimulatedHeartRate();

        const initialPressure = readBloodPressure();

        currentArterialAmplitude = clamp(
            18 + (
                Math.max(
                    10,
                    initialPressure.systolic -
                    initialPressure.diastolic
                ) - 40
            ) * 0.18,
            12,
            27
        );

        respiratoryRate = clamp(
            readNumber(
                document.querySelector("#af-value"),
                CONFIG.respiratoryRate
            ),
            2,
            60
        );

        updateAtrialRateForRhythm();

        simulationTime = 0;
        prefillCardiacHistory(CONFIG.twelveLead.rhythmDuration);

        resetMonitorSweep();

        updateAllPaths();

        initializeTwelveLead();

        updateCurveVisibility();

        lastTimestamp = null;

        requestAnimationFrame(updateSweep);
    }

    // ==========================================
    // DOM READY
    // ==========================================

    if (document.readyState === "loading") {

        document.addEventListener(
            "DOMContentLoaded",
            initializeMonitorCurves
        );

    } else {

        initializeMonitorCurves();
    }

})();