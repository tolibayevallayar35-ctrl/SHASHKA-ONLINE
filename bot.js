'use strict';
// Telegram bot (long polling). Faqat Node 18+ ichki fetch ishlatiladi.
module.exports = async function startBot({ token, webUrl, getTop }) {
  const api = async (method, body) => {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    return r.json();
  };
  const me = await api('getMe');
  if (!me.ok) throw new Error('BOT_TOKEN noto’g’ri: ' + JSON.stringify(me));
  await api('deleteWebhook');
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'O’ynash', web_app: { url: webUrl } } });
  await api('setMyCommands', { commands: [
    { command: 'play', description: 'Shashka o’ynash' },
    { command: 'top', description: 'Reyting jadvali' },
  ] });

  const play = (chat, room) => api('sendMessage', {
    chat_id: chat,
    text: room ? 'Do’stingiz sizni shashkaga chaqirdi. Tugmani bosing.' : 'Shashka: tasodifiy raqib yoki do’st bilan o’ynang.',
    reply_markup: { inline_keyboard: [[{ text: '♟ O’ynash', web_app: { url: room ? `${webUrl}?room=${room}` : webUrl } }]] },
  });

  let offset = 0;
  (async function loop() {
    for (;;) {
      try {
        const r = await api('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] });
        for (const u of r.result || []) {
          offset = u.update_id + 1;
          const m = u.message;
          if (!m || !m.text) continue;
          const t = m.text.trim();
          if (t.startsWith('/top')) {
            const list = getTop();
            const text = list.length
              ? list.map((p, i) => `${i + 1}. ${p.name} — ${p.rating}`).join('\n')
              : 'Hali reyting yo’q. Birinchi bo’ling!';
            await api('sendMessage', { chat_id: m.chat.id, text });
          } else {
            const room = (t.match(/^\/start room_([A-Z0-9]{4,8})/) || [])[1];
            await play(m.chat.id, room);
          }
        }
      } catch (e) {
        await new Promise((res) => setTimeout(res, 3000));
      }
    }
  })();
  return me.result.username;
};
