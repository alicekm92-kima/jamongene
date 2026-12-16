// Push to a phone through Home Assistant's mobile_app notify service (HA REST, no HA changes).
import { readFileSync } from 'node:fs';

export function createHaNotifier({ url, tokenFile, service, fetchImpl = fetch }) {
  if (!url || !tokenFile || !service) return null;
  if (!/^[a-z0-9_]+$/.test(service)) throw new Error('notify service 이름이 올바르지 않아요.');
  return {
    target: `notify.${service}`,
    async send({ title, message, link }) {
      // The token file holds the bare token (optionally KEY=token); never log it.
      const raw = readFileSync(tokenFile, 'utf8').trim();
      const token = raw.includes('=') ? raw.slice(raw.indexOf('=') + 1).trim() : raw;
      const res = await fetchImpl(`${url.replace(/\/$/, '')}/api/services/notify/${service}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, message, data: link ? { clickAction: link, url: link } : {} }),
      });
      if (!res.ok) throw new Error(`HA 알림 실패(${res.status})`);
    },
  };
}
