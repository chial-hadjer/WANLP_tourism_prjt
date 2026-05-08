// Debug filter functionality
console.log('=== FILTER DEBUG START ===');

// Check if functions exist
console.log('initializeFilters function exists:', typeof initializeFilters === 'function');
console.log('applyFilters function exists:', typeof applyFilters === 'function');
console.log('clearFilters function exists:', typeof clearFilters === 'function');
console.log('loadAllSites function exists:', typeof loadAllSites === 'function');

// Check DOM elements
const elements = {
    filterPanel: document.getElementById('filterPanel'),
    typeFilters: document.getElementById('typeFilters'),
    epoqueFilters: document.getElementById('epoqueFilters'),
    searchFilter: document.getElementById('searchFilter'),
    applyFilterBtn: document.getElementById('applyFilterBtn'),
    clearFilterBtn: document.getElementById('clearFilterBtn'),
    loadAllBtn: document.getElementById('loadAllBtn')
};

console.log('DOM elements exist:', Object.fromEntries(
    Object.entries(elements).map(([key, el]) => [key, !!el])
));

// Check if filters are populated
setTimeout(() => {
    const typeCheckboxes = document.querySelectorAll('.typeFilter');
    const epoqueCheckboxes = document.querySelectorAll('.epoqueFilter');
    console.log('Type checkboxes found:', typeCheckboxes.length);
    console.log('Epoque checkboxes found:', epoqueCheckboxes.length);

    if (typeCheckboxes.length > 0) {
        console.log('First type checkbox:', typeCheckboxes[0].value);
    }
    if (epoqueCheckboxes.length > 0) {
        console.log('First epoque checkbox:', epoqueCheckboxes[0].value);
    }
}, 2000);

// Test API calls
console.log('Testing API calls...');
fetch(`${API_BASE_URL}/filters`)
    .then(res => res.json())
    .then(data => {
        console.log('API /filters response:', data);
    })
    .catch(err => console.error('API /filters error:', err));

fetch(`${API_BASE_URL}/browse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ search: '', types: ['fort'], epoques: [] })
})
    .then(res => res.json())
    .then(data => {
        console.log('API /browse response:', data);
    })
    .catch(err => console.error('API /browse error:', err));

console.log('=== FILTER DEBUG END ===');