(() => {
'use strict';

// ── Session management ────────────────────────────────────────────────────────
let SESSION = localStorage.getItem('ig_session') || '';

const sessionPanel    = document.getElementById('session-panel');
const sessionToggle   = document.getElementById('session-toggle');
const sessionLabel    = document.getElementById('session-label');
const sessionStatus   = document.getElementById('session-status');
const btnSaveSession  = document.getElementById('btn-save-session');
const inputSessionId  = document.getElementById('input-sessionid');
const inputCsrfToken  = document.getElementById('input-csrftoken');

function applySessionUI() {
    if (SESSION) {
        sessionPanel.classList.add('has-session');
        sessionLabel.textContent = '✅ Session active  (click to update)';
        sessionStatus.style.color = '#34d399';
        sessionStatus.textContent = 'Cookies saved — ready to download stories & highlights.';
    } else {
        sessionPanel.classList.remove('has-session');
        sessionLabel.textContent = 'Add Session Cookie (required for stories & highlights)';
        sessionStatus.textContent = '';
    }
}
applySessionUI();

sessionToggle.addEventListener('click', () => sessionPanel.classList.toggle('collapsed'));

btnSaveSession.addEventListener('click', () => {
    const sid  = inputSessionId.value.trim();
    const csrf = inputCsrfToken.value.trim();
    if (!sid) {
        sessionStatus.style.color = '#fca5a5';
        sessionStatus.textContent = '⚠ Please paste your sessionid value first.';
        return;
    }
    SESSION = csrf
        ? `sessionid=${sid}; csrftoken=${csrf}`
        : `sessionid=${sid}`;
    localStorage.setItem('ig_session', SESSION);
    inputSessionId.value = '';
    inputCsrfToken.value = '';
    sessionPanel.classList.add('has-session', 'collapsed');
    applySessionUI();
});


// ── Tab state ─────────────────────────────────────────────────────────────────
const TABS = {
    stories: {
        placeholder: 'https://www.instagram.com/stories/username/3386091234/',
        helper: '📖 Open any story → tap <strong>⋯</strong> → <strong>Copy Link</strong> → paste above',
        form: 'main',
    },
    highlights: {
        placeholder: '',
        helper: '🔖 Enter a username to browse their highlight albums',
        form: 'hl',
    },
    posts: {
        placeholder: 'https://www.instagram.com/p/XXXXXXXXXX/',
        helper: '📷 Paste any public post or reel URL',
        form: 'main',
    },
};

let activeMode = 'stories';
let hlUsername = '';   // For "back" button in highlight mode

const mainForm     = document.getElementById('main-form');
const hlForm       = document.getElementById('hl-username-form');
const urlInput     = document.getElementById('url-input');
const helperText   = document.getElementById('helper-text');
const fetchBtn     = document.getElementById('fetch-btn');
const btnLabel     = document.getElementById('btn-label');
const btnSpinner   = document.getElementById('btn-spinner');
const hlInput      = document.getElementById('hl-username-input');
const hlFetchBtn   = document.getElementById('hl-fetch-btn');
const hlBtnLabel   = document.getElementById('hl-btn-label');
const hlBtnSpinner = document.getElementById('hl-btn-spinner');

const errorBox  = document.getElementById('error-box');
const errorText = document.getElementById('error-text');
const results   = document.getElementById('results');
const resTitle  = document.getElementById('results-title');
const mediaGrid = document.getElementById('media-grid');
const backBtn   = document.getElementById('back-btn');
const btnDlAll  = document.getElementById('btn-dl-all');
const btnSelectAll = document.getElementById('btn-select-all');
const bulkFormatSelect = document.getElementById('bulk-format-select');

let currentDownloads = [];

function updateSelectionCount() {
    const selected = document.querySelectorAll('.card-checkbox:checked').length;
    btnDlAll.textContent = `⬇ Download Selected (${selected})`;
    btnDlAll.disabled = selected === 0;
}

btnSelectAll.addEventListener('click', () => {
    const checkboxes = document.querySelectorAll('.card-checkbox');
    const allChecked = Array.from(checkboxes).every(c => c.checked);
    checkboxes.forEach(c => c.checked = !allChecked);
    updateSelectionCount();
});

bulkFormatSelect.addEventListener('change', updateSelectionCount);

btnDlAll.addEventListener('click', async () => {
    btnDlAll.disabled = true;
    const oldText = btnDlAll.textContent;
    btnDlAll.textContent = 'Downloading...';
    
    const format = bulkFormatSelect.value;
    const checkboxes = document.querySelectorAll('.card-checkbox:checked');
    
    for (let i = 0; i < checkboxes.length; i++) {
        const idx = checkboxes[i].dataset.index;
        const item = currentDownloads[idx];
        
        let targetUrl = item.url;
        let targetFilename = item.filename;
        
        if (format === 'image' && item.isVideo && item.thumbBlob) {
            targetUrl = item.thumbBlob;
            targetFilename = item.filename.replace('.mp4', '.jpg');
        }
        
        triggerDownload(targetUrl, targetFilename);
        await new Promise(r => setTimeout(r, 300));
    }
    
    btnDlAll.textContent = '✅ Done!';
    setTimeout(() => {
        updateSelectionCount();
    }, 2000);
});

document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => switchMode(btn.dataset.mode));
});

function switchMode(mode) {
    activeMode = mode;
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    const cfg = TABS[mode];
    urlInput.placeholder = cfg.placeholder;
    helperText.innerHTML  = cfg.helper;

    if (cfg.form === 'hl') {
        mainForm.classList.add('hidden');
        hlForm.classList.remove('hidden');
    } else {
        mainForm.classList.remove('hidden');
        hlForm.classList.add('hidden');
    }
    clearResults();
}

// ── Main form (stories + posts) ───────────────────────────────────────────────
mainForm.addEventListener('submit', async e => {
    e.preventDefault();
    const inputUrl = urlInput.value.trim();
    if (!inputUrl) return;
    clearResults();
    setLoading(true, 'main');
    try {
        const params = new URLSearchParams({ url: inputUrl });
        if (SESSION) params.set('session', SESSION);

        const res  = await fetch(`/api/media?${params}`);
        const data = await res.json();

        if (!res.ok) {
            if (data.needsSession) {
                showSessionError();
            } else {
                showError(data.error || `Error ${res.status}`);
            }
            return;
        }
        const label = { story: 'Story', post: 'Post / Reel', highlight: 'Highlight' }[data.type] || 'Media';
        resTitle.textContent = `${data.items.length} ${label} item${data.items.length !== 1 ? 's' : ''} · @${data.author}`;
        backBtn.classList.add('hidden');
        await renderMedia(data.items, data.author, data.type);
        results.classList.remove('hidden');
    } catch (err) {
        showError('Network error: ' + err.message);
    } finally {
        setLoading(false, 'main');
    }
});

// ── Highlights username form ───────────────────────────────────────────────────
hlForm.addEventListener('submit', async e => {
    e.preventDefault();
    const username = hlInput.value.trim().replace(/^@/, '');
    if (!username) return;
    hlUsername = username;
    clearResults();
    await loadHighlightsList(username);
});

async function loadHighlightsList(username) {
    setLoading(true, 'hl');
    try {
        const params = new URLSearchParams({ username });
        if (SESSION) params.set('session', SESSION);
        const res  = await fetch(`/api/highlights-list?${params}`);
        const data = await res.json();

        if (!res.ok) {
            if (data.needsSession) showSessionError();
            else showError(data.error || `Error ${res.status}`);
            return;
        }

        resTitle.textContent = `${data.highlights.length} Highlight${data.highlights.length !== 1 ? 's' : ''} · @${data.author}`;
        backBtn.classList.add('hidden');
        renderHighlightAlbums(data.highlights);
        results.classList.remove('hidden');
    } catch (err) {
        showError('Network error: ' + err.message);
    } finally {
        setLoading(false, 'hl');
    }
}

// Back button: return to highlights list
backBtn.addEventListener('click', async () => {
    clearResults();
    await loadHighlightsList(hlUsername);
});

// ── Render: highlight album grid ──────────────────────────────────────────────
function renderHighlightAlbums(highlights) {
    highlights.forEach((hl, i) => {
        const card = document.createElement('div');
        card.className = 'hl-card';
        card.style.cssText = `animation: fadeUp 0.4s ease forwards ${i * 0.05}s; opacity: 0`;
        card.innerHTML = `
            <div class="hl-cover">
                ${hl.coverUrl ? `<img src="/proxy-media?url=${encodeURIComponent(hl.coverUrl)}" alt="${esc(hl.title)}" loading="lazy">` : '🔖'}
            </div>
            <div class="hl-meta">
                <div class="hl-title">${esc(hl.title)}</div>
                <div class="hl-count">${hl.count || '?'} items</div>
            </div>
        `;
        card.addEventListener('click', () => openHighlight(hl));
        mediaGrid.appendChild(card);
    });
}

async function openHighlight(hl) {
    clearResults();
    setLoading(true, 'hl');
    try {
        const hlUrl = `https://www.instagram.com/stories/highlights/${hl.rawId}/`;
        const params = new URLSearchParams({ url: hlUrl });
        if (SESSION) params.set('session', SESSION);
        const res  = await fetch(`/api/media?${params}`);
        const data = await res.json();

        if (!res.ok) {
            if (data.needsSession) showSessionError();
            else showError(data.error || `Error ${res.status}`);
            return;
        }
        resTitle.textContent = `${data.items.length} items · ${esc(hl.title)}`;
        backBtn.classList.remove('hidden');
        await renderMedia(data.items, data.author, 'highlight');
        results.classList.remove('hidden');
    } catch (err) {
        showError('Network error: ' + err.message);
    } finally {
        setLoading(false, 'hl');
    }
}

// ── Render: media cards ────────────────────────────────────────────────────────
async function renderMedia(items, author, type) {
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const card = document.createElement('div');
        card.className = 'card';
        card.style.cssText = `animation: fadeUp 0.45s ease forwards ${i * 0.07}s; opacity: 0`;

        const isSquare  = type === 'post';
        const ext       = item.isVideo ? 'mp4' : 'jpg';
        const filename  = `ig_${author}_${type}_${i + 1}.${ext}`;
        const thumbClass = isSquare ? 'card-thumb square' : 'card-thumb';

        let actionsHtml = `<button class="btn-dl primary-dl" disabled>Loading…</button>`;
        if (item.isVideo && item.thumbUrl) {
            actionsHtml += `<button class="btn-dl secondary-dl" disabled>Loading Image…</button>`;
        }

        card.innerHTML = `
            <div class="${thumbClass}">
                <div class="spinner"></div>
            </div>
            <div class="card-actions">
                ${actionsHtml}
            </div>
        `;
        mediaGrid.appendChild(card);
        results.classList.remove('hidden');
        btnDlAll.classList.remove('hidden');
        btnSelectAll.classList.remove('hidden');
        bulkFormatSelect.classList.remove('hidden');

        const proxyUrl = `/proxy-media?url=${encodeURIComponent(item.originalUrl)}`;
        const thumbUrl = item.thumbUrl ? `/proxy-media?url=${encodeURIComponent(item.thumbUrl)}` : null;
        
        const thumb    = card.querySelector('.card-thumb');
        const dlBtn    = card.querySelector('.primary-dl');
        const dlImgBtn = card.querySelector('.secondary-dl');

        try {
            const blob = await fetchBlob(proxyUrl);
            const dlIndex = currentDownloads.length;
            const currentDlItem = { url: blob, filename, isVideo: item.isVideo };
            currentDownloads.push(currentDlItem);

            if (item.isVideo) {
                thumb.innerHTML = `
                    <input type="checkbox" class="card-checkbox" data-index="${dlIndex}" checked>
                    <video src="${blob}" class="story-video" muted playsinline loop
                        onmouseenter="this.play()" onmouseleave="this.pause()"></video>
                    <div class="badge video">▶ Video</div>
                    <div class="card-label">Item ${i + 1}</div>
                `;
                
                dlBtn.disabled = false;
                dlBtn.textContent = '⬇ Download Video';
                dlBtn.addEventListener('click', () => triggerDownload(blob, filename));

                if (dlImgBtn && thumbUrl) {
                    try {
                        const imgBlob = await fetchBlob(thumbUrl);
                        currentDlItem.thumbBlob = imgBlob;
                        dlImgBtn.disabled = false;
                        dlImgBtn.textContent = '⬇ Download Image';
                        dlImgBtn.addEventListener('click', () => triggerDownload(imgBlob, filename.replace('.mp4', '.jpg')));
                    } catch (e) {
                        dlImgBtn.remove(); // hide button if image fails to load
                    }
                }

            } else {
                thumb.innerHTML = `
                    <input type="checkbox" class="card-checkbox" data-index="${dlIndex}" checked>
                    <img src="${blob}" alt="@${author} item ${i + 1}">
                    <div class="card-label">Item ${i + 1}</div>
                `;
                dlBtn.disabled = false;
                dlBtn.textContent = '⬇ Download Image';
                dlBtn.addEventListener('click', () => triggerDownload(blob, filename));
            }
            
            const cb = thumb.querySelector('.card-checkbox');
            if (cb) cb.addEventListener('change', updateSelectionCount);
            
        } catch {
            thumb.innerHTML = `<span style="color:rgba(255,255,255,0.4);font-size:0.85rem">⚠ Load failed</span>`;
            dlBtn.textContent = 'Open Original';
            dlBtn.disabled = false;
            dlBtn.addEventListener('click', () => window.open(item.originalUrl, '_blank'));
            if (dlImgBtn) dlImgBtn.remove();
        }
    }
    updateSelectionCount();
}

// ── Error helpers ─────────────────────────────────────────────────────────────
function showError(msg) {
    errorText.textContent = msg;
    errorBox.classList.remove('hidden');
}

function showSessionError() {
    sessionPanel.classList.remove('collapsed');
    showError('A session cookie is required for stories & highlights. Fill in the field above ↑');
}

// ── Blob helpers ──────────────────────────────────────────────────────────────
async function fetchBlob(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(r.status);
    return URL.createObjectURL(await r.blob());
}

function triggerDownload(blobUrl, filename) {
    const a = Object.assign(document.createElement('a'), { href: blobUrl, download: filename });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

// ── UI state ──────────────────────────────────────────────────────────────────
function setLoading(on, which) {
    if (which === 'main') {
        fetchBtn.disabled = on;
        btnLabel.classList.toggle('hidden', on);
        btnSpinner.classList.toggle('hidden', !on);
    } else {
        hlFetchBtn.disabled = on;
        hlBtnLabel.classList.toggle('hidden', on);
        hlBtnSpinner.classList.toggle('hidden', !on);
    }
}

function clearResults() {
    results.classList.add('hidden');
    errorBox.classList.add('hidden');
    mediaGrid.innerHTML = '';
    backBtn.classList.add('hidden');
    btnDlAll.classList.add('hidden');
    btnSelectAll.classList.add('hidden');
    bulkFormatSelect.classList.add('hidden');
    currentDownloads = [];
}

function esc(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Init
switchMode('stories');

})();
