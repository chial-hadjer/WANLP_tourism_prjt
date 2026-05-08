/**
 * Results Display Functions
 * Displays search results, map, and extracted entities on the same page
 */

let allSites = [];

/**
 * Initialize Leaflet map
 */
function initializeMap() {
    const mapContainer = document.getElementById('map');
    
    if (!mapContainer) return;
    if (typeof L === 'undefined') {
        console.error('Leaflet library not loaded');
        return;
    }

    try {
        // Use window.leafletMap to avoid conflict with the ID "map"
        if (window.leafletMap && typeof window.leafletMap.remove === 'function') {
            console.log('[DEBUG] Valid map instance found, removing...');
            window.leafletMap.off();
            window.leafletMap.remove();
        }
        
        window.leafletMap = null;

        console.log('[DEBUG] Creating new map instance');
        // We still target the ID 'map', but store the result in leafletMap
        window.leafletMap = L.map('map').setView([28.0, 2.0], 5);

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap contributors',
            maxZoom: 19,
        }).addTo(window.leafletMap);

        setTimeout(() => {
            if (window.leafletMap) {
                window.leafletMap.invalidateSize();
                console.log('[DEBUG] Map refreshed');
            }
        }, 200);

    } catch (err) {
        console.error('Map initialization failed:', err);
    }
}

/**
 * Global variables to track map layers across different search extractions
 */
let currentMarkerLayer = null;
let currentBoundaryLayer = null;

/**
 * Render sites list and plot them on the map
 */
function renderSites(sites) {
    console.log('[DEBUG] renderSites called with', sites.length, 'sites');
    
    // 1. Ensure the map is ready (using our non-conflicting variable name)
    if (!window.leafletMap) {
        console.warn('[WARN] Map not initialized. Attempting to initialize...');
        initializeMap();
    }

    // 2. Clear previous search results from the map if they exist
    if (window.leafletMap) {
        if (currentMarkerLayer && window.leafletMap.hasLayer(currentMarkerLayer)) {
            window.leafletMap.removeLayer(currentMarkerLayer);
        }
        if (currentBoundaryLayer && window.leafletMap.hasLayer(currentBoundaryLayer)) {
            window.leafletMap.removeLayer(currentBoundaryLayer);
        }
    }

    // 3. Clear existing UI list cards
    const resultsSitesList = document.getElementById('resultsSitesList');
    if (resultsSitesList) {
        resultsSitesList.innerHTML = '';
    }

    // 4. Create fresh Leaflet Feature Groups for markers and boundaries
    const markerGroup = L.featureGroup();
    const boundaryGroup = L.featureGroup();

    // 5. Load GeoJSON and process sites
    fetch(`${API_BASE_URL}/geojson`)   // ✅ Use API_BASE_URL
        .then(res => {
            if (!res.ok) throw new Error('GeoJSON file not found');
            return res.json();
        })
        .then(geojsonData => {
            sites.forEach((site) => {
                // --- RENDER UI CARD ---
                const siteCard = document.createElement('div');
                siteCard.className = 'site-card';
                siteCard.innerHTML = `
                    ${site.image ? `<img src="${site.image}" alt="${site.name}" style="width:100%; height:120px; object-fit:cover; border-radius:4px; margin-bottom:8px;">` : ''}
                    <div class="site-header">
                        <div>
                            <div class="site-name">${site.name}</div>
                            <div class="site-city">📍 ${site.wilaya || site.city || 'Algeria'}</div>
                        </div>
                        <div class="site-rating">⭐ ${site.rating || 'N/A'}</div>
                    </div>
                    <div class="site-description">${site.description || 'Discovered via AI extraction.'}</div>
                    ${site.url ? `<div style="margin-top:8px;"><a href="${site.url}" target="_blank" style="color:#007bff; text-decoration:none; font-size:14px;">Continue reading on Wikipedia →</a></div>` : ''}
                `;
                if (resultsSitesList) resultsSitesList.appendChild(siteCard);

                // --- MAP LOGIC: WILAYA (Boundaries) ---
                if (site.type === "Wilaya") {
                    const matching = geojsonData.features.filter(f =>
                        f.properties.name?.toLowerCase() === site.name?.toLowerCase() ||
                        f.properties.name_ar === site.ar_name
                    );

                    if (matching.length > 0) {
                        L.geoJSON({ type: "FeatureCollection", features: matching }, {
                            style: {
                                color: '#2563eb',
                                weight: 2,
                                fillColor: '#3b82f6',
                                fillOpacity: 0.3
                            },
                            onEachFeature: (feature, layer) => {
                                layer.bindPopup(`<strong>${site.name}</strong><br>${site.ar_name || ''}`);
                            }
                        }).addTo(boundaryGroup);
                    } else {
                        addMarker(site, markerGroup); 
                    }
                } 
                // --- MAP LOGIC: MONUMENT / SITE (Markers) ---
                else {
                    addMarker(site, markerGroup);
                }
            });

            // 6. Add new layers to the global map instance
            if (window.leafletMap) {
                currentMarkerLayer = markerGroup.addTo(window.leafletMap);
                currentBoundaryLayer = boundaryGroup.addTo(window.leafletMap);

                // 7. Auto-adjust map zoom to fit all discovered sites
                const allLayers = L.featureGroup([markerGroup, boundaryGroup]);
                if (allLayers.getLayers().length > 0) {
                    window.leafletMap.fitBounds(allLayers.getBounds(), { padding: [50, 50] });
                }

                // Force map layout refresh
                setTimeout(() => window.leafletMap.invalidateSize(), 100);
            }
        })
        .catch(err => {
            console.error('[ERROR] GeoJSON error, falling back to markers:', err);
            sites.forEach(site => addMarker(site, markerGroup));
            
            if (window.leafletMap) {
                currentMarkerLayer = markerGroup.addTo(window.leafletMap);
                if (markerGroup.getLayers().length > 0) {
                    window.leafletMap.fitBounds(markerGroup.getBounds(), { padding: [50, 50] });
                }
            }
        });
}

/**
 * Helper — Creates a standard Leaflet marker and adds it to a group
 */
function addMarker(site, group) {
    if (!site.lat || !site.lng) return;

    L.marker([site.lat, site.lng])
        .bindPopup(`
            <div style="min-width:200px;">
                ${site.image ? `<img src="${site.image}" alt="${site.name}" style="width:100%; height:120px; object-fit:cover; border-radius:4px; margin-bottom:8px;">` : ''}
                <h4 style="margin:0 0 5px 0;">${site.name}</h4>
                <p style="margin:0 0 8px 0; font-size: 13px; color:#666;">
                    <strong>Type:</strong> ${site.type || 'N/A'}<br>
                    <strong>Wilaya:</strong> ${site.wilaya || 'N/A'}
                </p>
                ${site.description ? `<p style="margin:0; font-size: 13px;">${site.description}</p>` : ''}
                ${site.url ? `<p style="margin:8px 0 0 0;"><a href="${site.url}" target="_blank" style="color:#007bff; text-decoration:none;">Continue reading on Wikipedia →</a></p>` : ''}
            </div>
        `)
        .addTo(group);
}


/**
 * Render extracted entities
 */
function renderEntities(entities) {
    const entitiesList = document.getElementById('entitiesList');
    if (!entitiesList) return;
    entitiesList.innerHTML = '';

    entities.forEach((entity) => {
        const tag = document.createElement('span');
        tag.className = 'entity-tag';
        
        // Check if entity is the object from the AI pipeline
        if (entity && typeof entity === 'object' && entity.word) {
            // We show the word and the type (e.g., "Constantine (LOC)")
            tag.textContent = `${entity.word} (${entity.entity_group})`;
            
            // Optional: Color code for your defense
            if (entity.entity_group === 'LOC') tag.style.borderLeft = "4px solid #2196F3";
            if (entity.entity_group === 'SENTIMENT') tag.style.borderLeft = "4px solid #4CAF50";
        } else {
            tag.textContent = entity;
        }
        
        entitiesList.appendChild(tag);
    });
}

/**
 * Initialize filter panel with available types and epoques
 */
function initializeFilters() {
    console.log('[DEBUG] initializeFilters function called');
    
    fetch(`${API_BASE_URL}/filters`)
        .then(res => {
            console.log('[DEBUG] Filters API response status:', res.status);
            return res.json();
        })
        .then(data => {
            console.log('[DEBUG] Filters API response data:', data);
            
            // Populate type filters
            const typeFiltersDiv = document.getElementById('typeFilters');
            if (typeFiltersDiv && data.types) {
                console.log('[DEBUG] Populating type filters:', data.types);
                typeFiltersDiv.innerHTML = '';
                data.types.forEach(type => {
                    const label = document.createElement('label');
                    label.style.display = 'flex';
                    label.style.alignItems = 'center';
                    label.style.cursor = 'pointer';
                    label.style.fontSize = '13px';
                    label.innerHTML = `
                        <input type="checkbox" class="typeFilter" value="${type}" style="margin-right: 0.5rem; cursor: pointer;">
                        <span>${type}</span>
                    `;
                    typeFiltersDiv.appendChild(label);
                });
            } else {
                console.error('[ERROR] typeFilters div not found or no types data');
            }
            
            // Populate epoque filters
            const epoqueFiltersDiv = document.getElementById('epoqueFilters');
            if (epoqueFiltersDiv && data.epoques) {
                console.log('[DEBUG] Populating epoque filters:', data.epoques);
                epoqueFiltersDiv.innerHTML = '';
                data.epoques.forEach(epoque => {
                    const label = document.createElement('label');
                    label.style.display = 'flex';
                    label.style.alignItems = 'center';
                    label.style.cursor = 'pointer';
                    label.style.fontSize = '13px';
                    label.innerHTML = `
                        <input type="checkbox" class="epoqueFilter" value="${epoque}" style="margin-right: 0.5rem; cursor: pointer;">
                        <span>${epoque}</span>
                    `;
                    epoqueFiltersDiv.appendChild(label);
                });
            } else {
                console.error('[ERROR] epoqueFilters div not found or no epoques data');
            }
        })
        .catch(err => console.error('[ERROR] Error loading filters:', err));
}

/**
 * Apply selected filters and fetch matching sites
 */
function applyFilters() {
    console.log('[DEBUG] applyFilters function called');
    
    const searchInput = document.getElementById('searchFilter');
    const typeCheckboxes = document.querySelectorAll('.typeFilter:checked');
    const epoqueCheckboxes = document.querySelectorAll('.epoqueFilter:checked');
    
    const search = searchInput ? searchInput.value.trim() : '';
    const selectedTypes = Array.from(typeCheckboxes).map(cb => cb.value.trim()).filter(v => v);
    const selectedEpoques = Array.from(epoqueCheckboxes).map(cb => cb.value.trim()).filter(v => v);
    
    console.log('[DEBUG] Filter values:', {
        search: search,
        selectedTypes: selectedTypes,
        selectedEpoques: selectedEpoques
    });
    
    // Show loading spinner
    const spinner = document.getElementById('loadingSpinner');
    if (spinner) spinner.style.display = 'flex';
    
    fetch(`${API_BASE_URL}/browse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            search: search,
            types: selectedTypes,
            epoques: selectedEpoques
        })
    })
    .then(res => {
        console.log('[DEBUG] API response status:', res.status);
        return res.json();
    })
    .then(data => {
        console.log('[DEBUG] API response data:', data);
        if (spinner) spinner.style.display = 'none';
        
        if (data.success) {
            console.log(`[FILTER] Found ${data.count} matching sites`);
            renderSites(data.sites);
            
            // Show results container
            const resultsContainer = document.getElementById('resultsContainer');
            if (resultsContainer) {
                resultsContainer.style.display = 'block';
                const resultCount = document.getElementById('resultCount');
                if (resultCount) resultCount.textContent = `${data.count} sites found`;
            }
        } else {
            console.error('Filter error:', data.error);
        }
    })
    .catch(err => {
        console.error('[ERROR] Error applying filters:', err);
        if (spinner) spinner.style.display = 'none';
    });
}

/**
 * Clear all filter selections
 */
function clearFilters() {
    // Uncheck all checkboxes
    document.querySelectorAll('.typeFilter, .epoqueFilter').forEach(cb => cb.checked = false);
    
    // Clear search input
    const searchInput = document.getElementById('searchFilter');
    if (searchInput) searchInput.value = '';
    
    // Clear the map
    if (window.leafletMap) {
        if (currentMarkerLayer && window.leafletMap.hasLayer(currentMarkerLayer)) {
            window.leafletMap.removeLayer(currentMarkerLayer);
        }
        if (currentBoundaryLayer && window.leafletMap.hasLayer(currentBoundaryLayer)) {
            window.leafletMap.removeLayer(currentBoundaryLayer);
        }
    }
    
    const resultsContainer = document.getElementById('resultsContainer');
    if (resultsContainer) resultsContainer.style.display = 'none';
}

/**
 * Load all sites from the database
 */
function loadAllSites() {
    console.log('[DEBUG] loadAllSites function called');
    
    // Show loading spinner
    const spinner = document.getElementById('loadingSpinner');
    if (spinner) spinner.style.display = 'flex';
    
    // Clear selections first
    document.querySelectorAll('.typeFilter, .epoqueFilter').forEach(cb => cb.checked = false);
    const searchInput = document.getElementById('searchFilter');
    if (searchInput) searchInput.value = '';
    
    console.log('[DEBUG] Fetching all sites...');
    
    // Directly fetch all sites (empty filters)
    fetch(`${API_BASE_URL}/browse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            search: '',
            types: [],
            epoques: []
        })
    })
    .then(res => {
        console.log('[DEBUG] Load all API response status:', res.status);
        return res.json();
    })
    .then(data => {
        console.log('[DEBUG] Load all API response data:', data);
        if (spinner) spinner.style.display = 'none';
        
        if (data.success) {
            console.log(`[LOAD ALL] Found ${data.count} sites`);
            renderSites(data.sites);
            
            // Show results container
            const resultsContainer = document.getElementById('resultsContainer');
            if (resultsContainer) {
                resultsContainer.style.display = 'block';
                const resultCount = document.getElementById('resultCount');
                if (resultCount) resultCount.textContent = `${data.count} sites found`;
            }
        } else {
            console.error('Load all error:', data.error);
        }
    })
    .catch(err => {
        console.error('[ERROR] Error loading all sites:', err);
        if (spinner) spinner.style.display = 'none';
    });
}
