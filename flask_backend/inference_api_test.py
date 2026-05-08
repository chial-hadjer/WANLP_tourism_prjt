
import requests

API_URL = "https://api-inference.huggingface.co/models/Hadjer-chial/DZ-tourismBERT"

headers = {
    "Authorization": "Bearer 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"
}

print("URL:", API_URL)

response = requests.post(
    API_URL,
    headers=headers,
    json={"inputs": "hello"}
)

print("STATUS:", response.status_code)
print("TEXT:", response.text)