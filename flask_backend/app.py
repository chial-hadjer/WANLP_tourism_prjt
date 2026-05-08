from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from transformers import pipeline
import torch
import pandas as pd
import requests
import traceback
import os
import io
import fitz  # PyMuPDF — handles Arabic/RTL correctly
from docx import Document
import json
from bs4 import BeautifulSoup
import re
import unicodedata
import math
from urllib.parse import quote
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

# Optional Groq LLM support
try:
    from groq import Groq
    GROQ_CLIENT = Groq(api_key=os.environ.get('GROQ_API_KEY', '')) if os.environ.get('GROQ_API_KEY') else None
except Exception:
    GROQ_CLIENT = None

# Global Wikipedia cache and session
WIKI_CACHE = {}
WIKI_SESSION = requests.Session()
WIKI_HEADERS = {'User-Agent': 'TourismExplorer/1.0'}
WIKI_SESSION.mount('https://', HTTPAdapter(max_retries=Retry(total=2, backoff_factor=0.5, status_forcelist=[429, 500, 502, 503, 504], allowed_methods=['GET', 'POST'])))

# Configure static files to serve from parent directory
app = Flask(__name__, static_folder='..', static_url_path='/')
CORS(app)

# ── CONFIGURATION ────────────────────────────────────────────────
base_path = os.path.dirname(os.path.abspath(__file__))
DEFAULT_MODEL_PATH = os.path.join(base_path, 'model')
MODEL_PATH = os.environ.get('MODEL_PATH', DEFAULT_MODEL_PATH)
SENTIMENT_MODEL = os.environ.get('SENTIMENT_MODEL', "CAMeL-Lab/bert-base-arabic-camelbert-mix-sentiment")

if not os.path.isdir(MODEL_PATH):
    raise FileNotFoundError(f"MODEL_PATH not found or is not a directory: {MODEL_PATH}")

# ── WIKIPEDIA HELPERS ───────────────────────────────────────────
def parse_wikipedia_html(page_url):
    try:
        response = WIKI_SESSION.get(page_url, headers=WIKI_HEADERS, timeout=8)
        if not response.ok:
            return {}

        soup = BeautifulSoup(response.text, 'html.parser')
        description = None
        for para in soup.select('div.mw-parser-output > p'):
            text = para.get_text().strip()
            if text and len(re.findall(r"\S+", text)) >= 8:
                words = re.findall(r"\S+", text)
                description = ' '.join(words[:30]).strip()
                if len(words) > 30:
                    description += '...'
                break

        image_url = None
        candidate = soup.select_one('.infobox img') or soup.select_one('.thumbimage')
        if candidate and candidate.has_attr('src'):
            image_url = candidate['src']
            if image_url.startswith('//'):
                image_url = 'https:' + image_url

        if not image_url:
            meta = soup.find('meta', property='og:image')
            if meta and meta.get('content'):
                image_url = meta['content']

        return {
            'description': description,
            'image': image_url,
            'url': page_url
        }
    except Exception:
        return {}


def get_wiki_data(site_name):
    """Fetches image, description, and Wikipedia URL."""
    if not site_name or not isinstance(site_name, str):
        return {
            'image': "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300' viewBox='0 0 400 300'%3E%3Crect width='400' height='300' fill='%23e5e7eb'/%3E%3Ctext x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='16' fill='%236b7280'%3ENo Image%3C/text%3E%3C/svg%3E",
            'description': None,
            'url': None
        }

    cache_key = site_name.strip().lower()
    if cache_key in WIKI_CACHE:
        return WIKI_CACHE[cache_key].copy()

    wiki_info = {
        'image': "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300' viewBox='0 0 400 300'%3E%3Crect width='400' height='300' fill='%23e5e7eb'/%3E%3Ctext x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='16' fill='%236b7280'%3ENo Image%3C/text%3E%3C/svg%3E",
        'description': None,
        'url': None
    }

    formatted_name = quote(site_name.replace(' ', '_'), safe='_')
    api_url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{formatted_name}"

    try:
        response = WIKI_SESSION.get(api_url, headers=WIKI_HEADERS, timeout=6)
        if response.status_code == 200:
            data = response.json()
            extract = data.get('extract')
            if extract:
                words = re.findall(r"\S+", extract)
                short = ' '.join(words[:30]).strip()
                if len(words) > 30:
                    short += '...'
                wiki_info['description'] = short

            image_url = None
            if isinstance(data.get('thumbnail'), dict):
                image_url = data['thumbnail'].get('source')
            if not image_url and isinstance(data.get('originalimage'), dict):
                image_url = data['originalimage'].get('source')
            if image_url:
                wiki_info['image'] = image_url

            if isinstance(data.get('content_urls'), dict):
                desktop = data['content_urls'].get('desktop')
                if isinstance(desktop, dict):
                    wiki_info['url'] = desktop.get('page')

            if not wiki_info['url']:
                wiki_info['url'] = f"https://en.wikipedia.org/wiki/{formatted_name}"

        if response.status_code != 200 or not wiki_info['description']:
            search_url = 'https://en.wikipedia.org/w/api.php'
            params = {
                'action': 'query',
                'list': 'search',
                'srsearch': site_name,
                'format': 'json',
                'srlimit': 1
            }
            search_resp = WIKI_SESSION.get(search_url, headers=WIKI_HEADERS, params=params, timeout=6)
            if search_resp.status_code == 200:
                search_data = search_resp.json()
                hits = search_data.get('query', {}).get('search', [])
                if hits:
                    title = hits[0].get('title')
                    if title:
                        fallback_name = quote(title.replace(' ', '_'), safe='_')
                        fallback_url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{fallback_name}"
                        response = WIKI_SESSION.get(fallback_url, headers=WIKI_HEADERS, timeout=6)
                        if response.status_code == 200:
                            data = response.json()
                            extract = data.get('extract')
                            if extract:
                                words = re.findall(r"\S+", extract)
                                short = ' '.join(words[:30]).strip()
                                if len(words) > 30:
                                    short += '...'
                                wiki_info['description'] = short
                            image_url = None
                            if isinstance(data.get('thumbnail'), dict):
                                image_url = data['thumbnail'].get('source')
                            if not image_url and isinstance(data.get('originalimage'), dict):
                                image_url = data['originalimage'].get('source')
                            if image_url:
                                wiki_info['image'] = image_url
                            wiki_info['url'] = f"https://en.wikipedia.org/wiki/{quote(title.replace(' ', '_'), safe='_')}"

        if not wiki_info['description'] or not wiki_info['image']:
            page_url = wiki_info['url'] or f"https://en.wikipedia.org/wiki/{formatted_name}"
            html_fallback = parse_wikipedia_html(page_url)
            if html_fallback.get('description'):
                wiki_info['description'] = html_fallback['description']
            if html_fallback.get('image'):
                wiki_info['image'] = html_fallback['image']
            if html_fallback.get('url'):
                wiki_info['url'] = html_fallback['url']

    except Exception as e:
        print(f"Wiki fetch error for {site_name}: {e}")

    if not wiki_info['url']:
        wiki_info['url'] = f"https://en.wikipedia.org/wiki/{formatted_name}"

    WIKI_CACHE[cache_key] = wiki_info.copy()
    return wiki_info


def enrich_site_with_wiki(site_data):
    """Ensure site has wiki description, image, and URL."""
    if not isinstance(site_data, dict):
        return site_data

    wiki = get_wiki_data(site_data.get('name') or site_data.get('ar_name') or '')
    if wiki.get('description'):
        site_data['description'] = wiki['description']
    if wiki.get('image'):
        site_data['image'] = wiki['image']
    if wiki.get('url'):
        site_data['url'] = wiki['url']

    if not site_data.get('description'):
        site_data['description'] = f"A beautiful {site_data.get('type', 'site')} located in {site_data.get('wilaya', 'Algeria')}, Algeria."
    if not site_data.get('image'):
        site_data['image'] = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300' viewBox='0 0 400 300'%3E%3Crect width='400' height='300' fill='%23e5e7eb'/%3E%3Ctext x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='16' fill='%236b7280'%3ENo Image%3C/text%3E%3C/svg%3E"
    if not site_data.get('url'):
        formatted_name = quote(str(site_data.get('name', '')).replace(' ', '_'), safe='_')
        site_data['url'] = f"https://en.wikipedia.org/wiki/{formatted_name}"

    return site_data


def build_site_preview(entry):
    """Build a fast site response for browse/filter without forcing Wikipedia fetches."""
    site_data = entry.copy()
    cache_key = str(site_data.get('name', '')).strip().lower()

    # Only reuse Wikipedia data if already cached; do not fetch during browse/filter.
    if cache_key in WIKI_CACHE:
        wiki = WIKI_CACHE[cache_key]
        if wiki.get('description'):
            site_data['description'] = wiki['description']
        if wiki.get('image'):
            site_data['image'] = wiki['image']
        if wiki.get('url'):
            site_data['url'] = wiki['url']

    if not site_data.get('description'):
        site_data['description'] = f"A beautiful {site_data.get('type', 'site')} located in {site_data.get('wilaya', 'Algeria')}, Algeria."
    if not site_data.get('image'):
        site_data['image'] = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300' viewBox='0 0 400 300'%3E%3Crect width='400' height='300' fill='%23e5e7eb'/%3E%3Ctext x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='16' fill='%236b7280'%3ENo Image%3C/text%3E%3C/svg%3E"
    if not site_data.get('url'):
        formatted_name = quote(str(site_data.get('name', '')).replace(' ', '_'), safe='_')
        site_data['url'] = f"https://en.wikipedia.org/wiki/{formatted_name}"

    return site_data

# ── KNOWLEDGE BASE LOADING ───────────────────────────────────────
def clean_coord(val):
    if pd.isna(val): return 0.0
    if isinstance(val, str):
        val = val.replace('°', '').strip()
    try:
        return float(val)
    except:
        return 0.0


def normalize_text(val):
    if pd.isna(val):
        return ''
    if isinstance(val, str):
        return val.strip()
    return str(val).strip()


def normalize_name(text):
    if pd.isna(text) or text is None:
        return ''
    if not isinstance(text, str):
        text = str(text)

    # Arabic normalization
    text = re.sub(r'[\u0610-\u061A\u064B-\u065F\u0670]', '', text)
    text = re.sub(r'[أإآ]', 'ا', text)
    text = text.replace('ة', 'ه').replace('ى', 'ي').replace('ؤ', 'و').replace('ئ', 'ي')

    # Latin accent stripping
    text = unicodedata.normalize('NFD', text)
    text = ''.join(c for c in text if unicodedata.category(c) != 'Mn')
    text = unicodedata.normalize('NFC', text)

    text = text.lower()
    text = re.sub(r'^(el |al |le |la |les |ال)', '', text)
    text = re.sub(r'\b(el |al )', ' ', text)
    text = re.sub(r"[\'\-\.,;:!?()\"/\\]", ' ', text)
    text = re.sub(r'\s+', ' ', text).strip()
    return text


def load_unified_kb():
    kb = {}
    # Get the base path relative to this app.py file
    base_path = os.path.dirname(os.path.abspath(__file__))
    kb_path = os.path.join(base_path, '..', 'KB')
    
    files = [
        (os.path.join(kb_path, "Algeria.csv"), "Tourism Site", "wilaya"),
        (os.path.join(kb_path, "communes.csv"), "Commune", "wilaya"),
        (os.path.join(kb_path, "wilayas.csv"), "Wilaya", "name")
    ]

    for path, default_type, wilaya_col in files:
        try:
            df = pd.read_csv(path)
            df.columns = df.columns.str.strip()

            for _, row in df.iterrows():
                name = row.get('name')
                if not name or pd.isna(name):
                    continue

                type_value = normalize_text(row.get('type')) or default_type
                epoque_value = normalize_text(row.get('epoque')) or None
                wilaya_value = normalize_text(row.get(wilaya_col)) or 'Algeria'

                normalized_name = normalize_name(name)
                normalized_ar_name = normalize_name(row.get('ar_name'))
                normalized_wilaya = normalize_name(wilaya_value)
                normalized_type = normalize_name(type_value)
                normalized_epoque = normalize_name(epoque_value) if epoque_value else None

                entry = {
                    "name":     name,
                    "ar_name":  normalize_text(row.get('ar_name')),
                    "normalized_ar_name": normalized_ar_name,
                    "lat":      clean_coord(row.get('lat')),
                    "lng":      clean_coord(row.get('lon')),   # ✅ Renamed to lng for frontend compatibility
                    "type":     type_value,
                    "normalized_type": normalized_type,
                    "wilaya":   wilaya_value,
                    "normalized_wilaya": normalized_wilaya,
                    "normalized_name": normalized_name,
                    "epoque":   epoque_value,
                    "normalized_epoque": normalized_epoque,
                    "source":   default_type,   # lets you know which CSV this came from later
                    "description": row.get('description') if pd.notna(row.get('description')) else None,
                    "image":    row.get('image') if pd.notna(row.get('image')) else None,
                    "url":      row.get('url') if pd.notna(row.get('url')) else None,
                }

                kb[str(name).lower().strip()] = entry

                ar = row.get('ar_name')
                if ar and pd.notna(ar):
                    kb[str(ar).strip()] = entry

                # Algeria.csv also has en_name and also_called — index those too
                en = row.get('en_name')
                if en and pd.notna(en):
                    kb[str(en).lower().strip()] = entry

                also = row.get('also_called')
                if also and pd.notna(also):
                    for alias in str(also).split(','):
                        alias = alias.strip().lower()
                        if alias:
                            kb[alias] = entry

        except Exception as e:
            print(f"Error loading {path}: {e}")

    return kb

KNOWLEDGE_BASE = load_unified_kb()
# Build a unique list of entries so browse/search loops do not reprocess alias duplicates.
UNIQUE_KB_ENTRIES = []
_seen_names = set()
for entry in KNOWLEDGE_BASE.values():
    if entry['name'] not in _seen_names:
        UNIQUE_KB_ENTRIES.append(entry)
        _seen_names.add(entry['name'])

# Remove temporary helper set
del _seen_names

# Normalize map for fast lookup by normalized names
NORMALIZED_KB = {}
for key, entry in KNOWLEDGE_BASE.items():
    norm_key = normalize_name(key)
    if norm_key:
        NORMALIZED_KB[norm_key] = entry
    if entry.get('normalized_name'):
        NORMALIZED_KB[entry['normalized_name']] = entry
    if entry.get('normalized_ar_name'):
        NORMALIZED_KB[entry['normalized_ar_name']] = entry


def find_location(name):
    if not name:
        return None
    key = str(name).lower().strip()
    if key in KNOWLEDGE_BASE:
        return KNOWLEDGE_BASE[key]

    norm = normalize_name(name)
    if not norm:
        return None

    if norm in NORMALIZED_KB:
        return NORMALIZED_KB[norm]

    for entry in UNIQUE_KB_ENTRIES:
        if entry.get('normalized_name') == norm or entry.get('normalized_ar_name') == norm:
            return entry

    for entry in UNIQUE_KB_ENTRIES:
        if entry.get('normalized_name') and (norm in entry['normalized_name'] or entry['normalized_name'] in norm):
            return entry
        if entry.get('normalized_ar_name') and (norm in entry['normalized_ar_name'] or entry['normalized_ar_name'] in norm):
            return entry

    return None


def find_locations_in_text(text, max_results=8):
    """Fallback: scan text for known KB place names if NER misses or mislabels locations."""
    if not text or not isinstance(text, str):
        return []

    normalized_text = normalize_name(text)
    found = []
    seen = set()

    for entry in UNIQUE_KB_ENTRIES:
        if entry['name'] in seen:
            continue
        norm_name = entry.get('normalized_name', '')
        norm_ar_name = entry.get('normalized_ar_name', '')

        if norm_name and norm_name in normalized_text:
            found.append(entry)
            seen.add(entry['name'])
            continue
        if norm_ar_name and norm_ar_name in normalized_text:
            found.append(entry)
            seen.add(entry['name'])

    return found[:max_results]


def parse_query(user_query):
    if not user_query or not isinstance(user_query, str):
        return parse_with_rules('')

    if GROQ_CLIENT is None:
        return parse_with_rules(user_query)

    try:
        prompt = f"""You are a tourism assistant for Algeria.
Extract search filters from the user query and return ONLY a JSON object.

Fields to extract:
- epoque: one of (antique/colonial/contemporain/geologique/miocene/médiéval/numide/néolithique/ottoman/pliocene/prehistoric/prehistorique/précambrien/préhistorique/punique/romain) or null
- type: one of (centre commercial/espace culturel/fort/infrastructure/jardin/ksar/monument historique/monument religieux/musée/médina/palais/parc aquatique/parc d'attractions/parc national/parc zoologique/piscine/plage/site archéologique/site historique/site naturel/site peri-urbain/site urbain/universite/village traditionnel) or null
- wilaya: Algerian wilaya name in French or null
- commune: Algerian commune name in French or null
- place: specific place or landmark (e.g. "palais du Bey", "Tiddis") or null
- radius_km: integer (use 100 if "near/près/قرب/proche/قريب/قدام/a cote" mentioned, null otherwise)
- sort_by: "distance" if user asks for nearest/closest, null otherwise
- count_only: true if user asks "how many/combien/كم/nombre/number/شحال/قداه/قداش", false otherwise
- intent: one of (filter/count/trip_plan/nearest)

Examples:
"Roman sites near Constantine"
→ {"epoque":"romain","wilaya":"Constantine","radius_km":100,"intent":"filter"}

"how many museums in Algeria"
→ {"type":"musée","count_only":true,"intent":"count"}

"what to visit in Ghardaïa"
→ {"wilaya":"Ghardaïa","intent":"trip_plan"}

"nearest beach to Oran"
→ {"type":"plage","wilaya":"Oran","radius_km":300,"sort_by":"distance","intent":"nearest"}

"المواقع الرومانية قرب قسنطينة"
→ {"epoque":"romain","wilaya":"Constantine","radius_km":100,"intent":"filter"}

"mosquées ottomanes à Tlemcen"
→ {"type":"monument religieux","epoque":"ottoman","wilaya":"Tlemcen","intent":"filter"}

"I'm planning to visit Constantine"
→ {"wilaya":"Constantine","intent":"trip_plan"}

"je visite Ghardaïa demain"
→ {"wilaya":"Ghardaïa","intent":"trip_plan"}

"سأزور باتنة الأسبوع القادم"
→ {"wilaya":"Batna","intent":"trip_plan"}

"things to do in Tlemcen"
→ {"wilaya":"Tlemcen","intent":"trip_plan"}

"حنزور قسنطينة اقترحلي وين نروح"
→ {"wilaya":"Constantine","intent":"trip_plan"}

Query: \"{user_query}\"

Return JSON only. No explanation. No markdown."""
        response = GROQ_CLIENT.chat.completions.create(
            model='llama-3.3-70b-versatile',
            messages=[{
                'role': 'user',
                'content': prompt
            }],
            max_tokens=250,
            temperature=0
        )
        text = response.choices[0].message.content.strip()
        text = text.replace('```json', '').replace('```', '').strip()
        return json.loads(text)
    except Exception:
        return parse_with_rules(user_query)


def parse_with_rules(user_query):
    query = str(user_query or '').lower().strip()
    original = str(user_query or '').strip()

    result = {
        'epoque': None,
        'type': None,
        'wilaya': None,
        'commune': None,
        'place': None,
        'radius_km': None,
        'sort_by': None,
        'count_only': False,
        'intent': 'filter'
    }

    # Wilaya detection
    for entry in UNIQUE_KB_ENTRIES:
        if entry.get('source', '').lower() == 'wilaya':
            if entry.get('normalized_name') and entry['normalized_name'] in query:
                result['wilaya'] = entry['name']
                break
            if entry.get('normalized_ar_name') and entry['normalized_ar_name'] in normalize_name(original):
                result['wilaya'] = entry['name']
                break

    # Commune detection
    if any(kw in query for kw in ['near', 'près', 'proche', 'قرب', 'بالقرب', 'حول', 'nearby', 'next to', 'près de']):
        for entry in UNIQUE_KB_ENTRIES:
            if entry.get('source', '').lower() == 'commune':
                name_norm = entry.get('normalized_name')
                ar_norm = entry.get('normalized_ar_name')
                if name_norm and name_norm in query:
                    result['commune'] = entry['name']
                    result['radius_km'] = 50
                    break
                if ar_norm and ar_norm in normalize_name(original):
                    result['commune'] = entry['name']
                    result['radius_km'] = 50
                    break

    # Near reference by wilaya if no commune
    if not result['commune'] and result['wilaya'] and any(kw in query for kw in ['near', 'près', 'proche', 'قرب', 'بالقرب', 'حول', 'nearby', 'next to']):
        result['radius_km'] = 100

    # Explicit radius
    radius_match = re.search(r'(\d+)\s*km', query)
    if radius_match:
        result['radius_km'] = int(radius_match.group(1))

    # Epoque keywords
    EPOQUE_KEYWORDS = {
        'romain': ['roman', 'romain', 'romaine', 'rome', 'روماني', 'الروماني', 'رومانية'],
        'ottoman': ['ottoman', 'ottomane', 'turc', 'turque', 'عثماني', 'العثماني', 'عثمانية'],
        'colonial': ['colonial', 'coloniale', 'français', 'france', 'استعماري', 'الاستعماري'],
        'médiéval': ['medieval', 'médiéval', 'médiévale', 'moyen âge', 'moyen age', 'وسيط', 'القرون الوسطى'],
        'préhistorique': ['prehistor', 'préhistor', 'prehistoric', 'rupestre', 'ما قبل التاريخ', 'قبل التاريخ', 'صخري']
    }
    for epoque, keywords in EPOQUE_KEYWORDS.items():
        if any(normalize_name(kw) in normalize_name(query) or normalize_name(kw) in normalize_name(original) for kw in keywords):
            result['epoque'] = epoque
            break

    # Type keywords
    TYPE_KEYWORDS = {
        'site archéologique': ['archéolog', 'archéologique', 'ruine', 'ruins', 'أثري', 'آثار', 'موقع أثري'],
        'site historique': ['historique', 'مؤرخ', 'تاريخي', 'موقع تاريخي'],
        'monument religieux': ['mosquée', 'mosque', 'église', 'church', 'religieux', 'مسجد', 'كنيسة', 'ديني'],
        'musée': ['musée', 'museum', 'متحف'],
        'parc national': ['parc national', 'national park', 'محمية وطنية', 'حديقة وطنية'],
        'plage': ['plage', 'beach', 'شاطئ', 'بحر']
    }
    for site_type, keywords in TYPE_KEYWORDS.items():
        if any(normalize_name(kw) in normalize_name(query) or normalize_name(kw) in normalize_name(original) for kw in keywords):
            result['type'] = site_type
            break

    # Detect place terms for radius search
    if any(kw in query for kw in ['near', 'près', 'proche', 'قرب', 'بالقرب', 'حول', 'nearby', 'next to']):
        for entry in UNIQUE_KB_ENTRIES:
            if entry.get('source', '').lower() == 'tourism site' and entry.get('normalized_name') and entry['normalized_name'] in query:
                result['place'] = entry['name']
                break
    if not result['place'] and 'near' in query:
        # fallback use wilaya name as place if no explicit site found
        result['place'] = result['wilaya']

    # Intent heuristics
    if any(kw in query or kw in original for kw in ['how many', 'combien', 'كم', 'عدد', 'nombre']):
        result['count_only'] = True
        result['intent'] = 'count'
    elif any(kw in query or kw in original for kw in ['nearest', 'closest', 'plus proche', 'أقرب', 'القريب']):
        result['sort_by'] = 'distance'
        result['intent'] = 'nearest'
        if result['wilaya'] and not result['radius_km']:
            result['radius_km'] = 200
    elif any(kw in query or kw in original for kw in ['visit', 'visiter', 'planning', 'visite', 'trip', 'what to do', 'que voir', 'que visiter', 'أزور', 'سأزور', 'زيارة', 'ماذا أزور']):
        result['intent'] = 'trip_plan'

    return result


def fuzzy_score(s1, s2):
    if not s1 or not s2:
        return 0.0
    if s1 == s2:
        return 1.0
    if abs(len(s1) - len(s2)) > max(len(s1), len(s2)) * 0.5:
        return 0.0
    longer = s1 if len(s1) >= len(s2) else s2
    shorter = s1 if len(s1) < len(s2) else s2
    matches = 0
    idx = 0
    for char in shorter:
        pos = longer.find(char, idx)
        if pos != -1:
            matches += 1
            idx = pos + 1
    return (2.0 * matches) / (len(s1) + len(s2))


def haversine(lat1, lon1, lat2, lon2):
    """Calculate great-circle distance between two points in kilometers."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)

    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return 6371.0 * c


def run_query(user_query, use_groq=True):
    filters = parse_query(user_query) if use_groq else parse_with_rules(user_query)
    filters['wilaya'] = normalize_name(filters.get('wilaya'))
    filters['epoque'] = normalize_name(filters.get('epoque'))
    filters['type'] = normalize_name(filters.get('type'))
    filters['commune'] = normalize_name(filters.get('commune'))
    filters['place'] = normalize_name(filters.get('place'))

    ref_location = None
    if filters.get('radius_km') and filters.get('place'):
        ref_location = find_location(filters['place'])
    if not ref_location and filters.get('commune'):
        ref_location = find_location(filters['commune'])
    if not ref_location and filters.get('wilaya'):
        ref_location = find_location(filters['wilaya'])

    results = []
    seen = set()
    for entry in UNIQUE_KB_ENTRIES:
        if not entry.get('lat') or not entry.get('lng'):
            continue
        if entry.get('source', '').lower() in ['wilaya', 'commune']:
            continue
        if entry['name'] in seen:
            continue

        site_epoque = normalize_name(entry.get('epoque'))
        site_type = normalize_name(entry.get('type'))
        site_wilaya = normalize_name(entry.get('wilaya'))

        match_epoque = True
        match_type = True
        match_wilaya = True
        match_radius = True

        if filters.get('epoque'):
            match_epoque = filters['epoque'] == site_epoque
        if filters.get('type'):
            match_type = filters['type'] == site_type
        if filters.get('wilaya') and not filters.get('radius_km'):
            match_wilaya = filters['wilaya'] == site_wilaya
        if ref_location and filters.get('radius_km'):
            dist = haversine(ref_location['lat'], ref_location['lng'], entry['lat'], entry['lng'])
            match_radius = dist <= filters['radius_km']
            entry = dict(entry)
            entry['distance_km'] = round(dist, 1)

        if match_epoque and match_type and match_wilaya and match_radius:
            results.append(entry)
            seen.add(entry['name'])

    if filters.get('sort_by') == 'distance':
        results.sort(key=lambda x: x.get('distance_km', 9999))
    else:
        results.sort(key=lambda x: x.get('name', ''))

    if filters.get('intent') == 'nearest':
        results = results[:1]

    return {
        'query': user_query,
        'filters': filters,
        'intent': filters.get('intent', 'filter'),
        'sites': results,
        'count': len(results),
        'message': f"Found {len(results)} sites"
    }


# ── SENTENCE TOKENIZATION ──────────────────────────────────────
def split_into_sentences(text):
    """Split text into sentences, handling both Latin and Arabic punctuation."""
    # Arabic sentence-ending chars: ؟ (Arabic ?) and ۔ (Arabic full stop) plus standard . ! ?
    parts = re.split(r'(?<=[.!?؟۔])\s+', text)
    return [s.strip() for s in parts if s.strip() and len(s.strip()) >= 3]


def expand_to_word_boundaries(text, start, end):
    """
    Adjusts offsets to encompass the full word if a fragment is detected.
    Ensures that prefixes like 'لـ' or partial words are snapped to full 
    space-separated boundaries.
    """
    # Expand start index to the left until a space or start of string
    while start > 0 and not re.match(r'\s', text[start - 1]):
        start -= 1
        
    # Expand end index to the right until a space or end of string
    while end < len(text) and not re.match(r'\s', text[end]):
        end += 1
        
    return start, end

# ── LOAD MODELS ──────────────────────────────────────────────────
device = 0 if torch.cuda.is_available() else -1
try:
    ner_pipe = pipeline("ner", model=MODEL_PATH, tokenizer=MODEL_PATH, aggregation_strategy="simple", device=device)
except Exception as e:
    raise RuntimeError(f"Failed to load NER model from {MODEL_PATH}: {e}")

try:
    sent_pipe = pipeline("text-classification", model=SENTIMENT_MODEL, device=device)
except Exception as e:
    raise RuntimeError(f"Failed to load sentiment model '{SENTIMENT_MODEL}': {e}")

# ── API ENDPOINTS ────────────────────────────────────────────────
@app.route('/')
def serve_index():
    """Serve index.html at root"""
    return send_from_directory('..', 'index.html')

@app.route('/<path:path>')
def serve_static(path):
    """Serve static files (CSS, JS, HTML, etc.)"""
    if os.path.isfile(os.path.join('..', path)):
        return send_from_directory('..', path)
    return send_from_directory('..', 'index.html')

@app.route('/api/search', methods=['POST'])
def search():
    try:
        data = request.get_json()
        text = data.get('text', '')
        
        # ── SPLIT TEXT INTO SENTENCES ──
        sentences = split_into_sentences(text)
        if not sentences:
            return jsonify({"success": False, "error": "No valid sentences found"}), 400
        
        # ── PROCESS EACH SENTENCE ──
        sentence_results = []
        all_sites = {}
        all_sentiments = []
        
        for sentence in sentences:
            if len(sentence.strip()) < 3:  # Skip very short sentences
                continue
            
            # Run NER on this sentence
            entities = ner_pipe(sentence)
            
            # ── SNAP DETECTED OFFSETS TO WORD BOUNDARIES ──
            # We modify the entities list in-place so all downstream logic
            # (KB lookup, sentiments, and frontend highlights) is consistent.
            for ent in entities:
                s, e = expand_to_word_boundaries(sentence, int(ent['start']), int(ent['end']))
                ent['start'] = s
                ent['end'] = e
                ent['word'] = sentence[s:e].strip()
            
            sentence_sites = []
            seen_in_sentence = set()
            
            # Extract locations and find sites
            for ent in entities:
                if ent['entity_group'] == 'LOC':
                    match = find_location(ent['word'])
                    if match and match['name'] not in seen_in_sentence:
                        site_data = enrich_site_with_wiki(match.copy())

                        sentence_sites.append(site_data)
                        seen_in_sentence.add(match['name'])
                        all_sites[match['name']] = site_data

            if not sentence_sites:
                for match in find_locations_in_text(sentence):
                    if match['name'] not in seen_in_sentence:
                        site_data = enrich_site_with_wiki(match.copy())
                        sentence_sites.append(site_data)
                        seen_in_sentence.add(match['name'])
                        all_sites[match['name']] = site_data

            # Prepare sentiment analysis for this sentence
            sent_res = []
            for ent in entities:
                if ent['entity_group'] == 'SENTIMENT':
                    res = sent_pipe(f"{ent['word']} - {sentence}"[:128])[0]
                    sentiment_obj = {
                        "word": ent['word'], 
                        "label": res['label'], 
                        "score": float(res['score'])
                    }
                    sent_res.append(sentiment_obj)
                    all_sentiments.append(sentiment_obj)
            
            # Make entities JSON serializable
            serializable_entities = []
            for ent in entities:
                se = ent.copy()
                se['score'] = float(ent['score'])
                serializable_entities.append(se)
            
            # Store result for this sentence
            sentence_results.append({
                "sentence": sentence,
                "entities": serializable_entities,
                "sites": sentence_sites,
                "sentiments": sent_res
            })
        
        return jsonify({
            "success": True,
            "sentence_results": sentence_results,
            "sites": list(all_sites.values()),
            "sentiments": all_sentiments,
            "total_sentences": len(sentence_results)
        })

    except Exception as e:
        traceback.print_exc()
        return jsonify({"success": False, "error": str(e)}), 500

# ── NEW: GET FILTER OPTIONS ──────────────────────────────────────
@app.route('/api/filters', methods=['GET'])
def get_filters():
    """Return unique types and epoques for filter UI"""
    types = set()
    epoques = set()
    
    for entry in KNOWLEDGE_BASE.values():
        type_val = normalize_text(entry.get('type'))
        epoque_val = normalize_text(entry.get('epoque'))
        
        if type_val:
            types.add(type_val)
        # Only add epoques that are not None and have content
        if epoque_val and epoque_val.lower() != 'none':
            epoques.add(epoque_val)
    
    return jsonify({
        "types": sorted(list(types)),
        "epoques": sorted(list(epoques))
    })

# ── NEW: BROWSE SITES WITH FILTERS ───────────────────────────────
@app.route('/api/browse', methods=['POST'])
def browse_sites():
    """Browse and filter sites by type, epoque, and search query"""
    try:
        data = request.get_json()
        search_query = data.get('search', '').lower().strip()
        selected_types = data.get('types', [])
        selected_epoques = data.get('epoques', [])
        selected_types_norm = [normalize_text(t).lower() for t in selected_types if normalize_text(t)]
        selected_epoques_norm = [normalize_text(e).lower() for e in selected_epoques if normalize_text(e)]
        
        found_sites = []
        seen = set()
        
        for entry in UNIQUE_KB_ENTRIES:
            # Skip if already added
            if entry['name'] in seen:
                continue
            
            # Apply filters
            type_match = not selected_types_norm or entry.get('normalized_type') in selected_types_norm
            # For epoque: match if no epoques selected, OR if epoque exists AND is in selected list
            epoque_match = not selected_epoques_norm or (entry.get('normalized_epoque') and entry.get('normalized_epoque') in selected_epoques_norm)
            search_match = not search_query or search_query in entry.get('normalized_name', '') or search_query in entry.get('normalized_wilaya', '') or search_query in entry.get('normalized_ar_name', '')
            
            if type_match and epoque_match and search_match:
                site_data = build_site_preview(entry)
                found_sites.append(site_data)
                seen.add(entry['name'])
        
        return jsonify({
            "success": True,
            "sites": found_sites,
            "count": len(found_sites)
        })
    
    except Exception as e:
        traceback.print_exc()
        return jsonify({"success": False, "error": str(e)}), 500


@app.route('/api/llm-query', methods=['POST'])
def llm_query():
    try:
        data = request.get_json() or {}
        query = data.get('query', '').strip()
        use_groq = True if data.get('use_groq', None) is None else bool(data.get('use_groq', False))

        if not query:
            return jsonify({"success": False, "error": "No query provided"}), 400

        result = run_query(query, use_groq=use_groq)
        sites = [build_site_preview(entry.copy()) for entry in result['sites']]

        return jsonify({
            "success": True,
            "query": query,
            "filters": result['filters'],
            "intent": result['intent'],
            "sites": sites,
            "count": len(sites),
            "message": result['message']
        })

    except Exception as e:
        traceback.print_exc()
        return jsonify({"success": False, "error": str(e)}), 500



# ── DISABLED: URL FETCH ENDPOINT (performance issue) ──
# @app.route('/api/fetch-url', methods=['POST'])
# def fetch_url():
#     """Fetch content from a URL and extract text"""
#     try:
#         data = request.get_json()
#         url = data.get('url', '').strip()
#         
#         if not url:
#             return jsonify({"success": False, "error": "No URL provided"}), 400
#         
#         if not url.startswith(('http://', 'https://')):
#             return jsonify({"success": False, "error": "URL must start with http:// or https://"}), 400
#         
#         # ── FETCH URL CONTENT (limit to 500KB, 5 second timeout) ──
#         headers = {
#             'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
#         }
#         response = requests.get(url, headers=headers, timeout=5, stream=True)
#         response.raise_for_status()
#         
#         # Limit response size
#         content_length = response.headers.get('content-length')
#         if content_length and int(content_length) > 524288:  # 512 KB
#             return jsonify({"success": False, "error": "Page too large (>512KB). Please use a smaller article."}), 400
#         
#         # Read with size limit
#         html_content = b''
#         for chunk in response.iter_content(chunk_size=8192):
#             html_content += chunk
#             if len(html_content) > 524288:
#                 return jsonify({"success": False, "error": "Page too large. Please use a smaller article."}), 400
#         
#         # ── PARSE HTML (fast mode) ──
#         soup = BeautifulSoup(html_content, 'html.parser')
#         
#         # Extract title
#         title = None
#         if soup.title and soup.title.string:
#             title = soup.title.string.strip()
#
#         # Remove noisy elements quickly
#         for tag in soup(['script', 'style', 'nav', 'footer', 'header', 'aside', 'noscript', 'iframe']):
#             tag.decompose()
#
#         # Try to find main content area (fast path)
#         content = ''
#         main_elem = soup.find('main') or soup.find('article')
#         
#         if main_elem:
#             # Found main content area - use it directly
#             content = main_elem.get_text(separator='\n', strip=True)
#         else:
#             # Fallback: look for largest text block (limited search)
#             max_text = ''
#             max_len = 0
#             
#             for elem in soup.find_all(['section', 'div'], limit=100):  # Limit to first 100
#                 text = elem.get_text(separator=' ', strip=True)
#                 if len(text) > max_len and len(text.split()) >= 50:  # At least 50 words
#                     max_text = text
#                     max_len = len(text)
#             
#             content = max_text if max_text else soup.get_text(separator='\n', strip=True)
#
#         # Clean up extracted text
#         lines = [line.strip() for line in content.splitlines() if line.strip() and len(line.strip()) > 2]
#         content = '\n'.join(lines[:500])  # Limit to first 500 lines
#         
#         content = unicodedata.normalize('NFC', content)
#         if not content or len(content.strip()) < 10:
#             return jsonify({"success": False, "error": "No readable text found on the page"}), 400
#         
#         # ── CALCULATE STATS ──
#         words = content.split()
#         stats = {
#             "word_count": len(words),
#             "original_length": len(content),
#             "cleaned_length": len(content.strip()),
#             "line_count": len(content.splitlines())
#         }
#         
#         return jsonify({
#             "success": True,
#             "content": content,
#             "title": title,
#             "stats": stats,
#             "url": url
#         })
#     
#     except requests.exceptions.Timeout:
#         return jsonify({"success": False, "error": "Request timed out. Page took too long to load."}), 400
#     except requests.exceptions.ConnectionError:
#         return jsonify({"success": False, "error": "Connection failed. Check the URL and internet connection."}), 400
#     except requests.exceptions.HTTPError as e:
#         return jsonify({"success": False, "error": f"HTTP Error: {e.response.status_code}"}), 400
#     except Exception as e:
#         traceback.print_exc()
#         return jsonify({"success": False, "error": f"Failed to fetch URL: {str(e)}"}), 500


@app.route('/api/upload-file', methods=['POST'])
def upload_file():
    try:
        if 'file' not in request.files:
            return jsonify({"success": False, "error": "No file part"}), 400
        
        file = request.files['file']
        if file.filename == '':
            return jsonify({"success": False, "error": "No selected file"}), 400

        filename = file.filename
        content = ""
        
        # ── TEXT EXTRACTION ──
        if filename.endswith('.txt'):
            content = file.read().decode('utf-8')
        elif filename.endswith('.pdf'):
            try:
                pdf_bytes = file.read()
                doc = fitz.open(stream=pdf_bytes, filetype='pdf')
                page_texts = []
                for page in doc:
                    # flags=0 preserves natural reading order including RTL Arabic
                    blocks = page.get_text("blocks", flags=fitz.TEXT_PRESERVE_LIGATURES | fitz.TEXT_PRESERVE_WHITESPACE)
                    # Sort blocks top-to-bottom, left-to-right
                    blocks.sort(key=lambda b: (round(b[1] / 20), b[0]))
                    page_text = "\n".join(b[4].strip() for b in blocks if b[4].strip())
                    if page_text:
                        page_texts.append(page_text)
                doc.close()
                content = "\n\n".join(page_texts)
                # Normalise Unicode (important for Arabic ligatures)
                content = unicodedata.normalize('NFC', content)
            except Exception as e:
                return jsonify({"success": False, "error": f"PDF extraction failed: {str(e)}"}), 400
        elif filename.endswith('.docx'):
            try:
                docx_bytes = file.read()
                doc = Document(io.BytesIO(docx_bytes))
                for para in doc.paragraphs:
                    if para.text.strip():
                        content += para.text + "\n"
                # Also extract text from tables if present
                for table in doc.tables:
                    for row in table.rows:
                        for cell in row.cells:
                            if cell.text.strip():
                                content += cell.text + " "
                    content += "\n"
            except Exception as e:
                return jsonify({"success": False, "error": f"DOCX extraction failed: {str(e)}"}), 400
        else:
            return jsonify({"success": False, "error": "Unsupported file type. Please use .txt, .pdf, or .docx"}), 400

        # ── VALIDATE EXTRACTED CONTENT ──
        if not content or len(content.strip()) < 10:
            return jsonify({"success": False, "error": "File contains no readable text. Please check the file and try again."}), 400

        # ── CALCULATE STATS FOR FRONTEND ──
        words = content.split()
        stats = {
            "word_count": len(words),
            "original_length": len(content),
            "cleaned_length": len(content.strip()),
            "line_count": len(content.splitlines())
        }

        # ── RUN NER MODEL ON EXTRACTED TEXT ──
        try:
            # Split into sentences for processing
            sentences = split_into_sentences(content)
            if not sentences:
                return jsonify({
                    "success": True,
                    "content": content,
                    "filename": filename,
                    "stats": stats,
                    "sentence_results": [],
                    "sites": [],
                    "sentiments": [],
                    "entities": []
                })
            
            sentence_results = []
            all_sites = {}
            all_sentiments = []
            
            for sentence in sentences:
                if len(sentence.strip()) < 3:
                    continue
                
                entities = ner_pipe(sentence)
                
                sentence_sites = []
                seen_in_sentence = set()
                
                for ent in entities:
                    if ent['entity_group'] == 'LOC':
                        match = find_location(ent['word'])
                        if match and match['name'] not in seen_in_sentence:
                            site_data = match.copy()
                            site_data = enrich_site_with_wiki(site_data)

                            sentence_sites.append(site_data)
                            seen_in_sentence.add(match['name'])
                            all_sites[match['name']] = site_data

                if not sentence_sites:
                    for match in find_locations_in_text(sentence):
                        if match['name'] not in seen_in_sentence:
                            site_data = match.copy()
                            site_data = enrich_site_with_wiki(site_data)
                            sentence_sites.append(site_data)
                            seen_in_sentence.add(match['name'])
                            all_sites[match['name']] = site_data

                sent_res = []
                for ent in entities:
                    if ent['entity_group'] == 'SENTIMENT':
                        res = sent_pipe(f"{ent['word']} - {sentence}"[:128])[0]
                        sentiment_obj = {
                            "word": ent['word'], 
                            "label": res['label'], 
                            "score": float(res['score'])
                        }
                        sent_res.append(sentiment_obj)
                        all_sentiments.append(sentiment_obj)
                
                serializable_entities = []
                for ent in entities:
                    se = ent.copy()
                    se['score'] = float(ent['score'])
                    serializable_entities.append(se)
                
                sentence_results.append({
                    "sentence": sentence,
                    "entities": serializable_entities,
                    "sites": sentence_sites,
                    "sentiments": sent_res
                })

            return jsonify({
                "success": True,
                "content": content,
                "filename": filename,
                "stats": stats,
                "sentence_results": sentence_results,
                "sites": list(all_sites.values()),
                "sentiments": all_sentiments,
                "entities": [e for result in sentence_results for e in result['entities']]
            })

        except Exception as e:
            traceback.print_exc()
            return jsonify({
                "success": True,
                "content": content,
                "filename": filename,
                "stats": stats,
                "sentence_results": [],
                "sites": [],
                "sentiments": [],
                "entities": [],
                "warning": f"Text extracted but model processing failed: {str(e)}"
            })

    except Exception as e:
        traceback.print_exc()
        return jsonify({"success": False, "error": str(e)}), 500


def process_sentence(sentence):
    """Run NER on one sentence, return (entities, sites, sentiments)."""
    raw = ner_pipe(sentence)
    entities = []
    for ent in raw:
        e = ent.copy()
        e['score'] = float(ent['score'])
        entities.append(e)

    sites = []
    seen = set()
    sentiments = []

    for ent in entities:
        if ent['entity_group'] == 'LOC':
            match = find_location(ent['word'])
            if match and match['name'] not in seen:
                site_data = match.copy()
                if not site_data['description'] or len(str(site_data['description'])) < 10:
                    wiki = get_wiki_data(site_data['name'])
                    site_data['description'] = wiki['description'] or f"A {site_data['type']} in {site_data['wilaya']}, Algeria."
                    if not site_data['image']: site_data['image'] = wiki['image']
                    if wiki['url']:            site_data['url']   = wiki['url']
                sites.append(site_data)
                seen.add(match['name'])

    for match in find_locations_in_text(sentence):
        if match['name'] not in seen:
            site_data = match.copy()
            if not site_data['description'] or len(str(site_data['description'])) < 10:
                wiki = get_wiki_data(site_data['name'])
                site_data['description'] = wiki['description'] or f"A {site_data['type']} in {site_data['wilaya']}, Algeria."
                if not site_data['image']: site_data['image'] = wiki['image']
                if wiki['url']:            site_data['url']   = wiki['url']
            sites.append(site_data)
            seen.add(match['name'])

    for ent in entities:
        if ent['entity_group'] == 'SENTIMENT':
            res = sent_pipe(f"{ent['word']} - {sentence}"[:128])[0]
            sentiments.append({"word": ent['word'], "label": res['label'], "score": float(res['score'])})

    return entities, sites, sentiments


# ── SSE: STREAM SENTENCE RESULTS ONE-BY-ONE ──────────────────────
from flask import Response, stream_with_context
import json as _json

@app.route('/api/search-stream', methods=['POST'])
def search_stream():
    """
    Stream NER results sentence-by-sentence using Server-Sent Events.
    Accepts: { text }
    """
    data = request.get_json()
    text      = data.get('text', '')

    sentences = split_into_sentences(text)
    if not sentences:
        sentences = [text]

    def generate():
        all_sites = {}
        for i, sentence in enumerate(sentences):
            if len(sentence.strip()) < 3:
                continue
            try:
                entities, sites, sentiments = process_sentence(sentence)
                for s in sites:
                    all_sites[s['name']] = s
                payload = {
                    "type": "sentence",
                    "index": i,
                    "total": len(sentences),
                    "sentence": sentence,
                    "entities": entities,
                    "sites": sites,
                    "sentiments": sentiments,
                }
                yield f"data: {_json.dumps(payload, ensure_ascii=False)}\n\n"
            except Exception as e:
                yield f"data: {_json.dumps({'type':'error','index':i,'error':str(e)})}\n\n"

        # Final summary event
        yield f"data: {_json.dumps({'type':'done','sites':list(all_sites.values())})}\n\n"

    return Response(
        stream_with_context(generate()),
        mimetype='text/event-stream',
        headers={
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        }
    )


@app.route('/api/geojson', methods=['GET'])
def serve_geojson():
    return send_from_directory(os.path.dirname(__file__), 'wilayatpbzef.geojson')

if __name__ == '__main__':
    app.run(debug=True, port=5000)