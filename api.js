/**
 * API Configuration and Utilities
 * Handles all communication with Flask backend
 */

// Configure your Flask backend URL here
const API_BASE_URL = (window.location.origin && window.location.origin !== 'null'
    ? window.location.origin
    : 'http://127.0.0.1:5000') + '/api';

/**
 * Search for tourism sites in provided text
 * @param {string} text - The text to search for tourism sites
 * @returns {Promise<Object>} - Response with sites and entities
 */
async function searchSites(text) {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 60000); // 60 second timeout

        const response = await fetch(`${API_BASE_URL}/search`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ text: text }),
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
            throw new Error(`API Error: ${response.status} - ${response.statusText}`);
        }

        const data = await response.json();
        console.log("API RESPONSE:", data); 
        return data;
    } catch (error) {
        if (error.name === 'AbortError') {
            throw new Error('Request timed out. The model processing is taking too long. Please try with shorter text.');
        }
        console.error('[v0] Search API Error:', error);
        throw error;
    }
}

/**
 * Query the backend AI/LLM endpoint for natural language requests
 * @param {string} query - The user's query
 * @param {Object} [options={}] - Optional settings
 * @returns {Promise<Object>} - Response with matching sites
 */
async function llmQuery(query, options = {}) {
    try {
        const response = await fetch(`${API_BASE_URL}/llm-query`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                query,
                use_groq: options.useGroq || false,
            }),
        });

        if (!response.ok) {
            const errorBody = await response.text();
            throw new Error(`API Error: ${response.status} - ${response.statusText} ${errorBody}`);
        }

        return response.json();
    } catch (error) {
        console.error('[v0] LLM Query Error:', error);
        throw error;
    }
}

/**
 * Fetch content from a URL
 * @param {string} url - The URL to fetch content from
 * @returns {Promise<Object>} - Content and metadata
 */
async function fetchUrlContent(url) {
    try {
        // Simple fetch that extracts visible text from a URL
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        
        const html = await response.text();
        
        // Simple text extraction (remove scripts, styles, etc.)
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        
        // Remove script and style tags
        Array.from(doc.querySelectorAll('script, style')).forEach(el => el.remove());
        
        // Get text content
        const content = doc.body.textContent || '';
        const cleanedContent = content.replace(/\s+/g, ' ').trim();
        
        return {
            success: true,
            content: cleanedContent.substring(0, 5000) // Limit to first 5000 chars
        };
    } catch (error) {
        console.error('[v0] Fetch URL Error:', error);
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
        return `Failed to connect to the server. Make sure Flask backend is running and reachable at ${API_BASE_URL}`;
    }
    if (error.message.includes('Failed to fetch')) {
        return 'Network error. Check your internet connection and server status.';
    }
    return error.message || 'An unexpected error occurred';
}
