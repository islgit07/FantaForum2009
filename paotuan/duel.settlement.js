'use strict';

function createDuelSettlement({ store, appendMessage, normalizeCharacter }) {
  return async result => {
    const messages = await store.listMessages(0);
    if (messages.some(m => m.meta?.type === 'duel_result' && m.meta.duelId === result.id)) return;
    const cards = await store.listCharacters();
    const rows = [];
    for (const row of result.rows) {
      const card = cards.find(c => c.id === row.characterId && c.ownerClientId === row.user);
      if (card) {
        const patch = { hp: Math.max(0, Math.min(card.maxHp, row.hp)) };
        if (row.usedReverse) patch.reverseUsed = true;
        const normalized = normalizeCharacter(patch, card);
        const fields = { hp: normalized.hp };
        if (row.usedReverse) fields.reverseUsed = normalized.reverseUsed;
        await store.patchCharacter(card.id, fields);
      }
      rows.push({ ...row, saved: !!card });
    }
    const title = result.aborted ? '主持人结束战斗' : result.phase === 'won' ? '战斗胜利' : '战斗结束';
    await appendMessage({ kind: 'roll', author: '战斗结算', role: 'system', channel: result.channel,
      text: title + ' · ' + result.enemy + '\n' + rows.map(r => r.name + '：输出 ' + r.damage
        + '，承伤 ' + r.damageTaken + '，HP ' + r.startHp + ' → ' + r.hp + '/' + r.maxHp
        + (r.saved ? '（已写回角色卡）' : '（未绑定角色卡）')).join('\n'),
      meta: { type: 'duel_result', duelId: result.id, title, enemy: result.enemy,
        bossHp: result.bossHp, bossMaxHp: result.bossMaxHp, rows } });
    if (typeof store.flushNow === 'function') store.flushNow();
  };
}
module.exports = { createDuelSettlement };
