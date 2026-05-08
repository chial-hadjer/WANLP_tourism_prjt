/**
 * Bookmarks Page Application
 * Manages and displays saved tourism sites
 */

document.addEventListener('DOMContentLoaded', function () {
    const bookmarksList = document.getElementById('bookmarksList');
    const emptyState = document.getElementById('emptyState');
    const clearAllBtn = document.getElementById('clearAllBtn');

    // Load bookmarks from localStorage
    const bookmarks = JSON.parse(localStorage.getItem('tourismBookmarks') || '[]');

    console.log('[v0] Loaded bookmarks:', bookmarks.length);

    if (bookmarks.length === 0) {
        // Show empty state
        emptyState.style.display = 'block';
        bookmarksList.style.display = 'none';
        clearAllBtn.style.display = 'none';
    } else {
        // Show bookmarks
        emptyState.style.display = 'none';
        bookmarksList.style.display = 'flex';
        clearAllBtn.style.display = 'block';

        renderBookmarks(bookmarks);
    }

    // Clear all bookmarks handler
    if (clearAllBtn) {
        clearAllBtn.addEventListener('click', function () {
            if (confirm('Are you sure you want to clear all bookmarks?')) {
                localStorage.removeItem('tourismBookmarks');
                location.reload();
            }
        });
    }
});

/**
 * Render bookmarked sites
 */
function renderBookmarks(bookmarks) {
    const bookmarksList = document.getElementById('bookmarksList');
    bookmarksList.innerHTML = '';

    bookmarks.forEach((site, index) => {
        const siteCard = document.createElement('div');
        siteCard.className = 'site-card';
        siteCard.innerHTML = `
            <div class="site-header">
                <div>
                    <div class="site-name">${site.name}</div>
                    <div class="site-city">📍 ${site.city}</div>
                </div>
                <div class="site-rating">⭐ ${site.rating || 'N/A'}</div>
            </div>
            <div class="site-description">${site.description || 'No description available'}</div>
            <div class="site-actions">
                <button class="remove-btn" onclick="removeBookmark(event, ${index})">
                    🗑️ Remove
                </button>
            </div>
        `;
        bookmarksList.appendChild(siteCard);
    });
}

/**
 * Remove a bookmark
 */
function removeBookmark(event, index) {
    event.preventDefault();
    const bookmarks = JSON.parse(localStorage.getItem('tourismBookmarks') || '[]');
    const removed = bookmarks.splice(index, 1);
    
    localStorage.setItem('tourismBookmarks', JSON.stringify(bookmarks));
    console.log('[v0] Removed bookmark:', removed[0].name);
    
    // Refresh the page
    location.reload();
}
