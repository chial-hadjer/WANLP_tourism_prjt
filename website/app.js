/**
 * Homepage Application
 * Handles search form submission and navigation to results page
 */

document.addEventListener('DOMContentLoaded', function () {
    const searchForm = document.getElementById('searchForm');
    const searchInput = document.getElementById('searchInput');
    const loadingSpinner = document.getElementById('loadingSpinner');
    const errorMessage = document.getElementById('errorMessage');

    if (searchForm) {
        searchForm.addEventListener('submit', async function (e) {
            e.preventDefault();

            const searchText = searchInput.value.trim();

            // Validation
            if (!searchText) {
                showError('Please enter some text');
                return;
            }

            if (searchText.length < 10) {
                showError('Please enter at least 10 characters');
                return;
            }

            try {
                // Show loading state
                loadingSpinner.style.display = 'flex';
                errorMessage.style.display = 'none';
                searchForm.style.opacity = '0.6';
                searchForm.querySelector('button').disabled = true;

                // Call API to search
                console.log('[v0] Starting search with text:', searchText.substring(0, 50) + '...');
                const result = await searchSites(searchText);

                // Store search data in session storage for results page
                sessionStorage.setItem('searchText', searchText);
                sessionStorage.setItem('searchResults', JSON.stringify(result));

                // Navigate to results page
                window.location.href = 'results.html';
            } catch (error) {
                console.error('[v0] Search error:', error);
                showError(getErrorMessage(error));
                loadingSpinner.style.display = 'none';
                searchForm.style.opacity = '1';
                searchForm.querySelector('button').disabled = false;
            }
        });
    }

    function showError(message) {
        errorMessage.textContent = message;
        errorMessage.style.display = 'block';
    }
});
