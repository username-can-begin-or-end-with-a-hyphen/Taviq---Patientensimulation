function initializeK3() {
    const page = document.querySelector(".k3-page");
    if (!page) return;

    const overlay = document.getElementById("function-overlay");
    const screens = [...overlay.querySelectorAll(".function-screen")];
    const nibpScreen = document.getElementById("nibp-screen");
    const nibpPressureLabel = nibpScreen.querySelector(".nibp-pressure-label");
    const pacerContent = document.getElementById("cpr-pacer-content");
    const softkeys = [...document.querySelectorAll(".k3-softkeys .lb15-button")];
    const labels = [...document.querySelectorAll(".k3-softkeys .k3-softkey-label")];
    const monitorLabels = [...document.querySelectorAll(".k3-monitor-softlabels span")];
    const defaultLabels = [
        "monitor.status.ecg",
        "monitor.status.nibp",
        "monitor.status.alarm",
        "monitor.status.manual",
        "monitor.status.pacer",
        "monitor.status.menu",
        "monitor.status.archive"
    ];
    const defaultActions = ["12-Kanal", "NIBP", "Alarm", "Synchronisation", "Pacer", "Optionen", "EKGArchiv"];
    const nibpPressure = document.getElementById("k3-nibp-pressure");
    const nibpPhase = document.getElementById("k3-nibp-phase");
    const nibpBar = document.getElementById("k3-nibp-bar");
    const nibpFooter = document.getElementById("k3-nibp-footer");
    const cuff = document.getElementById("bp-cuff-pressure");
    let mode = "normal";
    let intervalMinutes = 0;
    let repeatTimer = null;
    let progressTimer = null;
    let measurementStartedAt = null;
    let completedMeasurement = null;
    let repeatArmed = false;
    let forwardingPacerSync = false;

    function selectPacerControl(action) {
        document.querySelector(`.k3-pacer-softcontrols [data-action="${action}"]`)?.click();
    }

    function setSoftkeys(labelKeys, actions = defaultActions) {
        softkeys.forEach((button, index) => {
            const key = labelKeys[index] || "";
            const name = key ? window.TaviqI18n.t(key) : "";
            labels[index].textContent = name;
            monitorLabels[index].textContent = name;
            button.dataset.action = actions[index] || "";
            button.disabled = !name;
            button.classList.toggle("k3-softkey-empty", !name);
            button.setAttribute("aria-label", name || window.TaviqI18n.t("common.content.noFunction"));
        });
    }

    function openNIBPScreen() {
        screens.forEach(screen => screen.classList.remove("active"));
        nibpScreen.classList.add("active");
        overlay.classList.add("function-open");
        overlay.setAttribute("aria-hidden", "false");
        mode = "nibp";
        setSoftkeys(
            ["monitor.status.start", "monitor.status.stop", "monitor.status.interval"],
            ["K3NIBPStart", "K3NIBPStop", "K3NIBPInterval"]
        );
        renderNIBP();
    }

    function updateMode() {
        if (nibpScreen.classList.contains("active")) {
            mode = "nibp";
            setSoftkeys(
                ["monitor.status.start", "monitor.status.stop", "monitor.status.interval"],
                ["K3NIBPStart", "K3NIBPStop", "K3NIBPInterval"]
            );
        } else if (overlay.classList.contains("function-open") && pacerContent && !pacerContent.hidden) {
            mode = "pacer";
            setSoftkeys([
                "monitor.status.current",
                "monitor.status.rate",
                "monitor.status.start",
                "monitor.status.stop",
                "monitor.status.sync"
            ]);
        } else if (overlay.classList.contains("function-open")) {
            mode = "other";
            setSoftkeys(defaultLabels);
        } else {
            mode = "normal";
            setSoftkeys(defaultLabels);
        }
    }

    function renderNIBP() {
        const active = Boolean(cuff && cuff.style.display !== "none" && cuff.textContent.trim());
        const cuffPressure = active
            ? Number(cuff.textContent.match(/\d+/)?.[0]) || 0
            : Number(completedMeasurement?.cuffPressure) || 0;
        const barHeight = Math.max(0, Math.min(88, cuffPressure / 200 * 88));
        if (nibpBar) {
            nibpBar.setAttribute("height", barHeight.toFixed(1));
            nibpBar.setAttribute("y", (96 - barHeight).toFixed(1));
        }
        if (!nibpScreen.classList.contains("active")) return;
        if (nibpPressureLabel) {
            nibpPressureLabel.textContent = window.TaviqI18n.t(
                !active && completedMeasurement
                    ? "monitor.status.measurementResult"
                    : "monitor.content.cuffPressure"
            );
        }
        const phaseKey = !active
            ? completedMeasurement || measurementStartedAt
                ? "monitor.status.nibpMeasurementComplete"
                : "monitor.status.readyForMeasurement"
            : cuff.classList.contains("nibp-cuff-deflating")
                ? "monitor.status.measuringBloodPressure"
                : "monitor.status.nibpInflatingCuff";
        nibpPressure.textContent = !active && completedMeasurement
            ? `${completedMeasurement.systolic}/${completedMeasurement.diastolic}`
            : cuffPressure;
        nibpPhase.textContent = window.TaviqI18n.t(phaseKey);
        nibpFooter.textContent = intervalMinutes
            ? window.TaviqI18n.t("monitor.status.nibpFooterInterval", {
                minutes: intervalMinutes,
                state: window.TaviqI18n.t(repeatArmed ? "common.content.active" : "common.content.ready")
            })
            : window.TaviqI18n.t("monitor.status.nibpFooterManual");
    }

    function clearRepeatTimer() {
        if (repeatTimer !== null) window.clearTimeout(repeatTimer);
        repeatTimer = null;
    }

    function scheduleNextMeasurement() {
        clearRepeatTimer();
        if (!repeatArmed || !intervalMinutes) return;
        repeatTimer = window.setTimeout(() => {
            if (!repeatArmed) return;
            document.getElementById("k3-nibp-start")?.click();
            scheduleNextMeasurement();
        }, intervalMinutes * 60_000);
    }

    function beginMeasurement() {
        completedMeasurement = null;
        measurementStartedAt = Date.now();
        renderNIBP();
        if (repeatArmed) scheduleNextMeasurement();
    }

    function stopMeasurement() {
        measurementStartedAt = null;
        completedMeasurement = null;
        repeatArmed = false;
        clearRepeatTimer();
        renderNIBP();
    }

    function setMeasurementInterval() {
        const options = [0, 1, 2, 5, 10];
        intervalMinutes = options[(options.indexOf(intervalMinutes) + 1) % options.length];
        if (repeatArmed) scheduleNextMeasurement();
        renderNIBP();
    }

    document.getElementById("k3-nibp-start")?.addEventListener("click", beginMeasurement);
    document.getElementById("k3-nibp-stop")?.addEventListener("click", stopMeasurement);

    window.addEventListener("lb15:nibp-completed", event => {
        completedMeasurement = event.detail;
        renderNIBP();
    });

    document.getElementById("k3-exit-button")?.addEventListener("click", event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        const powerButton = document.getElementById("power-button");
        if (powerButton?.classList.contains("power-active")) {
            document.querySelector(".k3-back-key")?.click();
            return;
        }
        void leaveK3Session();
    }, true);

    async function leaveK3Session() {
        const config = window.SIMULATION_SESSION;
        const tokenKey = config?.id && config?.role
            ? `simulation:${config.id}:token`
            : null;
        const token = tokenKey ? sessionStorage.getItem(tokenKey) : null;

        if (config?.id && config?.role && token) {
            try {
                const response = await fetch(
                    `/api/sessions/${encodeURIComponent(config.id)}/leave`,
                    {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "same-origin",
                        body: JSON.stringify({ role: config.role, token })
                    }
                );
                const data = await response.json().catch(() => ({}));
                if (!response.ok) {
                    console.error("Sitzung konnte nicht verlassen werden:", data.error);
                    throw new Error(window.TaviqI18n.t(
                        "session.errors.theSessionCouldNotBeLeftPleaseTryAgain"
                    ));
                }
                sessionStorage.removeItem(tokenKey);
            } catch (error) {
                console.error("Sitzung konnte nicht verlassen werden:", error);
                window.alert(window.TaviqI18n.t(
                    "session.errors.theSessionCouldNotBeLeftPleaseTryAgain"
                ));
                return;
            }
        }

        window.location.replace("/");
    }

    document.querySelector(".k3-softkeys").addEventListener("click", event => {
        const button = event.target.closest(".lb15-button");
        const index = softkeys.indexOf(button);
        if (index < 0) return;

        // Opening the NIBP panel is separate from starting a measurement.
        if (mode !== "pacer" && button.dataset.action === "NIBP") {
            openNIBPScreen();
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }

        if (mode === "pacer") {
            if (forwardingPacerSync && index === 3) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (index === 0) selectPacerControl("Strom");
            else if (index === 1) selectPacerControl("Frequenz");
            else if (index === 2 && document.getElementById("pacer-button")?.getAttribute("aria-pressed") !== "true") selectPacerControl("Pause");
            else if (index === 3 && document.getElementById("pacer-button")?.getAttribute("aria-pressed") === "true") selectPacerControl("Pause");
            else if (index === 4) {
                forwardingPacerSync = true;
                softkeys[3].click();
                forwardingPacerSync = false;
            }
            return;
        }

        if (mode === "nibp") {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (index === 0) {
                repeatArmed = intervalMinutes > 0;
                document.getElementById("k3-nibp-start")?.click();
            } else if (index === 1) {
                stopMeasurement();
                document.getElementById("k3-nibp-stop")?.click();
            } else if (index === 2) setMeasurementInterval();
        }
    }, true);

    document.querySelector('.vital-box[data-vital="NIBP"]')?.addEventListener("click", event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        openNIBPScreen();
    }, true);

    const observer = new MutationObserver(() => updateMode());
    observer.observe(overlay, { attributes: true, attributeFilter: ["class"] });
    observer.observe(pacerContent, { attributes: true, attributeFilter: ["hidden"] });
    observer.observe(nibpScreen, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("taviq-language-change", () => {
        updateMode();
        renderNIBP();
    });
    updateMode();
    progressTimer = window.setInterval(renderNIBP, 120);
    window.addEventListener("pagehide", () => {
        clearRepeatTimer();
        if (progressTimer !== null) window.clearInterval(progressTimer);
    }, { once: true });
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeK3, { once: true });
} else {
    initializeK3();
}
