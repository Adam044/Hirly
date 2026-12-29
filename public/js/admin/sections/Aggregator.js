/**
 * Job Aggregator Section Module
 * Handles job intelligence sources management.
 */
import { getJobSources, triggerSourceScan, deleteJobSource, saveJobSource } from '../core/api.js';
import { createLoadingSpinner } from '../core/utils.js';
import { showToast, showConfirmationModal } from '../components/UI.js';

let sourceCache = [];
const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const setSourceModalOpen = open => document.getElementById('jobSourceModal')?.classList.toggle('hidden', !open);

const fillSourceForm = (source = null) => {
    document.getElementById('sourceId').value = source?.id || '';
    document.getElementById('sourceName').value = source?.name || '';
    document.getElementById('sourceType').value = source?.type === 'rss' ? 'rss' : 'scraper';
    document.getElementById('sourceBaseUrl').value = source?.base_url || '';
    document.getElementById('sourceCountryCode').value = source?.country_code || 'PS';
    document.getElementById('sourcePriority').value = source?.priority || 100;
    document.getElementById('sourceConfig').value = JSON.stringify(source?.config || { collector: 'static', selectors: { job_item: '.job-card', title: 'h3', link: 'a' } }, null, 2);
    document.getElementById('sourceActive').checked = source?.active !== false;
    document.getElementById('sourceModalTitle').textContent = source ? 'Edit Intelligence Source' : 'Add Intelligence Source';
};

export const initAggregator = () => {
    document.addEventListener('sectionLoaded', (e) => {
        if (e.detail.sectionId === 'aggregator') {
            loadSourcesData();
        }
    });

    const refreshBtn = document.getElementById('refreshAggregatorBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', loadSourcesData);
    }
    
    const addSourceBtn = document.getElementById('addSourceBtn');
    if (addSourceBtn) {
        addSourceBtn.addEventListener('click', () => {
            fillSourceForm();
            setSourceModalOpen(true);
        });
    }

    document.getElementById('closeJobSourceModalBtn')?.addEventListener('click', () => setSourceModalOpen(false));
    document.getElementById('cancelSourceBtn')?.addEventListener('click', () => setSourceModalOpen(false));
    document.getElementById('jobSourceForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        try {
            const config = JSON.parse(document.getElementById('sourceConfig').value || '{}');
            await saveJobSource({
                id: document.getElementById('sourceId').value || undefined,
                name: document.getElementById('sourceName').value.trim(),
                type: document.getElementById('sourceType').value,
                base_url: document.getElementById('sourceBaseUrl').value.trim(),
                country_code: document.getElementById('sourceCountryCode').value.trim().toUpperCase(),
                priority: Number(document.getElementById('sourcePriority').value),
                active: document.getElementById('sourceActive').checked,
                config
            });
            setSourceModalOpen(false);
            showToast('Source saved', 'success');
            loadSourcesData();
        } catch (error) { showToast(error.message, 'error'); }
    });
};

export const loadSourcesData = async () => {
    const tableBody = document.getElementById('jobSourcesTableBody');
    if (!tableBody) return;

    tableBody.innerHTML = `<tr><td colspan="7">${createLoadingSpinner('Loading sources...')}</td></tr>`;

    try {
        const data = await getJobSources();
        if (data.success) {
            sourceCache = data.sources || [];
            renderSources(data.sources);
        }
    } catch (error) {
        showToast('Failed to load intelligence sources', 'error');
    }
};

const renderSources = (sources) => {
    const tableBody = document.getElementById('jobSourcesTableBody');
    if (!tableBody) return;

    if (!sources || !sources.length) {
        tableBody.innerHTML = `<tr><td colspan="6" class="py-12 text-center text-gray-400 font-bold uppercase tracking-widest">No sources found</td></tr>`;
        return;
    }

    tableBody.innerHTML = sources.map(s => `
        <tr class="hover:bg-gray-50/50 transition-all group">
            <td class="py-4 px-6">
                <div class="flex flex-col">
                    <p class="text-sm font-bold text-gray-900 group-hover:text-indigo-600 transition-colors">${escapeHtml(s.name)}</p>
                    <p class="text-[10px] text-gray-400 font-bold uppercase tracking-wider">Priority: ${s.priority || 100}</p>
                </div>
            </td>
            <td class="py-4 px-6">
                <span class="text-[10px] font-bold text-gray-500 bg-gray-100 px-2 py-1 rounded border border-gray-200 uppercase tracking-widest">
                    ${s.type}
                </span>
            </td>
            <td class="py-4 px-6">
                <div class="flex items-center gap-2">
                    <span class="text-lg">${s.country_code === 'PS' ? '🇵🇸' : s.country_code === 'AE' ? '🇦🇪' : '🌍'}</span>
                    <span class="text-xs text-gray-700 font-medium">${escapeHtml(s.country_code || 'Global')}</span>
                </div>
            </td>
            <td class="py-4 px-6">
                <div class="text-[10px] text-gray-400 font-medium">
                    ${s.last_sync ? new Date(s.last_sync).toLocaleString() : 'Never Scanned'}
                </div>
            </td>
            <td class="py-4 px-6">
                <div class="flex items-center gap-2">
                    <div class="w-2 h-2 rounded-full ${s.active ? 'bg-green-500' : 'bg-gray-300'}"></div>
                    <span class="text-[10px] font-bold uppercase tracking-wider ${s.active ? 'text-green-600' : 'text-gray-400'}">${s.active ? 'Active' : 'Inactive'}</span>
                </div>
            </td>
            <td class="py-4 px-6 text-right">
                <div class="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-all transform translate-x-2 group-hover:translate-x-0">
                    <button class="w-8 h-8 rounded-lg bg-gray-50 text-gray-500 hover:bg-gray-700 hover:text-white transition-all flex items-center justify-center shadow-sm edit-source-btn" data-id="${s.id}">
                        <i class="fas fa-pen text-xs"></i>
                    </button>
                    ${(s.type === 'rss' || (s.type === 'scraper' && /jobs\.ps/i.test(s.base_url || ''))) ? `<button class="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 hover:bg-indigo-600 hover:text-white transition-all flex items-center justify-center shadow-sm trigger-scan-btn" data-id="${s.id}"><i class="fas fa-sync-alt text-xs"></i></button>` : ''}
                    <button class="w-8 h-8 rounded-lg bg-red-50 text-red-600 hover:bg-red-600 hover:text-white transition-all flex items-center justify-center shadow-sm delete-source-btn" data-id="${s.id}">
                        <i class="fas fa-trash-alt text-xs"></i>
                    </button>
                </div>
            </td>
        </tr>
    `).join('');

    // Attach listeners
    tableBody.querySelectorAll('.edit-source-btn').forEach(btn => {
        btn.onclick = () => {
            const source = sourceCache.find(item => String(item.id) === btn.dataset.id);
            if (source) { fillSourceForm(source); setSourceModalOpen(true); }
        };
    });
    tableBody.querySelectorAll('.trigger-scan-btn').forEach(btn => {
        btn.onclick = async () => {
            try {
                const icon = btn.querySelector('i');
                icon.classList.add('fa-spin');
                await triggerSourceScan(btn.dataset.id);
                showToast('Scan triggered successfully', 'success');
                loadSourcesData();
            } catch (err) { 
                showToast(err.message, 'error'); 
            } finally {
                btn.querySelector('i').classList.remove('fa-spin');
            }
        };
    });

    tableBody.querySelectorAll('.delete-source-btn').forEach(btn => {
        btn.onclick = () => {
            showConfirmationModal('Archive Source', 'Archive this source and stop future scans?', async () => {
                try {
                    await deleteJobSource(btn.dataset.id);
                    showToast('Source archived', 'success');
                    loadSourcesData();
                } catch (err) { showToast(err.message, 'error'); }
            });
        };
    });
};
