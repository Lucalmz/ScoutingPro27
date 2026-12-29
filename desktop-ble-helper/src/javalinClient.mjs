export async function fetchLocalEvents(baseUrl = 'http://127.0.0.1:8080') {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanBase}/api/system/ble-inbox/events`, {
    method: 'GET',
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch local events: HTTP ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data?.events) ? data.events : [];
}

export async function ingestBlePackage(baseUrl = 'http://127.0.0.1:8080', payload) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanBase}/api/system/ble-inbox/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload)
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Javalin ingest rejected (HTTP ${res.status}): ${text}`);
  }
  return JSON.parse(text);
}
