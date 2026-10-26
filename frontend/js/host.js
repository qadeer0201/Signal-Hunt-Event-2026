/* Signal Hunt organizer console. Private routes and answers are only shown after admin auth. */
(() => {
  const $ = id => document.getElementById(id);
  const els = {
    title: $("host-status-title"), badge: $("host-status-badge"), description: $("host-status-description"),
    start: $("host-start-button"), pause: $("host-reset-button"), finish: $("host-finish-button"), rearm: $("host-rearm-button"),
    message: $("host-action-message"), password: $("host-admin-password"), teamsMetric: $("summary-active-teams"),
    devicesMetric: $("summary-devices-count"), levelsMetric: $("summary-active-clues"), completedMetric: $("summary-solved-count"),
    teamsGrid: $("host-teams-grid"), logs: $("host-log-tbody"), logsBadge: $("log-count-badge"), profileNote: $("event-profile-note"),
    formTeam: $("form-team"), teamName: $("team-name"), teamColour: $("team-colour-select"), teamSize: $("team-size"), teamCode: $("team-access-code"),
    teamMessage: $("team-action-message"), teamCreated: $("team-created-panel"), teamCreatedCode: $("team-created-code"), copyTeamCode: $("btn-copy-team-code"),
    formTimes: $("form-level-times"), timesContainer: $("level-times-container"), timesMessage: $("level-times-message"),
    formRoute: $("form-team-level"), routeTeam: $("route-team"), routeLevel: $("route-level"), routeStation: $("route-station"),
    routeCode: $("route-code"), routeNotes: $("route-riddle-notes"), routePuzzleNote: $("route-puzzle-note"), routeMessage: $("route-action-message"), routesContainer: $("host-riddles-container"),
    modalRearm: $("modal-rearm"), rearmInput: $("rearm-confirm-input")
  };

  let config = null;
  let overview = null;
  let currentStatus = "waiting";
  let busy = false;
  let refreshing = false;
  let refreshQueued = false;
  let recentlySavedRouteCode = "";
  let recentlySavedRouteKey = "";
  const levelLabels = { 1: "Morse", 2: "Binary", 3: "FSK", 4: "Combined" };
  const statusLabels = {
    waiting: ["STATUS: AWAITING THE SIGNAL", "STANDBY", "Teams can log in and prepare. The host starts the level timers."],
    active: ["STATUS: SIGNAL ACTIVE", "LIVE", "The hunt is active. Each team's current-level timer is controlled by the server."],
    paused: ["STATUS: GAME PAUSED", "PAUSED", "Game actions are paused. Existing level time is preserved."],
    finished: ["STATUS: GAME FINISHED", "FINISHED", "Gameplay has ended. Physical volunteers confirm the official finishing order."]
  };

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtTime = seconds => {
    if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return "NOT STARTED";
    const s = Math.max(0, Math.floor(Number(seconds)));
    return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map(x => String(x).padStart(2, "0")).join(":");
  };

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const secret = els.password?.value.trim() || "";
    if (secret) headers["X-Admin-Password"] = secret;
    if (options.body) headers["Content-Type"] = "application/json";
    let response;
    try { response = await fetch(path, { cache: "no-store", ...options, headers }); }
    catch (_) { throw new Error("Cannot reach Signal Hunt. Check that the local server terminal is still running."); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = data.detail;
      throw new Error(typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map(x => x.msg || "Invalid request").join("; ") : `Request failed (HTTP ${response.status}).`);
    }
    return data;
  }

  function currentTeamRoute(teamId, level) {
    const team = (overview?.teams || []).find(item => Number(item.id) === Number(teamId));
    return team?.route?.find(item => Number(item.level) === Number(level)) || null;
  }

  function allRoutesReady() {
    const teams = overview?.teams || [];
    return teams.length >= Number(config?.min_teams ?? 1) && teams.length <= Number(config?.max_teams || 10) &&
      teams.every(team => Number(team.route_configured_count) === 4 && new Set((team.route || []).map(row => row.station_id)).size === 4);
  }

  function renderStatus(data) {
    currentStatus = data.status || "waiting";
    const text = statusLabels[currentStatus] || statusLabels.waiting;
    if (els.title) els.title.textContent = text[0];
    if (els.badge) { els.badge.textContent = text[1]; els.badge.className = "host-status-badge" + (currentStatus === "active" ? " is-active" : ""); }
    if (els.description) {
      const configured = (overview?.teams || []).filter(team => Number(team.route_configured_count) === 4).length;
      const teamPart = overview ? ` Routes configured: ${configured}/${overview.teams.length} teams.` : "";
      els.description.textContent = text[2] + teamPart;
    }
    if (els.start) {
      els.start.disabled = busy || currentStatus !== "waiting" || !allRoutesReady();
      els.start.title = allRoutesReady() ? "Start the game" : "Register at least one team and configure all four envelope levels for every team.";
    }
    if (els.pause) { els.pause.disabled = busy || !["active", "paused"].includes(currentStatus); els.pause.textContent = currentStatus === "paused" ? "RESUME GAME" : "PAUSE GAME"; }
    if (els.finish) els.finish.disabled = busy || ["waiting", "finished"].includes(currentStatus);
    if (els.rearm) els.rearm.disabled = busy;
  }

  function renderTeamColourOptions() {
    if (!els.teamColour || !config) return;
    const used = new Set((overview?.teams || []).map(t => String(t.colour).toLowerCase()));
    const old = els.teamColour.value;
    els.teamColour.innerHTML = "";
    const ph = document.createElement("option"); ph.value = ""; ph.textContent = "Select colour"; els.teamColour.appendChild(ph);
    (config.available_colours || []).forEach(item => {
      const option = document.createElement("option"); option.value = item.id;
      option.textContent = used.has(item.id) ? `${item.name} — assigned` : item.name;
      option.disabled = used.has(item.id); els.teamColour.appendChild(option);
    });
    els.teamColour.value = (config.available_colours || []).some(x => x.id === old && !used.has(old)) ? old : "";
    const full = (overview?.teams || []).length >= Number(config.max_teams || 10) || used.size >= 10;
    const button = $("btn-create-team"); if (button) button.disabled = full || currentStatus === "active" || currentStatus === "paused";
    if (els.teamMessage && full) els.teamMessage.textContent = `All available team slots or colours are used (${config.max_teams} team maximum).`;
  }

  function renderTeams(teams) {
    if (!els.teamsGrid) return;
    let devices = 0, configuredRows = 0, completedLevels = 0;
    const colours = new Map((config?.available_colours || []).map(x => [x.id, x.colour]));
    if (!teams.length) {
      els.teamsGrid.innerHTML = '<p class="host-note">No teams created yet. Create at least one team to prepare the game.</p>';
    } else {
      els.teamsGrid.innerHTML = teams.map(team => {
        devices += Number(team.participant_count || 0);
        configuredRows += Number(team.route_configured_count || 0);
        completedLevels += Number(team.completed_levels || 0);
        const eliminated = Boolean(team.eliminated), completed = Boolean(team.completed);
        const badge = eliminated ? ["badge-eliminated", "ELIMINATED"] : completed ? ["badge-completed", "LEVELS COMPLETE"] : ["badge-playing", "REGISTERED"];
        const progress = Number(team.completed_levels || 0);
        const pct = Math.min(100, Math.round(progress / 4 * 100));
        const routeSummary = [1,2,3,4].map(level => {
          const r = currentTeamRoute(team.id, level);
          return `<span class="route-chip" title="${escapeHtml(levelLabels[level])}">${level}:${r?.configured ? escapeHtml(r.station_id) : "—"}</span>`;
        }).join(" ");
        return `<article class="host-team-card">
          <div class="host-team-header"><div class="host-team-name-row"><span class="team-swatch" style="background:${escapeHtml(colours.get(team.colour) || "#3c4528")}"></span><strong class="host-team-title">${escapeHtml(team.name)}</strong></div><span class="team-badge ${badge[0]}">${badge[1]}</span></div>
          <div class="host-team-stats">
            <div>Colour: <b>${escapeHtml(team.colour)}</b> · Team size: <b>${Number(team.team_size)}</b></div>
            <div>Devices used: <b>${Number(team.participant_count || 0)}/${Number(team.team_size)}</b></div>
            <div>Levels completed: <b>${progress}/4</b> · Route set: <b>${Number(team.route_configured_count || 0)}/4</b></div>
            <div>Organizer route (level:station): <b>${routeSummary}</b></div>
            ${team.eliminated_reason ? `<div>Reason: <b>${escapeHtml(team.eliminated_reason)}</b></div>` : ""}
          </div>
          <div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px"><button class="btn btn-secondary btn-compact" data-config-team="${Number(team.id)}">CONFIGURE ROUTE</button><button class="btn btn-secondary btn-compact" data-reset-team-code="${Number(team.id)}"${["waiting", "finished"].includes(currentStatus) ? "" : " disabled"}>CHANGE LOGIN CODE</button>${eliminated ? `<button class="btn btn-secondary btn-compact" data-reinstate-team="${Number(team.id)}">REINSTATE</button>` : ""}</div>
        </article>`;
      }).join("");
      els.teamsGrid.querySelectorAll("[data-reinstate-team]").forEach(button => button.addEventListener("click", () => reinstateTeam(Number(button.dataset.reinstateTeam))));
      els.teamsGrid.querySelectorAll("[data-config-team]").forEach(button => button.addEventListener("click", () => { els.routeTeam.value = button.dataset.configTeam; populateRouteForm(); els.formRoute.scrollIntoView({ behavior: "smooth", block: "start" }); }));
    }
    if (els.teamsMetric) els.teamsMetric.textContent = `${teams.length}/${Number(config?.max_teams || 10)}`;
    if (els.devicesMetric) els.devicesMetric.textContent = `${devices} registered devices · maximum ${Number(config?.max_participants || 50)}`;
    if (els.levelsMetric) els.levelsMetric.textContent = `${configuredRows}/${teams.length * 4 || 0}`;
    if (els.completedMetric) els.completedMetric.textContent = `${completedLevels} level completions recorded`;
    renderTeamColourOptions();
    populateRouteTeamChoices();
  }

  function populateRouteTeamChoices() {
    if (!els.routeTeam) return;
    const old = els.routeTeam.value;
    els.routeTeam.innerHTML = "";
    const ph = document.createElement("option"); ph.value = ""; ph.textContent = "Select team"; els.routeTeam.appendChild(ph);
    (overview?.teams || []).forEach(team => {
      const option = document.createElement("option"); option.value = String(team.id); option.textContent = `${team.name} (${team.colour})`; els.routeTeam.appendChild(option);
    });
    if ((overview?.teams || []).some(t => String(t.id) === old)) els.routeTeam.value = old;
    populateRouteForm();
  }

  function populateRouteForm() {
    if (!els.routeLevel || !els.routeStation || !els.routeNotes || !els.routeCode) return;
    const teamId = Number(els.routeTeam.value), level = Number(els.routeLevel.value || 1);
    const saved = teamId ? currentTeamRoute(teamId, level) : null;
    const puzzle = levelLabels[level] || "Puzzle";
    if (els.routePuzzleNote) els.routePuzzleNote.textContent = `Level ${level} uses ${puzzle}. Set the organizer-only physical station marker and notes. Each team must use A, B, C and D once; participants will not see these markers or notes.`;
    const team = (overview?.teams || []).find(t => Number(t.id) === teamId);
    const usedStations = new Set((team?.route || []).filter(r => Number(r.level) !== level).map(r => r.station_id));
    const oldStation = saved?.station_id || "A";
    [...els.routeStation.options].forEach(option => { option.disabled = usedStations.has(option.value); });
    els.routeStation.value = oldStation;
    els.routeNotes.value = saved?.riddle_notes || "";
    const routeKey = `${teamId}:${level}`;
    els.routeCode.value = recentlySavedRouteKey === routeKey ? recentlySavedRouteCode : "";
    els.routeCode.required = !(saved && saved.configured);
    els.routeCode.placeholder = saved?.configured ? "Leave blank to keep saved code" : "Enter unique envelope code";
    if (els.routeMessage) els.routeMessage.textContent = saved?.configured ? `Level ${level} is configured. The saved code is not retrievable; leave blank to retain it or enter a new unique code.` : "This level isn't configured yet. Set its code and private riddle notes.";
  }

  function renderLevelTimes(levels) {
    if (!els.timesContainer) return;
    const values = new Map((levels || []).map(item => [Number(item.level), item]));
    els.timesContainer.innerHTML = [1,2,3,4].map(level => {
      const row = values.get(level) || { duration_minutes: [15,20,20,25][level-1] };
      return `<div class="level-time-card"><label for="level-minutes-${level}">LEVEL ${level} · ${levelLabels[level].toUpperCase()}</label><input id="level-minutes-${level}" data-level-minutes="${level}" class="text-input" type="number" min="1" max="180" step="1" value="${Number(row.duration_minutes)}" required><small class="host-note">Minutes for each team's Level ${level} timer.</small></div>`;
    }).join("");
  }

  function renderRouteList(teams) {
    if (!els.routesContainer) return;
    if (!teams.length) { els.routesContainer.innerHTML = '<p class="host-note">Create teams to begin route configuration.</p>'; return; }
    els.routesContainer.innerHTML = teams.map(team => {
      const routeRows = [1,2,3,4].map(level => {
        const route = currentTeamRoute(team.id, level);
        const set = Boolean(route?.configured);
        return `<div class="riddle-item"><div class="riddle-item-info"><strong>LEVEL ${level} · ${levelLabels[level]} — ${set ? `STATION ${escapeHtml(route.station_id)}` : "NOT CONFIGURED"}</strong><small>${set ? escapeHtml(route.riddle_notes) : "Enter the physical riddle notes and unique envelope code."}</small></div><button type="button" class="btn btn-secondary btn-compact" data-edit-route-team="${Number(team.id)}" data-edit-route-level="${level}">${set ? "EDIT" : "SET UP"}</button></div>`;
      }).join("");
      return `<div class="station-accordion"><div class="station-accordion-header"><span>${escapeHtml(team.name)} · ${escapeHtml(team.colour)}</span><small>${Number(team.route_configured_count || 0)}/4 CONFIGURED</small></div><div class="station-riddles-list">${routeRows}</div></div>`;
    }).join("");
    els.routesContainer.querySelectorAll("[data-edit-route-team]").forEach(button => button.addEventListener("click", () => {
      els.routeTeam.value = button.dataset.editRouteTeam; els.routeLevel.value = button.dataset.editRouteLevel; populateRouteForm();
      els.formRoute.scrollIntoView({ behavior: "smooth", block: "start" });
    }));
  }

  function renderLogs(events) {
    if (!els.logs) return;
    const rows = (events || []).slice(0, 80);
    if (els.logsBadge) els.logsBadge.textContent = `${rows.length} EVENTS`;
    if (!rows.length) { els.logs.innerHTML = '<tr><td colspan="4" style="color:var(--muted);text-align:center">No activity recorded yet.</td></tr>'; return; }
    els.logs.innerHTML = rows.map(row => {
      const cls = /completed|created|resumed|started|reinstated/i.test(row.kind) ? "log-success" : /incorrect|warning/i.test(row.kind) ? "log-fail" : /eliminated/i.test(row.kind) ? "log-alert" : "";
      return `<tr><td>${escapeHtml(row.created_at ? new Date(row.created_at).toLocaleTimeString() : "--")}</td><td><strong>${escapeHtml(row.team || "—")}</strong></td><td>${escapeHtml(row.kind)}</td><td class="${cls}">${escapeHtml(row.details)}</td></tr>`;
    }).join("");
  }

  async function refresh() {
    if (refreshing) { refreshQueued = true; return; }
    refreshing = true;
    try {
      if (!config) {
        config = await request("/api/config");
        if (els.profileNote) els.profileNote.textContent = `${config.event_label}. Choose between ${config.min_teams ?? 1} and ${config.max_teams} active teams; all ten colours are available. Teams have 1–5 members.`;
      }
      const status = await request("/api/status");
      if (!els.password.value.trim()) {
        if (overview) {
          overview = null;
          renderTeams([]);
          renderRouteList([]);
          renderLogs([]);
          populateRouteTeamChoices();
          if (els.teamCreated) els.teamCreated.hidden = true;
          if (els.teamCreatedCode) els.teamCreatedCode.textContent = "";
          if (els.teamCode) els.teamCode.value = "";
          if (els.routeNotes) els.routeNotes.value = "";
          if (els.routeCode) els.routeCode.value = "";
          recentlySavedRouteCode = "";
          recentlySavedRouteKey = "";
        }
        renderStatus(status);
        return;
      }
      const data = await request("/api/admin/overview");
      overview = data; config = data.config || config;
      renderTeams(data.teams || []);
      renderLevelTimes(data.level_settings || config.level_times || []);
      renderRouteList(data.teams || []);
      renderLogs(data.events || []);
      renderStatus(data.game_state || status);
      if (els.message && !busy) els.message.textContent = `Organizer authenticated · last sync ${new Date().toLocaleTimeString()}. No winner or points are calculated by this dashboard.`;
    } catch (error) {
      if (els.message) els.message.textContent = error.message;
    } finally {
      refreshing = false;
      if (refreshQueued) { refreshQueued = false; window.setTimeout(refresh, 0); }
    }
  }

  async function controlGame(action) {
    if (busy) return;
    if (!els.password.value.trim()) { alert("Enter the organizer password first."); els.password.focus(); return; }
    if (action === "finish" && !confirm("Finish gameplay for all teams? Physical volunteers still determine the official finishing order.")) return;
    if (action === "start" && !confirm("Start the game and begin each team's Level 1 timer? Confirm all team routes and envelopes are ready.")) return;
    busy = true; if (els.message) els.message.textContent = `Sending ${action} request…`;
    try {
      await request(`/api/admin/game/${action}`, { method: "POST" });
      if (els.message) els.message.textContent = `Server confirmed: ${action} successful.`;
    } catch (error) { if (els.message) els.message.textContent = error.message; }
    finally { busy = false; await refresh(); }
  }

  async function changeTeamCode(teamId) {
    if (!els.password.value.trim()) { alert("Enter the organizer password first."); els.password.focus(); return; }
    if (!["waiting", "finished"].includes(currentStatus)) { alert("Team login codes can only be changed while the game is waiting or finished."); return; }
    const team = (overview?.teams || []).find(item => Number(item.id) === Number(teamId));
    if (!team) { alert("Team not found. Refresh the dashboard and try again."); return; }
    const newCode = window.prompt(`Enter a NEW unique login code for ${team.name} (8–32 letters, numbers, hyphens or underscores). The old code will stop working.`);
    if (newCode === null) return;
    const code = newCode.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{7,31}$/.test(code)) { alert("Use 8–32 characters: letters, numbers, hyphens or underscores, with no spaces."); return; }
    if (!window.confirm(`Replace the login code for ${team.name}? Anyone using the old code will need the new one.`)) return;
    try {
      await request(`/api/admin/teams/${teamId}/code`, { method: "PUT", body: JSON.stringify({ code }) });
      recentlySavedRouteCode = ""; recentlySavedRouteKey = "";
      els.teamCreatedCode.textContent = code;
      const heading = els.teamCreated?.querySelector("strong"); if (heading) heading.textContent = "TEAM LOGIN CODE UPDATED — SAVE IT";
      els.teamCreated.hidden = false;
      els.teamMessage.textContent = `${team.name}: login code changed. Save the new code securely and distribute it privately.`;
      await refresh();
    } catch (error) { alert(error.message); }
  }


  async function reinstateTeam(teamId) {
    try {
      await request(`/api/admin/team/${teamId}/reinstate`, { method: "POST" });
      if (els.message) els.message.textContent = "Team reinstated. Its current level timer has not been reset.";
      await refresh();
    } catch (error) { alert(error.message); }
  }

  if (els.password) {
    els.password.addEventListener("change", refresh);
    els.password.addEventListener("input", () => {
      if (!els.password.value.trim() && overview) {
        overview = null;
        renderTeams([]);
        renderRouteList([]);
        renderLogs([]);
        populateRouteTeamChoices();
        if (els.teamCreated) els.teamCreated.hidden = true;
        if (els.teamCreatedCode) els.teamCreatedCode.textContent = "";
        if (els.teamCode) els.teamCode.value = "";
        if (els.routeNotes) els.routeNotes.value = "";
        if (els.routeCode) els.routeCode.value = "";
        recentlySavedRouteCode = "";
        recentlySavedRouteKey = "";
        if (els.message) els.message.textContent = "Organizer password cleared. Private route details are hidden.";
      }
    });
  }
  if (els.start) els.start.addEventListener("click", () => controlGame("start"));
  if (els.pause) els.pause.addEventListener("click", () => controlGame(currentStatus === "paused" ? "resume" : "pause"));
  if (els.finish) els.finish.addEventListener("click", () => controlGame("finish"));
  if (els.rearm) els.rearm.addEventListener("click", () => { els.rearmInput.value = ""; els.modalRearm.hidden = false; els.rearmInput.focus(); });
  if ($("btn-cancel-rearm")) $("btn-cancel-rearm").addEventListener("click", () => { els.modalRearm.hidden = true; });

  if (els.formTeam) els.formTeam.addEventListener("submit", async event => {
    event.preventDefault();
    const name = els.teamName.value.trim(), colour = els.teamColour.value, code = els.teamCode.value.trim(), teamSize = Number(els.teamSize.value);
    if (!els.password.value.trim()) { els.teamMessage.textContent = "Enter the organizer password first."; els.password.focus(); return; }
    if (!name || !colour || !code) { els.teamMessage.textContent = "Enter a team name, colour and custom unique access code."; return; }
    const button = $("btn-create-team"); button.disabled = true;
    try {
      const result = await request("/api/admin/teams", { method: "POST", body: JSON.stringify({ name, colour, code, team_size: teamSize }) });
      els.teamCreatedCode.textContent = code;
      const createdHeading = els.teamCreated?.querySelector("strong"); if (createdHeading) createdHeading.textContent = "TEAM CREATED — SAVE ITS CODE";
      els.teamCreated.hidden = false;
      els.teamName.value = ""; els.teamCode.value = "";
      els.teamMessage.textContent = `${result.name} created. Save this manually chosen code and distribute it privately.`;
      await refresh();
      els.routeTeam.value = String(result.id); populateRouteForm();
    } catch (error) { els.teamMessage.textContent = error.message; }
    finally { button.disabled = false; }
  });

  if (els.copyTeamCode) els.copyTeamCode.addEventListener("click", async () => {
    const code = els.teamCreatedCode.textContent.trim(); if (!code) return;
    try { await navigator.clipboard.writeText(code); els.copyTeamCode.textContent = "COPIED"; }
    catch (_) { const range = document.createRange(); range.selectNodeContents(els.teamCreatedCode); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range); els.teamMessage.textContent = "Code selected. Press Ctrl+C to copy it."; }
  });

  if (els.routeTeam) els.routeTeam.addEventListener("change", populateRouteForm);
  if (els.routeLevel) els.routeLevel.addEventListener("change", populateRouteForm);
  if (els.formRoute) els.formRoute.addEventListener("submit", async event => {
    event.preventDefault();
    if (!els.password.value.trim()) { els.routeMessage.textContent = "Enter the organizer password first."; els.password.focus(); return; }
    const teamId = Number(els.routeTeam.value), level = Number(els.routeLevel.value), stationId = els.routeStation.value;
    const notes = els.routeNotes.value.trim(), envelopeCode = els.routeCode.value.trim();
    if (!teamId || !notes) { els.routeMessage.textContent = "Select a team and enter the physical riddle notes."; return; }
    const saved = currentTeamRoute(teamId, level);
    if (!envelopeCode && !(saved && saved.configured)) { els.routeMessage.textContent = "Enter a unique envelope verification code for this level."; return; }
    const payload = { station_id: stationId, riddle_notes: notes };
    if (envelopeCode) payload.envelope_code = envelopeCode;
    const button = $("btn-save-team-level"); button.disabled = true;
    try {
      await request(`/api/admin/teams/${teamId}/levels/${level}`, { method: "PUT", body: JSON.stringify(payload) });
      if (envelopeCode) {
        recentlySavedRouteCode = envelopeCode;
        recentlySavedRouteKey = `${teamId}:${level}`;
        els.routeCode.value = envelopeCode;
        els.routeCode.type = "text";
        els.routeMessage.textContent = `Level ${level} setup saved. Copy this envelope code into your organizer sheet and print it inside this team's physical envelope. It is stored as a hash; you must keep this copy.`;
      } else {
        els.routeCode.value = "";
        els.routeMessage.textContent = `Level ${level} setup saved. The previously saved code was retained. It cannot be retrieved; refer to your secure organizer sheet.`;
      }
      await refresh();
      els.routeTeam.value = String(teamId); els.routeLevel.value = String(level); populateRouteForm();
    } catch (error) { els.routeMessage.textContent = error.message; }
    finally { button.disabled = false; }
  });

  if (els.formTimes) els.formTimes.addEventListener("submit", async event => {
    event.preventDefault();
    if (!els.password.value.trim()) { els.timesMessage.textContent = "Enter the organizer password first."; els.password.focus(); return; }
    const inputs = [...els.timesContainer.querySelectorAll("[data-level-minutes]")];
    try {
      for (const input of inputs) {
        const level = Number(input.dataset.levelMinutes), duration = Number(input.value);
        if (!Number.isInteger(duration) || duration < 1 || duration > 180) throw new Error(`Level ${level} must be between 1 and 180 minutes.`);
      }
      for (const input of inputs) {
        await request(`/api/admin/level-settings/${Number(input.dataset.levelMinutes)}`, { method: "PUT", body: JSON.stringify({ duration_minutes: Number(input.value) }) });
      }
      els.timesMessage.textContent = "Level time limits saved. Changing a level's duration affects teams currently on that level.";
      await refresh();
    } catch (error) { els.timesMessage.textContent = error.message; }
  });

  if ($("btn-confirm-rearm")) $("btn-confirm-rearm").addEventListener("click", async () => {
    if (els.rearmInput.value.trim() !== "RESET_SIGNAL_HUNT") { alert("Confirmation text must match RESET_SIGNAL_HUNT exactly."); return; }
    if (!els.password.value.trim()) { alert("Enter the organizer password."); els.password.focus(); return; }
    try {
      await request("/api/admin/game/reset", { method: "POST", body: JSON.stringify({ confirm: "RESET_SIGNAL_HUNT", clear_participants: true }) });
      els.modalRearm.hidden = true;
      alert("Game reset to WAITING. Teams, manually chosen team codes, routes and riddle notes are preserved; completion, timers and eliminations are reset.");
      await refresh();
    } catch (error) { alert(error.message); }
  });

  refresh();
  window.setInterval(refresh, 5000);
})();
