/**
 * Homepage Application
 * Handles search form submission and displays results on the same page
 */

document.addEventListener('DOMContentLoaded', function () {
    const searchForm = document.getElementById('searchForm');
    const searchInput = document.getElementById('searchInput');
    const urlInput = document.getElementById('urlInput');
    const fileInput = document.getElementById('fileInput');
    const loadingSpinner = document.getElementById('loadingSpinner');
    const errorMessage = document.getElementById('errorMessage');
    const featuresSection = document.getElementById('featuresSection');
    const resultsContainer = document.getElementById('resultsContainer');

    // --- Input Tab Switching ---
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', function () {
            const tabName = this.dataset.tab;
            
            // Update active tab
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            this.classList.add('active');
            
            // Show/hide input methods
            document.querySelectorAll('.input-method').forEach(method => method.classList.remove('active'));
            document.getElementById(tabName).classList.add('active');
            updateSubmitButtonVisibility(tabName);
        });
    });

    function updateSubmitButtonVisibility(tabName) {
        const submitBtn = document.getElementById('submitBtn');
        if (!submitBtn) return;
        submitBtn.style.display = tabName === 'text-input' ? 'inline-flex' : 'none';
    }

    // Ensure correct button visibility on initial page load
    updateSubmitButtonVisibility('text-input');

    // --- File Upload Handler ---
    const fileUploadArea = document.querySelector('.file-upload-area');
    if (fileUploadArea) {
        fileUploadArea.addEventListener('click', () => fileInput.click());
        
        fileUploadArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            fileUploadArea.style.borderColor = 'var(--primary-color)';
            fileUploadArea.style.background = 'rgba(37, 99, 235, 0.1)';
        });
        
        fileUploadArea.addEventListener('dragleave', () => {
            fileUploadArea.style.borderColor = 'var(--gray-300)';
            fileUploadArea.style.background = 'transparent';
        });
        
        fileUploadArea.addEventListener('drop', (e) => {
            e.preventDefault();
            fileUploadArea.style.borderColor = 'var(--gray-300)';
            fileUploadArea.style.background = 'transparent';
            
            const files = e.dataTransfer.files;
            if (files.length > 0) {
                fileInput.files = files;
                handleFileUpload(files[0]);
            }
        });
    }

    fileInput?.addEventListener('change', function () {
        if (this.files.length > 0) {
            handleFileUpload(this.files[0]);
        }
    });

    // --- DISABLED: Fetch URL Handler (performance issue) ---
    /*
    document.getElementById('fetchUrlBtn')?.addEventListener('click', async function (e) {
        e.preventDefault();
        const url = urlInput.value.trim();

        if (!url) { showError('Please enter a URL'); return; }
        if (!/^https?:\/\/.+/.test(url)) {
            showError('Please enter a valid URL starting with http:// or https://');
            return;
        }

        try {
            this.disabled = true;
            this.textContent = '⏳ Fetching…';
            loadingSpinner.style.display = 'flex';
            loadingSpinner.querySelector('p').textContent = 'Fetching page content…';
            errorMessage.style.display = 'none';

            const response = await fetch(`${API_BASE_URL}/fetch-url`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url })
            });
            const data = await response.json();
            if (!data.success) throw new Error(data.error || 'Failed to fetch URL');

            searchInput.value = data.content;
            showPreprocessStats(data.stats, `📰 ${data.title || url}`);

            // Switch to text tab so user can see what was extracted
            document.querySelector('[data-tab="text-input"]').click();
            loadingSpinner.style.display = 'none';

            // Auto-run extraction
            await runExtraction();

        } catch (error) {
            showError('Failed to fetch URL: ' + error.message);
            loadingSpinner.style.display = 'none';
        } finally {
            this.disabled = false;
            this.textContent = 'Fetch Content from URL';
            loadingSpinner.querySelector('p').textContent = 'Processing your text...';
        }
    });
    */

    // --- Character/Word Count ---
    searchInput?.addEventListener('input', function () {
        const chars = this.value.length;
        const words = this.value.trim().split(/\s+/).filter(w => w).length;
        document.getElementById('charCount').textContent = chars + ' characters';
        document.getElementById('wordCount').textContent = words + ' words';
    });

    // --- NEW: Initialize map immediately on page load ---
    console.log('[DEBUG] Initializing map on page load');
    initializeMap();

    // --- NEW: Initialize filters on page load ---
    console.log('[DEBUG] Initializing filters');
    initializeFilters();
    
    // Add event listeners to filter buttons
    const applyFilterBtn = document.getElementById('applyFilterBtn');
    const clearFilterBtn = document.getElementById('clearFilterBtn');
    const loadAllBtn = document.getElementById('loadAllBtn');
    
    if (applyFilterBtn) {
        console.log('[DEBUG] Adding click listener to applyFilterBtn');
        applyFilterBtn.addEventListener('click', function() {
            console.log('[DEBUG] Apply Filters button clicked');
            applyFilters();
        });
    } else {
        console.error('[ERROR] applyFilterBtn not found');
    }
    
    if (clearFilterBtn) {
        console.log('[DEBUG] Adding click listener to clearFilterBtn');
        clearFilterBtn.addEventListener('click', function() {
            console.log('[DEBUG] Clear Filters button clicked');
            clearFilters();
        });
    } else {
        console.error('[ERROR] clearFilterBtn not found');
    }
    
    if (loadAllBtn) {
        console.log('[DEBUG] Adding click listener to loadAllBtn');
        loadAllBtn.addEventListener('click', function() {
            console.log('[DEBUG] Load All Sites button clicked');
            loadAllSites();
        });
    } else {
        console.error('[ERROR] loadAllBtn not found');
    }
    
    // New LLM query handling
    const llmQueryBtn = document.getElementById('llmQueryBtn');
    if (llmQueryBtn) {
        console.log('[DEBUG] Adding click listener to llmQueryBtn');
        llmQueryBtn.addEventListener('click', function () {
            runLLMQuery();
        });
    } else {
        console.error('[ERROR] llmQueryBtn not found');
    }

    // Allow Enter key in search filter
    const searchFilter = document.getElementById('searchFilter');
    if (searchFilter) {
        searchFilter.addEventListener('keypress', function(e) {
            if (e.key === 'Enter') {
                applyFilters();
            }
        });
    }

    const llmQueryInput = document.getElementById('llmQuery');
    if (llmQueryInput) {
        llmQueryInput.addEventListener('keypress', function(e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                runLLMQuery();
            }
        });
    }

    // ── CORE EXTRACTION — SSE streaming, sentence-by-sentence ─────
    async function runExtraction() {
        const searchText = searchInput.value.trim();
        if (!searchText) { showError('No text to analyse — please enter, upload or fetch content first.'); return; }
        if (searchText.length < 10) { showError('Please provide at least 10 characters.'); return; }

        // Setup UI
        loadingSpinner.style.display = 'flex';
        loadingSpinner.querySelector('p').textContent = 'Starting analysis…';
        errorMessage.style.display = 'none';
        searchForm.style.opacity = '0.7';
        document.getElementById('submitBtn').disabled = true;
        resultsContainer.style.display = 'block';
        featuresSection.style.display = 'none';

        // Clear previous sentence section
        const oldSection = document.getElementById('sentencesSection');
        if (oldSection) oldSection.remove();

        // Create sentence section ABOVE resultsContainer
        const sentencesSection = document.createElement('section');
        sentencesSection.id = 'sentencesSection';
        sentencesSection.className = 'sentences-section';
        resultsContainer.parentNode.insertBefore(sentencesSection, resultsContainer);
        sentencesSection.innerHTML = `
            <div class="sentences-header">
                <h2>🔬 Sentence-by-Sentence Analysis</h2>
                <span id="sentenceProgress" class="sentence-progress"></span>
            </div>
            <div id="entitiesInline" class="entities-inline-panel">
                <h3>🏷️ Extracted Entities</h3>
                <div id="entitiesInlineList" class="entities-list"></div>
            </div>
            <div id="sentencesList"></div>
        `;

        const sentencesList    = document.getElementById('sentencesList');
        const entitiesInlineList = document.getElementById('entitiesInlineList');
        const progressLabel    = document.getElementById('sentenceProgress');

        let allSites = {};
        let sentenceCount = 0;
        let totalSentences = '?';

        try {
            const resp = await fetch(`${API_BASE_URL}/search-stream`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: searchText })
            });

            if (!resp.ok) throw new Error(`Server error ${resp.status}`);

            const reader = resp.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            loadingSpinner.style.display = 'none';

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });

                // Process complete SSE lines
                const lines = buffer.split('\n');
                buffer = lines.pop(); // keep incomplete line

                for (const line of lines) {
                    if (!line.startsWith('data: ')) continue;
                    let msg;
                    try { msg = JSON.parse(line.slice(6)); } catch { continue; }

                    if (msg.type === 'sentence') {
                        totalSentences = msg.total;
                        sentenceCount++;
                        progressLabel.textContent = `${sentenceCount} / ${msg.total} sentences`;

                        // Add sentence card with annotation
                        appendSentenceCard(sentencesList, msg, sentenceCount);

                        // Add new entities to inline panel
                        appendEntities(entitiesInlineList, msg.entities);

                        // Accumulate sites
                        (msg.sites || []).forEach(s => { allSites[s.name] = s; });

                    } else if (msg.type === 'done') {
                        // Render site cards + map
                        const siteList = Object.values(allSites);
                        const resultCount = document.getElementById('resultCount');
                        if (resultCount) resultCount.textContent =
                            `Found ${siteList.length} tourism site${siteList.length !== 1 ? 's' : ''} in ${sentenceCount} sentence${sentenceCount !== 1 ? 's' : ''}`;

                        if (siteList.length > 0) renderSites(siteList);
                        else {
                            const list = document.getElementById('resultsSitesList');
                            if (list) list.innerHTML = '<p class="no-results">No tourism sites found.</p>';
                        }

                        const mapElement = document.getElementById('map');
                        if (mapElement) {
                            mapElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        } else {
                            resultsContainer.scrollIntoView({ behavior: 'smooth' });
                        }
                        progressLabel.textContent = `✅ Done — ${sentenceCount} sentences`;

                    } else if (msg.type === 'error') {
                        console.warn(`Sentence ${msg.index} error:`, msg.error);
                    }
                }
            }
        } catch (err) {
            console.error('[v0] Stream error:', err);
            showError(getErrorMessage(err));
        } finally {
            loadingSpinner.style.display = 'none';
            searchForm.style.opacity = '1';
            document.getElementById('submitBtn').disabled = false;
        }
    }

    function appendSentenceCard(container, msg, num) {
        const div = document.createElement('div');
        div.className = 'sentence-result' + (msg.sites?.length ? ' has-sites' : '');

        const annotated = renderSentenceAnnotation(msg.sentence, msg.entities);

        let sitesHTML = '';
        if (msg.sites?.length) {
            sitesHTML = `<div class="sentence-sites">🗺️ <strong>Sites:</strong> ${
                msg.sites.map(s => `<span class="site-tag">${s.name}</span>`).join('')
            }</div>`;
        }
        let sentimentsHTML = '';
        if (msg.sentiments?.length) {
            sentimentsHTML = `<div class="sentence-sentiments">💭 <strong>Sentiment:</strong> ${
                msg.sentiments.map(s => {
                    const cls = s.label?.toLowerCase().includes('pos') ? 'positive' :
                                s.label?.toLowerCase().includes('neg') ? 'negative' : 'neutral';
                    return `<span class="sentiment-tag ${cls}">${s.word} (${s.label})</span>`;
                }).join('')
            }</div>`;
        }

        div.innerHTML = `
            <div class="sentence-number">Sentence ${num}</div>
            <div class="sentence-text">${annotated}</div>
            ${sitesHTML}${sentimentsHTML}
        `;
        // Animate in
        div.style.opacity = '0';
        div.style.transform = 'translateY(8px)';
        container.appendChild(div);
        requestAnimationFrame(() => {
            div.style.transition = 'opacity 0.3s, transform 0.3s';
            div.style.opacity = '1';
            div.style.transform = 'translateY(0)';
        });
    }

    function appendEntities(container, entities) {
        (entities || []).forEach(ent => {
            // Avoid duplicate words
            const existing = [...container.querySelectorAll('.entity-tag')].map(el => el.dataset.key);
            const key = `${ent.word}|${ent.entity_group}`;
            if (existing.includes(key)) return;

            const tag = document.createElement('span');
            tag.className = 'entity-tag';
            tag.dataset.key = key;
            tag.textContent = `${ent.word} (${ent.entity_group})`;
            if (ent.entity_group === 'LOC')       tag.style.borderLeft = '4px solid #3b82f6';
            else if (ent.entity_group === 'PER')  tag.style.borderLeft = '4px solid #22c55e';
            else if (ent.entity_group === 'ORG')  tag.style.borderLeft = '4px solid #eab308';
            else if (ent.entity_group === 'SENTIMENT') tag.style.borderLeft = '4px solid #f43f5e';
            container.appendChild(tag);
        });
    }

    if (searchForm) {
        searchForm.addEventListener('submit', function (e) {
            e.preventDefault();
            runExtraction();
        });
    }

    function showError(message) {
        errorMessage.textContent = message;
        errorMessage.style.display = 'block';
    }

    // ── PREPROCESSING STATS BANNER ────────────────────────────────
    function showPreprocessStats(stats, label) {
        let banner = document.getElementById('preprocessBanner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'preprocessBanner';
            banner.className = 'preprocess-banner';
            searchInput.parentNode.insertBefore(banner, searchInput);
        }
        if (!stats) { banner.style.display = 'none'; return; }
        banner.style.display = 'flex';
        banner.innerHTML = `
            <span class="preprocess-label">${label}</span>
            <span class="preprocess-stat">📝 ${stats.word_count} words</span>
            <span class="preprocess-stat">🔤 ${stats.cleaned_length} chars</span>
            <span class="preprocess-stat">📄 ${stats.line_count} lines</span>
            ${stats.original_length !== stats.cleaned_length
                ? `<span class="preprocess-stat preprocess-cleaned">✂️ ${stats.original_length - stats.cleaned_length} chars cleaned</span>`
                : ''}
        `;
    }

    async function runLLMQuery() {
        const queryInput = document.getElementById('llmQuery');
        const llmCountResult = document.getElementById('llmCountResult');
        if (llmCountResult) llmCountResult.textContent = '';
        const query = queryInput ? queryInput.value.trim() : '';
        if (!query) {
            showError('Please enter a query for the AI.');
            return;
        }

        loadingSpinner.style.display = 'flex';
        loadingSpinner.querySelector('p').textContent = 'Running AI query…';
        errorMessage.style.display = 'none';
        resultsContainer.style.display = 'block';
        featuresSection.style.display = 'none';

        try {
            const response = await llmQuery(query);
            if (!response.success) {
                throw new Error(response.error || 'LLM query failed');
            }

            const sites = response.sites || [];
            const countLabel = document.getElementById('resultCount');
            if (countLabel) {
                countLabel.textContent = response.message || `${sites.length} sites found`;
            }

            const llmCountResult = document.getElementById('llmCountResult');
            if (llmCountResult) {
                if (response.intent === 'count') {
                    llmCountResult.textContent = `Count intent: ${response.count} matching sites`;
                } else {
                    llmCountResult.textContent = '';
                }
            }

            renderSites(sites);

            if (sites.length === 0) {
                const list = document.getElementById('resultsSitesList');
                if (list) list.innerHTML = '<p class="no-results">No places found for that query.</p>';
            }

            const mapElement = document.getElementById('map');
            if (mapElement) {
                mapElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } else {
                resultsContainer.scrollIntoView({ behavior: 'smooth' });
            }
        } catch (err) {
            console.error('[ERROR] LLM query failed:', err);
            const llmCountResult = document.getElementById('llmCountResult');
            if (llmCountResult) llmCountResult.textContent = '';
            showError(err.message || 'LLM query failed.');
        } finally {
            loadingSpinner.style.display = 'none';
            loadingSpinner.querySelector('p').textContent = 'Processing your text...';
        }
    }

    function handleFileUpload(file) {
        const ext = '.' + file.name.split('.').pop().toLowerCase();
        const allowed = ['.txt', '.pdf', '.docx'];
        if (!allowed.includes(ext)) {
            showError(`Unsupported file "${file.name}". Please use .txt, .pdf, or .docx`);
            return;
        }

        const uploadLabel = document.querySelector('.file-upload-area p');
        if (uploadLabel) uploadLabel.textContent = `📄 ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;

        loadingSpinner.style.display = 'flex';
        loadingSpinner.querySelector('p').textContent = `Extracting text from ${ext} file…`;
        errorMessage.style.display = 'none';

        const formData = new FormData();
        formData.append('file', file);

        fetch(`${API_BASE_URL}/upload-file`, {
            method: 'POST',
            body: formData
        })
        .then(res => res.json())
        .then(async data => {
            loadingSpinner.style.display = 'none';
            if (!data.success) {
                showError(data.error || 'File processing failed');
                return;
            }
            searchInput.value = data.content;
            showPreprocessStats(data.stats, `📁 ${data.filename}`);
            document.querySelector('[data-tab="text-input"]').click();
            errorMessage.style.display = 'none';
            // Always run streaming extraction on the loaded text
            await runExtraction();
        })
        .catch(err => {
            loadingSpinner.style.display = 'none';
            showError('File upload failed: ' + err.message);
        });
    }

    // ── SENTENCE ANNOTATION RENDERER ──────────────────────────────
    function renderSentenceAnnotation(text, entities) {
        const colorMap = {
            'LOC':       { bg: '#dbeafe', border: '#3b82f6', label: 'LOC'  },
            'PER':       { bg: '#dcfce7', border: '#22c55e', label: 'PER'  },
            'ORG':       { bg: '#fef9c3', border: '#eab308', label: 'ORG'  },
            'MISC':      { bg: '#f3e8ff', border: '#a855f7', label: 'MISC' },
            'SENTIMENT': { bg: '#ffe4e6', border: '#f43f5e', label: 'SENT' },
        };

        const spans = (entities || [])
            .filter(e => typeof e.start === 'number' && typeof e.end === 'number')
            .sort((a, b) => a.start - b.start);

        let html = '';
        let cursor = 0;
        spans.forEach(ent => {
            const start = Math.max(ent.start, cursor);
            const end = ent.end;
            if (start >= end) return;
            html += escapeHtml(text.slice(cursor, start));
            const word = escapeHtml(text.slice(start, end));
            const c = colorMap[ent.entity_group] || { bg: '#f3f4f6', border: '#6b7280', label: ent.entity_group };
            const score = ent.score ? ` · ${(ent.score * 100).toFixed(0)}%` : '';
            html += `<mark class="anno-mark" style="background:${c.bg}; border-bottom:3px solid ${c.border};" title="${ent.entity_group}${score}">${word}<sup class="anno-label" style="color:${c.border};">${c.label}</sup></mark>`;
            cursor = end;
        });
        html += escapeHtml(text.slice(cursor));
        return html;
    }

    function escapeHtml(str) {
        return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }
});