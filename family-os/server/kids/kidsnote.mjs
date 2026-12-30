// Read-only Kidsnote client. The login cookie lives outside the repo
// (~/.config/family-os/kidsnote.env, KIDSNOTE_SESSION_COOKIE) and is never logged.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { UserError } from '../core/errors.mjs';

const BASE = 'https://www.kidsnote.com';
export const DEFAULT_ENV_FILE = join(homedir(), '.config', 'family-os', 'kidsnote.env');

export function readCookie(file = process.env.KIDSNOTE_ENV_FILE || DEFAULT_ENV_FILE) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { throw new UserError(503, '키즈노트 로그인 정보가 없어요. 설정이 필요해요.'); }
  const value = text.match(/^KIDSNOTE_SESSION_COOKIE=(.*)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '');
  if (!value || !/^[A-Za-z0-9]+$/.test(value)) throw new UserError(503, '키즈노트 로그인 정보 형식이 맞지 않아요. 다시 넣어 주세요.');
  return value;
}

export function createKidsnote({ cookie = readCookie, fetchImpl = fetch } = {}) {
  const headers = () => ({
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    Accept: 'application/json, text/plain, */*', 'Accept-Language': 'ko', Referer: BASE,
    Cookie: `sessionid=${typeof cookie === 'function' ? cookie() : cookie}`,
  });

  async function getJson(path) {
    const res = await fetchImpl(BASE + path, { headers: headers(), redirect: 'manual' });
    if (res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) {
      throw new UserError(401, '키즈노트 로그인이 만료됐어요. 쿠키를 다시 넣어 주세요.');
    }
    if (!res.ok) throw new UserError(502, `키즈노트 응답 오류(${res.status})`);
    return res.json();
  }

  return {
    async children() {
      const page = await getJson('/api/v1/me/children/');
      return (page.results ?? []).map(c => ({
        id: c.id, name: c.name,
        center_id: c.enrollment?.[0]?.center_id ?? null,
        class_name: c.enrollment?.[0]?.class_name ?? null,
      }));
    },
    /** Recent center notices (first page is enough: menu notices come once a month). */
    async notices(centerId, pageSize = 40) {
      const page = await getJson(`/api/v1/centers/${centerId}/notices/?page_size=${pageSize}`);
      return page.results ?? [];
    },
    /** A child's daycare notes (알림장), newest first. */
    async reports(childId, pageSize = 10) {
      const page = await getJson(`/api/v1_2/children/${childId}/reports/?page_size=${pageSize}`);
      return page.results ?? [];
    },
    async image(url) {
      // Attachments moved from Kakao's CDN to Kidsnote's own (dn.kidsnote.net) in late 2026.
      if (!/^https:\/\/([a-z0-9.-]+\.kakao\.com|dn\.kidsnote\.net)\//.test(url)) throw new UserError(400, '키즈노트 이미지 주소가 아니에요.');
      const res = await fetchImpl(url, { headers: { ...headers(), Accept: 'image/*' } });
      if (!res.ok) throw new UserError(502, `공지 이미지를 받지 못했어요(${res.status}).`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}
