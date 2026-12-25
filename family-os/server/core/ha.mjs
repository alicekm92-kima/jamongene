// Home Assistant REST client (service calls, image proxy). No HA configuration is changed from here.
import { readFileSync } from 'node:fs';

export function readHaToken(tokenFile) {
  // The token file holds the bare token (optionally KEY=token); never log it.
  const raw = readFileSync(tokenFile, 'utf8').trim();
  return raw.includes('=') ? raw.slice(raw.indexOf('=') + 1).trim() : raw;
}

export function createHa({ url, tokenFile, fetchImpl = fetch }) {
  if (!url || !tokenFile) return null;
  const base = url.replace(/\/$/, '');
  const headers = () => ({ Authorization: `Bearer ${readHaToken(tokenFile)}`, 'Content-Type': 'application/json' });
  return {
    async callService(domain, service, data, { response = false } = {}) {
      const res = await fetchImpl(`${base}/api/services/${domain}/${service}${response ? '?return_response' : ''}`, {
        method: 'POST', headers: headers(), body: JSON.stringify(data), signal: AbortSignal.timeout(120_000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HA ${domain}.${service} 실패(${res.status}): ${text.slice(0, 200)}`);
      return text ? JSON.parse(text) : null;
    },
    async state(entityId) {
      const res = await fetchImpl(`${base}/api/states/${entityId}`, { headers: headers(), signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HA 상태 조회 실패(${res.status})`);
      return res.json();
    },
    async states() {
      const res = await fetchImpl(`${base}/api/states`, { headers: headers(), signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HA 상태 목록 조회 실패(${res.status})`);
      return res.json();
    },
    async image(entityId) {
      const res = await fetchImpl(`${base}/api/image_proxy/${entityId}`, { headers: headers() });
      if (!res.ok) throw new Error(`HA 이미지 조회 실패(${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}
