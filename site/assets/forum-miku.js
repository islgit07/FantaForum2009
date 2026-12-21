/* mikufans 专用极简脚本：只提供评论区需要的论坛 API。
 * 刻意不加载全站 forum.js，因此不带任何全站附加行为。 */
window.FF = (function () {
  'use strict';
  var sessionCache = null;
  var YEAR_OFFSET = -17; /* 站点纪元：显示年份 = 真实年份 - 17（2026→2009） */

  function pad(n) { return String(n).padStart(2, '0'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(ts) {
    var d = new Date(ts);
    return (d.getFullYear() + YEAR_OFFSET) + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  async function api(path, opts) {
    opts = opts || {};
    var res = await fetch(path, Object.assign({
      headers: { 'Content-Type': 'application/json' },
      method: opts.method || (opts.body ? 'POST' : 'GET')
    }, opts, { body: opts.body ? JSON.stringify(opts.body) : undefined }));
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('请求失败（' + res.status + '）'));
    return data;
  }

  /* 头像随等级渐暗，只处理评论列表里带 data-user / data-shade-user 的头像 */
  var AV_SHADE = {
    1: 'brightness(1)', 2: 'brightness(.98)', 3: 'brightness(.96)', 4: 'brightness(.94)',
    5: 'brightness(.92)', 6: 'brightness(.9)', 7: 'brightness(.87)',
    8: 'brightness(.62) saturate(.75)', 9: 'brightness(.42) saturate(.55)', 10: 'brightness(.24) saturate(.35)'
  };
  function avatarShade(lv) {
    var n = Math.max(1, Math.min(10, Number(lv) || 1));
    return AV_SHADE[n] || '';
  }
  function shadeAvatars(root) {
    var map = sessionCache && sessionCache.levelMap;
    if (!map) return;
    var skip = (sessionCache && sessionCache.noProfileIds) || [];
    var scope = root && root.querySelectorAll ? root : document;
    var nodes = [];
    if (scope.matches && scope.matches('img[data-user],img[data-shade-user]')) nodes.push(scope);
    if (scope.querySelectorAll) nodes.push.apply(nodes, [].slice.call(scope.querySelectorAll('img[data-user],img[data-shade-user]')));
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var id = el.dataset.shadeUser || el.dataset.user;
      if (!id || skip.indexOf(id) >= 0) continue;
      var lv = map[id];
      el.style.filter = lv ? avatarShade(lv) : '';
    }
  }
  async function session(force) {
    if (!force && sessionCache) return sessionCache;
    sessionCache = await api('/api/session');
    shadeAvatars(document);
    return sessionCache;
  }
  function showProfile(userId) {
    if (!userId) return;
    location.href = 'profile.html?id=' + encodeURIComponent(userId);
  }

  /* 自带样式的登入弹窗（播放页未引入论坛公共 CSS，故内联样式自洽） */
  function openLogin() {
    if (document.getElementById('mk-login-mask')) return;
    var st = document.createElement('style');
    st.id = 'mk-login-style';
    st.textContent =
      '.mk-mask{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px}' +
      '.mk-modal{position:relative;background:#fff;border-radius:10px;width:min(420px,94vw);padding:24px;box-shadow:0 12px 40px rgba(0,0,0,.3);font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;color:#18191c}' +
      '.mk-modal h1{font-size:20px;margin:0 0 4px}' +
      '.mk-modal .kicker{color:#9499a0;font-size:12px;letter-spacing:1px;margin:0 0 16px}' +
      '.mk-modal label{display:block;font-size:13px;margin:0 0 12px}' +
      '.mk-modal input{display:block;width:100%;box-sizing:border-box;margin-top:6px;padding:9px 10px;border:1px solid #d6d9dd;border-radius:6px;font-size:14px}' +
      '.mk-modal .row{display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;align-items:center}' +
      '.mk-modal button,.mk-modal .btn{border:0;border-radius:6px;padding:9px 16px;font-size:14px;cursor:pointer;background:#f1f2f3;color:#18191c;text-decoration:none}' +
      '.mk-modal button.primary{background:#00aeec;color:#fff}' +
      '.mk-modal .status{color:#f25d8e;font-size:12px;min-height:16px;margin:10px 0 0}' +
      '.mk-modal .close{position:absolute;top:10px;right:12px;background:none;font-size:20px;color:#9499a0;padding:0 4px}';
    document.head.appendChild(st);
    var back = document.createElement('div');
    back.className = 'mk-mask';
    back.id = 'mk-login-mask';
    back.innerHTML =
      '<div class="mk-modal"><button class="close" type="button" aria-label="关闭">×</button>' +
      '<h1>登入怪啖论坛</h1><p class="kicker">LOGIN / CHARACTER + PLAYER</p>' +
      '<label>角色名/网名<input id="mk-login-nick" maxlength="24" autocomplete="off"></label>' +
      '<label>玩家名<input id="mk-login-player" maxlength="24" autocomplete="off"></label>' +
      '<div class="row"><button class="primary" type="button" id="mk-login-go">登入</button>' +
      '<a class="btn" href="register.html">还没有账号？去制卡</a></div>' +
      '<p class="status" id="mk-login-status"></p></div>';
    document.body.appendChild(back);
    var status = back.querySelector('#mk-login-status');
    var close = function () { back.remove(); };
    back.querySelector('.close').onclick = close;
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    var go = async function () {
      status.textContent = '正在登入…';
      try {
        await api('/api/login', { body: {
          nickname: back.querySelector('#mk-login-nick').value,
          playerName: back.querySelector('#mk-login-player').value
        } });
        location.reload();
      } catch (err) { status.textContent = err.message; }
    };
    back.querySelector('#mk-login-go').onclick = go;
    back.querySelector('#mk-login-player').onkeydown = function (e) { if (e.key === 'Enter') go(); };
    back.querySelector('#mk-login-nick').focus();
  }

  /* 视频投稿建议弹窗：填 B 站链接/编号 + 想加的说明，提交后管理员在消息页收到通知 */
  function openSubmit() {
    if (document.getElementById('mk-submit-mask')) return;
    var st = document.createElement('style');
    st.id = 'mk-submit-style';
    st.textContent =
      '.mk-mask{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px}' +
      '.mk-modal{position:relative;background:#fff;border-radius:10px;width:min(460px,94vw);padding:24px;box-shadow:0 12px 40px rgba(0,0,0,.3);font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;color:#18191c}' +
      '.mk-modal h1{font-size:20px;margin:0 0 4px}.mk-modal .kicker{color:#9499a0;font-size:12px;letter-spacing:1px;margin:0 0 16px}' +
      '.mk-modal .row{display:flex;gap:10px;margin-top:6px;flex-wrap:wrap;align-items:center}' +
      '.mk-modal button,.mk-modal .btn{border:0;border-radius:6px;padding:9px 16px;font-size:14px;cursor:pointer;background:#f1f2f3;color:#18191c;text-decoration:none;display:inline-block}' +
      '.mk-modal button.primary{background:#00aeec;color:#fff}.mk-modal button:disabled{opacity:.5;cursor:default}' +
      '.mk-modal .status{color:#f25d8e;font-size:12px;min-height:16px;margin:10px 0 0}' +
      '.mk-modal .close{position:absolute;top:10px;right:12px;background:none;font-size:20px;color:#9499a0;padding:0 4px}' +
      '.mk-sub-form label{display:block;font-size:13px;margin:0 0 6px;color:#61666d}' +
      '.mk-sub-form input,.mk-sub-form textarea{display:block;width:100%;box-sizing:border-box;margin:0 0 16px;padding:10px 12px;border:1px solid #d6d9dd;border-radius:6px;font-size:14px;font-family:inherit;outline:none}' +
      '.mk-sub-form input:focus,.mk-sub-form textarea:focus{border-color:#00aeec}' +
      '.mk-sub-form textarea{resize:vertical;min-height:84px;line-height:1.5}' +
      '.mk-sub-form .hintline{font-size:12px;color:#9499a0;margin:-8px 0 16px}';
    document.head.appendChild(st);
    var back = document.createElement('div');
    back.className = 'mk-mask';
    back.id = 'mk-submit-mask';
    back.innerHTML =
      '<div class="mk-modal"><button class="close" type="button" aria-label="关闭">×</button>' +
      '<h1>投稿视频建议</h1><p class="kicker">想看什么视频？告诉管理员</p>' +
      '<form class="mk-sub-form">' +
      '<label for="mk-sub-url">视频链接 / BV 号 / av 号</label>' +
      '<input id="mk-sub-url" maxlength="300" placeholder="https://www.bilibili.com/video/BV…" autocomplete="off">' +
      '<p class="hintline">也可以只填 BV 号（如 BV1xx411c7U3）或 av 号（如 av2）</p>' +
      '<label for="mk-sub-note">想加的理由 / 留言（选填）</label>' +
      '<textarea id="mk-sub-note" maxlength="300" placeholder="简单说说为什么想加这个视频…"></textarea>' +
      '<div class="row"><button class="primary" type="submit" id="mk-sub-go">提交投稿</button>' +
      '<a class="btn" href="register.html" target="_blank">还没有账号？去制卡</a></div>' +
      '<p class="status" id="mk-sub-status"></p></form></div>';
    document.body.appendChild(back);
    var status = back.querySelector('#mk-sub-status');
    var close = function () { back.remove(); };
    back.querySelector('.close').onclick = close;
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    back.querySelector('form').onsubmit = async function (e) {
      e.preventDefault();
      var url = back.querySelector('#mk-sub-url').value.trim();
      var note = back.querySelector('#mk-sub-note').value.trim();
      if (!url) { status.textContent = '请填写视频链接或编号'; return; }
      var btn = back.querySelector('#mk-sub-go'); btn.disabled = true;
      status.textContent = '正在提交…';
      try {
        await api('/api/mikufans/request', { body: { url: url, note: note } });
        status.style.color = '#2bb26b';
        status.textContent = '投稿已收到！管理员会在消息通知里看到。';
        setTimeout(close, 1600);
      } catch (err) {
        status.textContent = err.message || '提交失败';
        btn.disabled = false;
      }
    };
    back.querySelector('#mk-sub-url').focus();
  }

  return {
    api: api, session: session, esc: esc, fmtTime: fmtTime,
    shadeAvatars: shadeAvatars, openLogin: openLogin, showProfile: showProfile,
    openSubmit: openSubmit
  };
})();
