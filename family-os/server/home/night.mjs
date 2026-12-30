// Kitchen screen night mode: within the night window, and — when HA lights are configured — only
// while all of them are off. family.json:
//   "home": { "night": { "from": "22:00", "to": "06:30", "lights": ["light.jubang_ceiling"] } }
// A light HA cannot report counts as "not known off", so the screen stays on (never dark by mistake
// while someone is cooking); with no lights configured the window alone decides.

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const seoulHM = now => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(now));

export function inWindow(hm, from, to) {
  return from <= to ? hm >= from && hm < to : hm >= from || hm < to;   // a window may cross midnight
}

/** lights: { entity_id: 'on' | 'off' | null } (null = unknown). */
export function nightState({ now, from = '22:00', to = '06:30', lights = {} }) {
  const window = inWindow(seoulHM(now), from, to);
  const ids = Object.keys(lights);
  const allOff = ids.length === 0 ? null : ids.every(id => lights[id] === 'off');
  const active = window && (ids.length === 0 || allOff === true);
  return { active, window, from, to, lights_configured: ids.length > 0, lights_off: allOff,
    reason: !window ? '밤 시간 아님' : ids.length === 0 ? '시간' : allOff ? '시간 · 주방 불 꺼짐' : '주방 불 켜짐' };
}

export function createNightMode({ ha, config = {}, onChange = () => {}, everyMs = 15_000, now = () => Date.now(), log = console.log }) {
  const from = HM.test(config.from ?? '') ? config.from : '22:00';
  const to = HM.test(config.to ?? '') ? config.to : '06:30';
  const ids = Array.isArray(config.lights) ? config.lights.filter(id => /^(light|switch)\.[a-z0-9_]+$/.test(id)) : [];
  let lights = Object.fromEntries(ids.map(id => [id, null]));
  let last = null, timer = null;

  async function poll() {
    if (ids.length) {
      const next = {};
      for (const id of ids) {
        try { const s = await ha.state(id); next[id] = s?.state === 'on' || s?.state === 'off' ? s.state : null; }
        catch { next[id] = null; }
      }
      lights = next;
    }
    const s = get();
    if (last !== null && s.active !== last) {
      log(`밤 모드 ${s.active ? '켜짐' : '꺼짐'} (${s.reason})`);
      onChange('night');
    }
    last = s.active;
  }
  function get() { return nightState({ now: now(), from, to, lights }); }
  return {
    get, poll,
    start() { poll().catch(() => {}); timer = setInterval(() => poll().catch(() => {}), everyMs); },
    stop() { clearInterval(timer); },
  };
}
