// Which ESL labels Family OS may write to.
// The kitchen dishwasher label (PSJ-266, 373918104E61) belongs to a separate, live HA automation:
// never write to it from here. The new kitchen labels are also in the 주방 area (entity ids start
// with jubang_), so the guard matches the dishwasher label itself, not the area.
const PROTECTED = [/373918104e61/i, /dishwasher/i, /sigisecheoggi/i];

export function assertEslTarget(entityId, label = 'ESL', configKey = 'esl.*.entity_id') {
  if (!/^[a-z_]+\.[a-z0-9_]+$/.test(entityId ?? '')) throw new Error(`${label} entity_id 설정이 없어요(${configKey}).`);
  if (PROTECTED.some(p => p.test(entityId))) throw new Error(`${entityId}는 주방 식기세척기 라벨이라 쓸 수 없어요.`);
}
