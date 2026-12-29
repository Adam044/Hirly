let pending;
const number = new Intl.NumberFormat('en-US');
function money(n) {
    return n > 0 && n < 0.0001 ? '<$0.0001' : '$' + n.toFixed(4);
}
function range(peak) {
    return peak ? money(peak / 2) + ' – ' + money(peak) : '$0';
}

export function renderOperations(panel, data) {
    const {ai, errors, connections} = data;
    const fields = {
        requests: number.format(ai.calls),
        tokens: number.format(ai.input + ai.output),
        usage: number.format(ai.cached) + ' cached · ' + number.format(ai.output) + ' output',
        cost: range(ai.peak),
        candidate: ai.perReport == null ? '—' : range(ai.perReport),
        pool: connections.open + ' / ' + connections.max,
        waiting: connections.waiting + ' waiting',
    };
    for (const [key,value] of Object.entries(fields)) {
        panel.querySelector('[data-metric="' + key + '"]').textContent = value;
    }
    const warnings = [
        ai.failures && ai.failures + ' failed AI requests',
        errors.pilot && errors.pilot + ' failed CV analyses',
        errors.collectorRun && errors.collectorRun + ' failed job collection runs',
        errors.queue && errors.queue + ' queue errors',
        errors.http && errors.http + ' server errors',
        connections.waiting && 'Database requests are waiting',
        ai.unknown && 'Usage missing for ' + ai.unknown + ' requests. Costs may be incomplete.',
        data.metricsDelayed && 'Recent metrics could not be saved.'
    ].filter(Boolean);
    const status = panel.querySelector('[role="status"]');
    status.textContent = warnings.length ? warnings.join(' · ') : 'No failures recorded today.';
    status.className = warnings.length ? 'text-sm text-amber-800 bg-amber-50 p-3 rounded-lg' : 'text-sm text-slate-600';
    panel.querySelector('dl').hidden = false;
}

export function refreshOperations() {
    const panel = document.getElementById('operationsPanel');
    if (!panel || pending) return pending;
    pending = fetch('/admin/operations', {cache:'no-store', signal:AbortSignal.timeout(8000)})
        .then(async response => {
            if (!response.ok) throw Error();
            renderOperations(panel, await response.json());
        })
        .catch(() => {
            panel.querySelector('dl').hidden = true;
            panel.querySelector('[role="status"]').textContent = 'Metrics unavailable. Use Sync Data to retry.';
        })
        .finally(() => { pending = null; });
    return pending;
}
