'use strict';

const COUNTRIES = [
    ['Palestine', '🇵🇸 Palestine'], ['United Arab Emirates', '🇦🇪 UAE'],
    ['Saudi Arabia', '🇸🇦 Saudi Arabia'], ['Qatar', '🇶🇦 Qatar'], ['Kuwait', '🇰🇼 Kuwait'],
    ['Egypt', '🇪🇬 Egypt'], ['Oman', '🇴🇲 Oman'], ['Bahrain', '🇧🇭 Bahrain'],
    ['Jordan', '🇯🇴 Jordan'], ['Lebanon', '🇱🇧 Lebanon'], ['Iraq', '🇮🇶 Iraq']
];

const state = { status: null, sources: [], hydrated: false, pollTimer: null, statusRequest: 0, sendingStop: false };
const $ = id => document.getElementById(id);

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

async function request(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
}

function toast(message) {
    const element = document.createElement('div');
    element.className = 'toast';
    element.textContent = message;
    $('toastRegion').appendChild(element);
    setTimeout(() => element.remove(), 3500);
}

function selectedValues(selector) {
    return [...document.querySelectorAll(selector)].filter(input => input.checked).map(input => input.value);
}

function currentConfiguration() {
    return {
        sources: selectedValues('input[name="source"]'),
        countries: selectedValues('#countryList input'),
        intelligenceSources: selectedValues('#intelligenceCategories input'),
        keywords: $('keywords').value.split(',').map(value => value.trim()).filter(Boolean),
        lookbackDays: Number($('lookbackDays').value),
        maxPages: Number($('maxPages').value),
        remoteMarketFilter: $('remoteMarketFilter').value
    };
}

function renderCountries() {
    $('countryList').innerHTML = COUNTRIES.map(([value, label], index) => `
        <label class="chip"><input type="checkbox" value="${escapeHtml(value)}" ${index === 0 ? 'checked' : ''}><span>${label}</span></label>
    `).join('');
}

function buildScheduleOptions() {
    $('scheduleHour').innerHTML = Array.from({ length: 24 }, (_, value) => `<option value="${value}">${String(value).padStart(2, '0')}</option>`).join('');
    $('scheduleMinute').innerHTML = Array.from({ length: 60 }, (_, value) => `<option value="${value}">${String(value).padStart(2, '0')}</option>`).join('');
}

function applySavedConfiguration(options = {}) {
    if (state.hydrated || !options) return;
    if (Array.isArray(options.sources)) document.querySelectorAll('input[name="source"]').forEach(input => { input.checked = options.sources.includes(input.value); });
    if (Array.isArray(options.countries)) document.querySelectorAll('#countryList input').forEach(input => { input.checked = options.countries.includes(input.value); });
    if (Array.isArray(options.intelligenceSources)) document.querySelectorAll('#intelligenceCategories input').forEach(input => { input.checked = options.intelligenceSources.includes(input.value); });
    if (Array.isArray(options.keywords)) $('keywords').value = options.keywords.join(', ');
    if (options.lookbackDays !== undefined) $('lookbackDays').value = String(options.lookbackDays);
    if (options.maxPages !== undefined) $('maxPages').value = String(options.maxPages);
    if (options.remoteMarketFilter) $('remoteMarketFilter').value = options.remoteMarketFilter;
    state.hydrated = true;
}

async function loadSources() {
    try {
        const data = await request('/admin/job-sources');
        state.sources = data.sources || [];
        const selectable = state.sources.filter(source => source.active && source.name !== 'Remote Hub' && (source.type === 'rss' || /jobs\.ps/i.test(source.base_url || '')));
        $('intelligenceCategories').innerHTML = selectable.length ? selectable.map(source => `
            <label><input type="checkbox" value="${escapeHtml(source.id)}" checked> <span>${escapeHtml(source.name)} · ${escapeHtml(source.country_code || 'Global')}</span></label>
        `).join('') : '<span class="muted">No compatible local sources configured.</span>';

        $('sourceHealth').innerHTML = state.sources.length ? state.sources.slice(0, 8).map(source => `
            <div class="health-item"><div class="health-name"><b>${escapeHtml(source.name)}</b><small>${escapeHtml(source.type.toUpperCase())} · ${source.last_sync ? `last synced ${new Date(source.last_sync).toLocaleDateString()}` : 'never synced'}</small></div><span class="status-pill ${source.active ? 'active' : ''}">${source.active ? 'Active' : 'Paused'}</span></div>
        `).join('') : '<span class="muted">No sources configured.</span>';
    } catch (error) {
        $('sourceHealth').innerHTML = `<span class="muted">${escapeHtml(error.message)}</span>`;
    }
}

function formatDuration(seconds) {
    if (!seconds) return '—';
    const minutes = Math.floor(seconds / 60);
    return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function renderLogs(logs = []) {
    if (!logs.length) return;
    const box = $('logBox');
    box.innerHTML = logs.slice(-100).map(log => {
        const type = ['success', 'warn', 'error'].includes(log.type) ? log.type : 'info';
        return `<div class="log-line ${type}"><span class="log-time">${new Date(log.timestamp).toLocaleTimeString([], { hour12: false })}</span><span class="log-level">${type}</span><span>${escapeHtml(log.message)}</span></div>`;
    }).join('');
    box.scrollTop = box.scrollHeight;
}

function renderStatus(status) {
    state.status = status;
    const running = Boolean(status.isWorking);
    const stopping = Boolean(status.stopRequested || state.sendingStop);
    const failed = ['failed', 'error'].includes(status.lastResult);
    let badge = 'Idle';
    if (failed) badge = 'Needs attention';
    if (status.lastResult === 'stopped') badge = 'Stopped';
    if (running) badge = 'Running';
    if (running && status.awaitingVerification) badge = 'Verification needed';
    if (running && stopping) badge = 'Stopping';
    $('workBadge').textContent = badge;
    $('workDot').className = `state-dot${running ? ' running' : ''}${failed ? ' error' : ''}`;
    $('progressPercent').textContent = `${status.progress || 0}%`;
    $('progressBar').style.width = `${status.progress || 0}%`;
    $('jobsFound').textContent = status.jobsFound || 0;
    $('jobsSaved').textContent = status.jobsSaved || 0;
    $('runTime').textContent = formatDuration(status.uptime);
    $('runTrigger').textContent = running ? `${status.trigger || 'manual'} run` : 'No active run';
    $('currentTask').textContent = running ? `${status.currentSource || 'Preparing'} · ${status.completedTasks || 0}/${status.totalTasks || 0}` : 'Ready for a run';
    if (running && status.awaitingVerification && !stopping) {
        $('currentTask').textContent = 'Complete Jobs.ps verification in Edge';
    }
    $('startBtn').hidden = running;
    $('stopBtn').hidden = !running;
    $('stopBtn').disabled = stopping;
    $('stopBtn').innerHTML = stopping
        ? '<i class="fas fa-spinner fa-spin"></i> Stopping…'
        : '<i class="fas fa-stop"></i> Stop run';
    $('automationToggle').checked = Boolean(status.isAutoTriggerEnabled);
    $('automationDescription').textContent = status.isAutoTriggerEnabled ? 'Automatic daily runs are active. Manual runs remain available when idle.' : 'Automatic runs are off. Run manually whenever you want.';
    $('timezoneDisplay').textContent = status.timezone || 'Europe/Paris';
    if (status.schedule) {
        const [minute, hour] = status.schedule.split(' ').map(Number);
        $('scheduleHour').value = String(hour);
        $('scheduleMinute').value = String(minute);
    }
    applySavedConfiguration(status.autoOptions);
    renderLogs(status.logs);
}

async function loadStatus() {
    const requestId = ++state.statusRequest;
    clearTimeout(state.pollTimer);
    try {
        const data = await request('/admin/job-aggregation-status');
        if (requestId !== state.statusRequest) return;
        const finished = state.status?.isWorking && !data.status?.isWorking;
        renderStatus(data.status || {});
        if (finished) await loadHistory();
    } catch (error) {
        if (requestId === state.statusRequest) toast(error.message);
    } finally {
        if (requestId === state.statusRequest) {
            state.pollTimer = setTimeout(loadStatus, state.status?.isWorking ? 2000 : 8000);
        }
    }
}

async function loadHistory() {
    try {
        const data = await request('/admin/job-aggregation-runs?limit=12');
        $('runHistory').innerHTML = data.runs.length ? data.runs.map(run => {
            const duration = run.finished_at ? Math.max(0, Math.round((new Date(run.finished_at) - new Date(run.started_at)) / 1000)) : null;
            return `<div class="history-item"><div class="history-main"><b>${escapeHtml(run.trigger_type === 'automatic' ? 'Automatic run' : 'Manual run')}</b><small>${new Date(run.started_at).toLocaleString()} · ${run.jobs_saved || 0} published${duration !== null ? ` · ${formatDuration(duration)}` : ''}</small></div><span class="status-pill ${escapeHtml(run.status)}">${escapeHtml(run.status)}</span></div>`;
        }).join('') : '<span class="muted">No completed runs yet.</span>';
    } catch (error) { $('runHistory').innerHTML = `<span class="muted">${escapeHtml(error.message)}</span>`; }
}

async function startRun() {
    const config = currentConfiguration();
    if (!config.sources.length) return toast('Select at least one source.');
    $('startBtn').disabled = true;
    try {
        const data = await request('/admin/trigger-job-aggregation', { method: 'POST', body: JSON.stringify(config) });
        toast(data.message || 'Aggregation started.');
        await loadStatus();
        await loadHistory();
    } catch (error) { toast(error.message); }
    finally { $('startBtn').disabled = false; }
}

async function stopRun() {
    state.sendingStop = true;
    renderStatus(state.status);
    try {
        const data = await request('/admin/stop-job-aggregation', { method: 'POST', body: '{}' });
        toast(data.message);
    } catch (error) {
        toast(error.message);
    } finally {
        state.sendingStop = false;
        await loadStatus();
    }
}

async function testConnections() {
    const button = $('testConnBtn');
    button.disabled = true;
    $('connectionResults').hidden = false;
    $('connectionResults').innerHTML = '<span class="muted">Testing without importing jobs…</span>';
    try {
        const data = await request('/admin/test-aggregator-connections', { method: 'POST', body: '{}' });
        $('connectionResults').innerHTML = Object.entries(data.results).map(([name, result]) => `<div class="connection-item"><span><i class="fas fa-${result.success ? 'check-circle ok' : 'times-circle bad'}"></i> <b>${escapeHtml(name)}</b></span><span>${escapeHtml(result.message)}</span></div>`).join('');
    } catch (error) { $('connectionResults').innerHTML = `<span class="muted">${escapeHtml(error.message)}</span>`; }
    finally { button.disabled = false; }
}

async function toggleAutomation() {
    const enabled = $('automationToggle').checked;
    try { const data = await request('/admin/toggle-job-aggregator-automation', { method: 'POST', body: JSON.stringify({ enabled }) }); toast(data.message); }
    catch (error) { $('automationToggle').checked = !enabled; toast(error.message); }
}

async function saveAutomation() {
    const config = currentConfiguration();
    try {
        await request('/admin/update-job-aggregator-auto-config', { method: 'POST', body: JSON.stringify(config) });
        await request('/admin/update-job-aggregator-schedule', { method: 'POST', body: JSON.stringify({ hour: Number($('scheduleHour').value), minute: Number($('scheduleMinute').value) }) });
        toast('Automatic settings saved.');
        state.hydrated = true;
    } catch (error) { toast(error.message); }
}

document.addEventListener('DOMContentLoaded', async () => {
    renderCountries(); buildScheduleOptions();
    $('startBtn').addEventListener('click', startRun);
    $('stopBtn').addEventListener('click', stopRun);
    $('testConnBtn').addEventListener('click', testConnections);
    $('automationToggle').addEventListener('change', toggleAutomation);
    $('saveAutomationBtn').addEventListener('click', saveAutomation);
    $('refreshSourcesBtn').addEventListener('click', loadSources);
    $('refreshHistoryBtn').addEventListener('click', loadHistory);
    // Source controls must exist before saved automatic selections are restored.
    await loadSources();
    await Promise.all([loadHistory(), loadStatus()]);
});
