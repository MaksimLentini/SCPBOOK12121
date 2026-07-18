// server.js — форум на Node.js + Firebase Firestore (Client SDK)
const http = require('http');
const fs = require('fs');
const path = require('path');
const querystring = require('querystring');
const fdb = require('./firebase-db');
const { isInitialized } = require('./firebase-config');
const { hashPassword, verifyPassword, newSessionId, parseCookies } = require('./auth');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = '126731';
const ELEVATED_ROLES = ['admin', 'leader', 'deputy'];
const ROLE_LABELS = { admin: 'Админ', leader: 'Лидер', deputy: 'Заместитель', user: 'Житель' };

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
async function getUserFromReq(req) {
  const cookies = parseCookies(req);
  const sid = cookies.sid;
  if (!sid) return null;
  const session = await fdb.getSession(sid);
  if (!session) return null;
  return fdb.getUserById(session.userId);
}
function setSessionCookie(res, sid) {
  res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 30}`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `sid=; HttpOnly; Path=/; Max-Age=0`);
}
function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}
function readBody(req) {
  return new Promise((resolve) => {
    let chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try { resolve(querystring.parse(raw)); } catch { resolve({}); }
    });
  });
}
function badge(role) {
  return `<span class="badge ${role}">${esc(ROLE_LABELS[role] || role)}</span>`;
}

async function layout({ title, user, body, notice }) {
  const recentTopics = await fdb.getRecentTopics(8);
  const tickerItems = recentTopics.length
    ? recentTopics.map(t => `<span>Новая тема: <b>${esc(t.title)}</b></span>`).join('')
    : `<span>Добро пожаловать на форум. Сводка событий появится здесь.</span>`;

  const navRight = user
    ? `<span class="userchip">${esc(user.username)} ${badge(user.role)}</span>
       <a href="/admin">Панель</a>
       <a href="/logout">Выйти</a>`
    : `<a href="/login">Вход</a><a href="/register">Регистрация</a>`;

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — City Roleplay Forum</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header class="site">
  <div class="sign-wrap">
    <div class="sign">
      <h1>CITY RP</h1>
      <div class="sub">FORUM · DISPATCH NETWORK</div>
    </div>
    <nav class="main">${navRight}</nav>
  </div>
</header>
<div class="ticker"><div class="ticker-inner">${tickerItems}${tickerItems}</div></div>
<main>
${!isInitialized ? `<p class="error">⚠ Firestore не подключён. Проверьте firebase-config.js, интернет-соединение и что пакет firebase установлен (npm install firebase).</p>` : ''}
${notice ? `<p class="notice">${notice}</p>` : ''}
${body}
</main>
<footer class="site">CITY RP FORUM · внутриигровой форум сообщества</footer>
</body>
</html>`;
}

async function pageHome(user) {
  const sections = (await fdb.getAllSections()).sort((a, b) => a.createdAt - b.createdAt);
  const canManage = user && ELEVATED_ROLES.includes(user.role);

  let body = `<div class="breadcrumbs">ГЛАВНАЯ</div>`;
  if (canManage) {
    body += `<p><a class="btn" href="/admin">Открыть панель управления</a></p>`;
  }
  if (!sections.length) {
    body += `<div class="empty">Разделы форума ещё не созданы.${canManage ? ' Создайте первый раздел через панель управления.' : ' Загляните позже.'}</div>`;
  } else {
    const rows = await Promise.all(sections.map(async s => {
      const topics = await fdb.getTopicsBySection(s.id);
      return `<div class="district">
        <div class="lamp"></div>
        <div class="district-body">
          <h3><a href="/section?id=${s.id}">${esc(s.title)}</a></h3>
          <p>${esc(s.description || '')}</p>
          <div class="district-meta"><span>ТЕМ: ${topics.length}</span></div>
        </div>
      </div>`;
    }));
    body += rows.join('');
  }
  return layout({ title: 'Главная', user, body });
}

async function pageRegister(user, error) {
  if (user) return null;
  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / РЕГИСТРАЦИЯ</div>
  <div class="card">
    <h2>Регистрация жителя</h2>
    <form method="post" action="/register">
      <label>Никнейм</label>
      <input type="text" name="username" required maxlength="24" autofocus>
      <label>Пароль</label>
      <input type="password" name="password" required minlength="4">
      <label>Повтор пароля</label>
      <input type="password" name="password2" required minlength="4">
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      <button type="submit">Зарегистрироваться</button>
      <button type="button" class="secondary" onclick="location.href='/login'">Уже есть аккаунт</button>
    </form>
  </div>`;
  return layout({ title: 'Регистрация', user, body });
}

async function pageLogin(user, error) {
  if (user) return null;
  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ВХОД</div>
  <div class="card">
    <h2>Вход на форум</h2>
    <form method="post" action="/login">
      <label>Никнейм</label>
      <input type="text" name="username" required autofocus>
      <label>Пароль</label>
      <input type="password" name="password" required>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      <button type="submit">Войти</button>
      <button type="button" class="secondary" onclick="location.href='/register'">Регистрация</button>
    </form>
  </div>`;
  return layout({ title: 'Вход', user, body });
}

async function pageSection(user, section, error) {
  const topics = (await fdb.getTopicsBySection(section.id)).sort((a, b) => (b.pinned - a.pinned) || (b.createdAt - a.createdAt));
  const canManage = user && ELEVATED_ROLES.includes(user.role);

  let rows;
  if (topics.length) {
    const rendered = await Promise.all(topics.map(async t => {
      const posts = await fdb.getPostsByTopic(t.id);
      const author = await fdb.getUserById(t.createdBy);
      return `<div class="topic-row">
        ${t.pinned ? '<span class="pin">⚑ ЗАКРЕПЛЕНО</span>' : ''}
        <div class="title"><a href="/topic?id=${t.id}">${esc(t.title)}</a><div class="meta">автор: ${esc(author ? author.username : '—')}</div></div>
        <div class="meta">${posts.length} ответ(ов)<br>${fmtDate(t.createdAt)}</div>
      </div>`;
    }));
    rows = rendered.join('');
  } else {
    rows = `<div class="empty">В этом разделе пока нет тем.</div>`;
  }

  let createForm = '';
  if (canManage) {
    createForm = `<div class="card wide" style="margin-bottom:20px;">
      <h2>Создать тему</h2>
      <form method="post" action="/admin/topic/create">
        <input type="hidden" name="sectionId" value="${section.id}">
        <label>Заголовок темы</label>
        <input type="text" name="title" required maxlength="120">
        <label>Текст первого сообщения</label>
        <textarea name="content" required></textarea>
        <label><input type="checkbox" name="pinned" value="1" style="width:auto;display:inline-block;"> Закрепить тему</label>
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button type="submit">Опубликовать тему</button>
      </form>
    </div>`;
  }

  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ${esc(section.title)}</div>
  <h2>${esc(section.title)}</h2>
  <p style="color:var(--muted);margin-top:-8px;">${esc(section.description || '')}</p>
  ${createForm}
  ${rows}`;
  return layout({ title: section.title, user, body });
}

async function pageTopic(user, topic, section, error) {
  const posts = (await fdb.getPostsByTopic(topic.id)).sort((a, b) => a.createdAt - b.createdAt);

  const rendered = await Promise.all(posts.map(async p => {
    const author = await fdb.getUserById(p.userId);
    return `<div class="post">
      <div class="author">
        <div class="name">${esc(author ? author.username : 'Удалённый пользователь')}</div>
        ${author ? `<div class="role">${badge(author.role)}</div>` : ''}
      </div>
      <div>
        <div class="content">${esc(p.content)}</div>
        <div class="stamp">${fmtDate(p.createdAt)}</div>
      </div>
    </div>`;
  }));
  const postsHtml = rendered.join('');

  let replyForm = user
    ? `<div class="card wide">
        <h2>Ответить в теме</h2>
        <form method="post" action="/topic/reply?id=${topic.id}">
          <textarea name="content" required placeholder="Текст сообщения..."></textarea>
          ${error ? `<p class="error">${esc(error)}</p>` : ''}
          <button type="submit">Отправить</button>
        </form>
      </div>`
    : `<p class="notice"><a href="/login">Войдите</a>, чтобы отвечать в темах.</p>`;

  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / <a href="/section?id=${section.id}">${esc(section.title)}</a> / ${esc(topic.title)}</div>
  <h2>${topic.pinned ? '⚑ ' : ''}${esc(topic.title)}</h2>
  ${postsHtml}
  ${replyForm}`;
  return layout({ title: topic.title, user, body });
}

async function pageAdmin(user, opts = {}) {
  const { error, notice } = opts;
  if (!user) {
    const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ПАНЕЛЬ</div>
    <div class="card"><h2>Панель управления</h2><p class="notice">Чтобы получить доступ, сначала <a href="/login">войдите</a> в аккаунт.</p></div>`;
    return layout({ title: 'Панель', user, body });
  }

  if (!ELEVATED_ROLES.includes(user.role)) {
    const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ПАНЕЛЬ</div>
    <div class="card">
      <h2>Панель управления</h2>
      <p style="color:var(--muted);font-size:.85rem;">Введите пароль доступа, чтобы получить права администратора.</p>
      <form method="post" action="/admin/unlock">
        <label>Пароль панели</label>
        <input type="password" name="password" required autofocus>
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button type="submit">Разблокировать</button>
      </form>
    </div>`;
    return layout({ title: 'Панель', user, body });
  }

  const sections = (await fdb.getAllSections()).sort((a, b) => a.createdAt - b.createdAt);
  const isAdmin = user.role === 'admin';

  let usersTable = '';
  if (isAdmin) {
    const allUsers = await fdb.getAllUsers();
    const rows = allUsers.map(u => `<tr>
      <td>${esc(u.username)}</td>
      <td>${badge(u.role)}</td>
      <td>
        <form class="role-form" method="post" action="/admin/role/set">
          <input type="hidden" name="userId" value="${u.id}">
          <select name="role">
            <option value="user" ${u.role === 'user' ? 'selected' : ''}>Житель</option>
            <option value="deputy" ${u.role === 'deputy' ? 'selected' : ''}>Заместитель</option>
            <option value="leader" ${u.role === 'leader' ? 'selected' : ''}>Лидер</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Админ</option>
          </select>
          <button type="submit" style="margin:0;">Сохранить</button>
        </form>
      </td>
    </tr>`).join('');
    usersTable = `<div class="panel-section">
      <h2>Пользователи и роли</h2>
      <table>
        <thead><tr><th>Никнейм</th><th>Роль</th><th>Изменить роль</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  const sectionsRowsArr = await Promise.all(sections.map(async s => {
    const topics = await fdb.getTopicsBySection(s.id);
    return `<tr>
      <td>${esc(s.title)}</td>
      <td>${esc(s.description || '')}</td>
      <td>${topics.length}</td>
      <td>${isAdmin ? `<form method="post" action="/admin/section/delete" onsubmit="return confirm('Удалить раздел вместе со всеми темами?');">
        <input type="hidden" name="sectionId" value="${s.id}">
        <button type="submit" class="danger" style="margin:0;padding:6px 12px;font-size:.7rem;">Удалить</button>
      </form>` : ''}</td>
    </tr>`;
  }));
  const sectionsRows = sectionsRowsArr.join('');

  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ПАНЕЛЬ</div>
  <h2>Панель управления</h2>
  <p style="color:var(--muted);">Вы вошли как <b>${esc(user.username)}</b> ${badge(user.role)}</p>
  ${notice ? `<p class="notice">${notice}</p>` : ''}

  <div class="panel-section">
    <h2>Создать раздел</h2>
    <div class="card wide">
      <form method="post" action="/admin/section/create">
        <label>Название раздела</label>
        <input type="text" name="title" required maxlength="80">
        <label>Описание</label>
        <textarea name="description" placeholder="Краткое описание раздела"></textarea>
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button type="submit">Создать раздел</button>
      </form>
    </div>
  </div>

  <div class="panel-section">
    <h2>Существующие разделы</h2>
    <table>
      <thead><tr><th>Раздел</th><th>Описание</th><th>Тем</th><th></th></tr></thead>
      <tbody>${sectionsRows || `<tr><td colspan="4" style="color:var(--muted);">Разделов пока нет.</td></tr>`}</tbody>
    </table>
  </div>

  <div class="panel-section">
    <h2>Создать тему</h2>
    <div class="card wide">
      ${sections.length ? `<form method="post" action="/admin/topic/create">
        <label>Раздел</label>
        <select name="sectionId" required>
          ${sections.map(s => `<option value="${s.id}">${esc(s.title)}</option>`).join('')}
        </select>
        <label>Заголовок темы</label>
        <input type="text" name="title" required maxlength="120">
        <label>Текст первого сообщения</label>
        <textarea name="content" required></textarea>
        <label><input type="checkbox" name="pinned" value="1" style="width:auto;display:inline-block;"> Закрепить тему</label>
        <button type="submit">Опубликовать тему</button>
      </form>` : `<p style="color:var(--muted);">Сначала создайте хотя бы один раздел.</p>`}
    </div>
  </div>

  ${usersTable}
  `;
  return layout({ title: 'Панель', user, body });
}

async function page404(user) {
  return layout({ title: 'Не найдено', user, body: `<div class="empty">Страница не найдена.</div>` });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;
  const method = req.method;

  if (method === 'GET' && pathname === '/style.css') {
    const css = fs.readFileSync(path.join(__dirname, 'public', 'style.css'));
    res.writeHead(200, { 'Content-Type': 'text/css' });
    return res.end(css);
  }

  try {
    const user = await getUserFromReq(req);

    if (method === 'GET' && pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(await pageHome(user));
    }

    if (method === 'GET' && pathname === '/register') {
      const html = await pageRegister(user);
      if (!html) return redirect(res, '/');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (method === 'GET' && pathname === '/login') {
      const html = await pageLogin(user);
      if (!html) return redirect(res, '/');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (method === 'GET' && pathname === '/logout') {
      const cookies = parseCookies(req);
      if (cookies.sid) await fdb.deleteSession(cookies.sid);
      clearSessionCookie(res);
      return redirect(res, '/');
    }

    if (method === 'GET' && pathname === '/section') {
      const id = url.searchParams.get('id');
      const section = await fdb.getSectionById(id);
      if (!section) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(await page404(user)); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(await pageSection(user, section));
    }

    if (method === 'GET' && pathname === '/topic') {
      const id = url.searchParams.get('id');
      const topic = await fdb.getTopicById(id);
      if (!topic) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(await page404(user)); }
      const section = await fdb.getSectionById(topic.sectionId);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(await pageTopic(user, topic, section));
    }

    if (method === 'GET' && pathname === '/admin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(await pageAdmin(user));
    }

    if (method === 'POST' && pathname === '/register') {
      const body = await readBody(req);
      const username = (body.username || '').trim();
      const password = body.password || '';
      const password2 = body.password2 || '';

      let error = null;
      if (username.length < 3) error = 'Никнейм должен быть не короче 3 символов.';
      else if (await fdb.getUserByUsername(username)) error = 'Такой никнейм уже занят.';
      else if (password.length < 4) error = 'Пароль должен быть не короче 4 символов.';
      else if (password !== password2) error = 'Пароли не совпадают.';

      if (error) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(await pageRegister(user, error));
      }

      const { salt, hash } = hashPassword(password);
      const isFirstUser = (await fdb.usersCount()) === 0;
      const uid = await fdb.createUser({ username, salt, hash, role: isFirstUser ? 'admin' : 'user' });
      const sid = newSessionId();
      await fdb.createSession(sid, uid);
      setSessionCookie(res, sid);
      return redirect(res, '/');
    }

    if (method === 'POST' && pathname === '/login') {
      const body = await readBody(req);
      const username = (body.username || '').trim();
      const password = body.password || '';
      const found = await fdb.getUserByUsername(username);

      if (!found || !verifyPassword(password, found.salt, found.hash)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(await pageLogin(user, 'Неверный никнейм или пароль.'));
      }

      const sid = newSessionId();
      await fdb.createSession(sid, found.id);
      setSessionCookie(res, sid);
      return redirect(res, '/');
    }

    if (method === 'POST' && pathname === '/topic/reply') {
      const id = url.searchParams.get('id');
      if (!user) return redirect(res, '/login');
      const body = await readBody(req);
      const content = (body.content || '').trim();
      const topic = await fdb.getTopicById(id);
      if (!topic) { res.writeHead(404); return res.end('Not found'); }

      if (!content) {
        const section = await fdb.getSectionById(topic.sectionId);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(await pageTopic(user, topic, section, 'Сообщение не может быть пустым.'));
      }
      await fdb.createPost({ topicId: id, userId: user.id, content });
      return redirect(res, `/topic?id=${id}`);
    }

    if (method === 'POST' && pathname === '/admin/unlock') {
      if (!user) return redirect(res, '/login');
      const body = await readBody(req);
      if (body.password !== ADMIN_PASSWORD) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(await pageAdmin(user, { error: 'Неверный пароль панели.' }));
      }
      await fdb.setUserRole(user.id, 'admin');
      return redirect(res, '/admin');
    }

    if (method === 'POST' && pathname === '/admin/section/create') {
      if (!user || !ELEVATED_ROLES.includes(user.role)) return redirect(res, '/admin');
      const body = await readBody(req);
      const title = (body.title || '').trim();
      const description = (body.description || '').trim();
      if (!title) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(await pageAdmin(user, { error: 'Укажите название раздела.' }));
      }
      await fdb.createSection({ title, description, createdBy: user.id });
      return redirect(res, '/admin');
    }

    if (method === 'POST' && pathname === '/admin/section/delete') {
      if (!user || user.role !== 'admin') return redirect(res, '/admin');
      const body = await readBody(req);
      await fdb.deleteSectionCascade(body.sectionId);
      return redirect(res, '/admin');
    }

    if (method === 'POST' && pathname === '/admin/topic/create') {
      if (!user || !ELEVATED_ROLES.includes(user.role)) return redirect(res, '/admin');
      const body = await readBody(req);
      const sectionId = body.sectionId;
      const title = (body.title || '').trim();
      const content = (body.content || '').trim();
      const pinned = body.pinned === '1';
      const section = await fdb.getSectionById(sectionId);

      if (!section || !title || !content) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(section ? await pageSection(user, section, 'Заполните заголовок и текст темы.') : await pageAdmin(user, { error: 'Выберите корректный раздел.' }));
      }
      const tid = await fdb.createTopic({ sectionId, title, createdBy: user.id, pinned });
      await fdb.createPost({ topicId: tid, userId: user.id, content });
      return redirect(res, `/topic?id=${tid}`);
    }

    if (method === 'POST' && pathname === '/admin/role/set') {
      if (!user || user.role !== 'admin') return redirect(res, '/admin');
      const body = await readBody(req);
      const role = body.role;
      if (!['user', 'deputy', 'leader', 'admin'].includes(role)) return redirect(res, '/admin');
      await fdb.setUserRole(body.userId, role);
      return redirect(res, '/admin');
    }

    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(await page404(user));

  } catch (err) {
    console.error(err);
    res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<h1>500 — Internal Server Error</h1><pre>' + esc(err.stack) + '</pre>');
  }
});

server.listen(PORT, () => {
  console.log(`City RP Forum запущен: http://localhost:${PORT}`);
  console.log(`Firestore: ${isInitialized ? 'подключён' : 'НЕ подключён — проверьте firebase-config.js'}`);
  console.log(`Пароль панели администратора: ${ADMIN_PASSWORD}`);
});
