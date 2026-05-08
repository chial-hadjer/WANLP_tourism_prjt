/**
 * API Configuration and Utilities
 * Handles all communication with Flask backend
 */

// Configure your Flask backend URL here
const API_BASE_URL = 'http://localhost:5000/api';

/**
 * Search for tourism sites in provided text
 * @param {string} text - The text to search for tourism sites
 * @returns {Promise<Object>} - Response with sites and entities
 */
async function searchSites(text) {
    try {
        const response = await fetch(`${API_BASE_URL}/search`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ text: text }),
        });

        if (!response.ok) {
            throw new Error(`API Error: ${response.status} - ${response.statusText}`);
        }

        const data = await response.json();
        console.log("API RESPONSE:", data); 
        return data;
    } catch (error) {
        console.error('[v0] Search API Error:', error);
        throw error;
    }
}

/**
 * Get all tourism sites with optional filtering
 * @param {Object} filters - Optional filters (city, wilaya, etc.)
 * @returns {Promise<Array>} - List of all sites
 */
async function getAllSites(filters = {}) {
    try {
        let url = `${API_BASE_URL}/sites`;
        const params = new URLSearchParams(filters);
        if (params.toString()) {
            url += `?${params.toString()}`;
        }

        const response = await fetch(url, {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
        });

        if (!response.ok) {
            throw new Error(`API Error: ${response.status}`);
        }

        const data = await response.json();
        return data.sites || [];
    } catch (error) {
        console.error('[v0] Get Sites API Error:', error);
        throw error;
    }
}

/**
 * Get a specific site by ID
 * @param {number} siteId - The site ID
 * @returns {Promise<Object>} - Site details
 */
async function getSiteById(siteId) {
    try {
        const response = await fetch(`${API_BASE_URL}/sites/${siteId}`, {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
        });

        if (!response.ok) {
            throw new Error(`API Error: ${response.status}`);
        }

        const data = await response.json();
        return data;
    } catch (error) {
        console.error('[v0] Get Site API Error:', error);
        throw error;
    }
}

/**
 * Get search statistics
 * @returns {Promise<Object>} - Statistics data
 */
async function getStatistics() {
    try {
        const response = await fetch(`${API_BASE_URL}/statistics`, {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
        });

        if (!response.ok) {
            throw new Error(`API Error: ${response.status}`);
        }

        const data = await response.json();
        return data;
    } catch (error) {
        console.error('[v0] Statistics API Error:', error);
        throw error;
    }
}

/**
 * Handle API errors gracefully
 * @param {Error} error - The error object
 * @returns {string} - User-friendly error message
 */
function getErrorMessage(error) {
    if (error.message.includes('API Error')) {
        return 'Failed to connect to the server. Make sure Flask backend is running on http://localhost:5000';
    }
    if (error.message.includes('Failed to fetch')) {
        return 'Network error. Check your internet connection and server status.';
    }
    return error.message || 'An unexpected error occurred';
}
