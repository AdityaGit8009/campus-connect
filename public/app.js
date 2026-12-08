const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );
let user = null,
  csrf = '',
  signup = false,
  page = 1,
  view = '',
  generation = 0,
  editorAction,
  uploadLimitBytes = 5 * 1024 * 1024;
const names = {
  dashboard: 'Overview',
  notices: 'Noticeboard',
  events: 'Campus events',
  assignments: 'Assignments',
  submissions: 'Submissions',
  complaints: 'Support desk',
  registrations: 'My events',
  profile: 'My profile',
  users: 'People',
};
const icons = {
  dashboard: '◈',
  notices: '▤',
  events: '◇',
  assignments: '▧',
  submissions: '▣',
  complaints: '◎',
  registrations: '◷',
  profile: '○',
  users: '♧',
};
const date = (s) =>
  new Date(s).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const canWrite = () => ['admin', 'faculty'].includes(user.role);
async function api(url, options = {}) {
  const headers = { 'x-csrf-token': csrf, ...options.headers };
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const response = await fetch('/api' + url, { ...options, headers });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && user) {
      user = null;
      showAuth();
    }
    throw Error(result.error || 'Request failed.');
  }
  return result;
}
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($('#toast').hidden = true), 5000);
}
function showAuth() {
  generation++;
  $('#shell').hidden = true;
  $('#auth').hidden = false;
}
function showApp() {
  $('#auth').hidden = true;
  $('#shell').hidden = false;
  $('#userName').textContent = user.name;
  $('#userRole').textContent = user.role;
  $('#avatar').textContent = user.name[0].toUpperCase();
  const routes = [
    'dashboard',
    'notices',
    'events',
    'assignments',
    'submissions',
    'complaints',
    ...(user.role === 'student' ? ['registrations'] : []),
    'profile',
    ...(user.role === 'admin' ? ['users'] : []),
  ];
  $('#nav').innerHTML = routes
    .map(
      (v) =>
        `<a class="nav-item-link" href="#${v}"><span class="nav-symbol">${icons[v]}</span>${names[v]}</a>`,
    )
    .join('');
  render();
}
$('#toggleAuth').onclick = () => {
  signup = !signup;
  $('#nameField').hidden = !signup;
  $('#authName').required = signup;
  $('#authPassword').minLength = signup ? 12 : 1;
  $('#authPassword').autocomplete = signup
    ? 'new-password'
    : 'current-password';
  $('#authTitle').textContent = signup ? 'Join your campus.' : 'Welcome back.';
  $('#authSubmit').textContent = signup ? 'Create student account' : 'Sign in';
  $('#toggleAuth').textContent = signup
    ? 'Already registered? Sign in'
    : 'New student? Create an account';
  $('#authError').textContent = '';
};
$('#authForm').onsubmit = async (e) => {
  e.preventDefault();
  $('#authSubmit').disabled = true;
  $('#authError').textContent = '';
  try {
    const body = Object.fromEntries(new FormData(e.target));
    const r = await api('/auth/' + (signup ? 'register' : 'login'), {
      method: 'POST',
      body,
    });
    user = r.user;
    csrf = r.csrf;
    e.target.reset();
    showApp();
  } catch (error) {
    $('#authError').textContent = error.message;
  } finally {
    $('#authSubmit').disabled = false;
  }
};
$('#logout').onclick = async () => {
  try {
    await api('/auth/logout', { method: 'POST' });
    user = null;
    const r = await api('/session');
    uploadLimitBytes = r.uploadLimitBytes ?? uploadLimitBytes;
    csrf = r.csrf;
    showAuth();
  } catch (e) {
    toast(e.message);
  }
};
$('#menuToggle').onclick = () => {
  document.body.classList.toggle('menu-open');
  $('#menuToggle').setAttribute(
    'aria-expanded',
    document.body.classList.contains('menu-open'),
  );
};
window.addEventListener('hashchange', () => {
  page = 1;
  render();
});
const card = (title, body, tag, meta, actions = '') =>
  `<article class="col-md-6 col-xl-4"><div class="item-card"><span class="tag">${esc(tag)}</span><h3>${esc(title)}</h3><p>${esc(body)}</p><div class="meta">${esc(meta)}</div><div class="actions">${actions}</div></div></article>`;
function pager(data) {
  return `<div class="pagination-bar"><span class="meta">${data.total} records · Page ${data.page} of ${Math.max(1, data.pages)}</span><div><button class="btn btn-light" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Previous</button> <button class="btn btn-light" data-page="${page + 1}" ${page >= data.pages ? 'disabled' : ''}>Next</button></div></div>`;
}
const button = (label, action, id, cls = 'btn-outline-success') =>
  `<button class="btn btn-sm ${cls}" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
async function render() {
  if (!user) return;
  const current = ++generation;
  view = location.hash.slice(1) || 'dashboard';
  if (!names[view]) view = 'dashboard';
  document.body.classList.remove('menu-open');
  $('#menuToggle').setAttribute('aria-expanded', 'false');
  $('#breadcrumb').textContent = 'Workspace / ' + names[view];
  document
    .querySelectorAll('.nav-item-link')
    .forEach((a) => a.classList.toggle('active', a.hash === '#' + view));
  $('#content').innerHTML =
    '<div class="loading" role="status">Loading your campus…</div>';
  try {
    const html =
      view === 'dashboard'
        ? await dashboard()
        : view === 'profile'
          ? profile()
          : await listing();
    if (current !== generation) return;
    $('#content').innerHTML = html;
    bind();
  } catch (e) {
    if (current === generation && user) {
      $('#content').innerHTML =
        `<div class="error-state" role="alert">${esc(e.message)} <button class="btn btn-light" id="retry">Try again</button></div>`;
      $('#retry').onclick = render;
    }
  }
}
async function dashboard() {
  const [stats, news, events] = await Promise.all([
    api('/dashboard'),
    api('/notices?limit=3'),
    api('/events?limit=2'),
  ]);
  return `<p class="eyebrow text-success">YOUR CAMPUS, AT A GLANCE</p><h1 class="page-title">Hello, ${esc(user.name.split(' ')[0])}.</h1><p class="page-subtitle">A good day starts with knowing what's happening.</p><section class="hero"><span class="eyebrow">A PLACE TO LEARN. A SPACE TO BELONG.</span><h2>Big ideas begin with<br>small connections.</h2><p>Discover your next campus event, keep learning on track and stay connected to your college community.</p><a class="btn btn-primary" href="#events">Explore campus events</a><span class="hero-mark" aria-hidden="true">✳</span></section><div class="row g-3 mb-4">${[
    ['notices', 'Campus notices', 'Stay in the loop'],
    ['events', 'Upcoming events', 'Find your next experience'],
    ['assignments', 'Active assignments', 'Keep moving forward'],
    ['complaints', 'Open requests', 'We are here to help'],
  ]
    .map(
      ([key, label, sub]) =>
        `<div class="col-6 col-xl-3"><a class="text-decoration-none text-reset" href="#${key}"><div class="stat-card"><span class="stat-label">${label}</span><strong>${stats[key]}</strong><small>${sub}</small></div></a></div>`,
    )
    .join(
      '',
    )}</div><div class="row g-4"><div class="col-xl-8"><div class="panel"><div class="section-head"><h3>On the noticeboard</h3><a href="#notices">View all</a></div>${news.items.length ? news.items.map((n) => `<div class="quick-link"><span class="meta">${date(n.createdAt)} · ${esc(n.author?.name)}</span><h4 class="fs-6 mt-2">${esc(n.title)}</h4><p class="text-secondary mb-1">${esc(n.body.slice(0, 180))}</p></div>`).join('') : '<p>No notices yet. Check back soon.</p>'}</div></div><div class="col-xl-4"><div class="panel"><h3>Make the most of today</h3><a href="#assignments" class="quick-link">Check your assignments</a><a href="#profile" class="quick-link">Complete your profile</a><a href="#complaints" class="quick-link">Visit the support desk</a><h3 class="mt-4">Coming up</h3>${
    events.items
      .filter((e) => new Date(e.date) > new Date())
      .map(
        (e) =>
          `<p><span class="tag">${date(e.date)}</span><strong class="d-block mt-2">${esc(e.title)}</strong><small class="text-secondary">${esc(e.location)}</small></p>`,
      )
      .join('') || '<p>No upcoming events.</p>'
  }</div></div></div>`;
}
async function listing() {
  const data = await api(`/${view}?page=${page}&limit=8`);
  let create = '';
  if (
    (canWrite() && ['notices', 'events', 'assignments'].includes(view)) ||
    (view === 'complaints' && user.role === 'student') ||
    (view === 'users' && user.role === 'admin')
  )
    create =
      '<button class="btn btn-primary" id="create">' +
      {
        notices: 'Post notice',
        events: 'Create event',
        assignments: 'New assignment',
        complaints: 'New request',
        users: 'Add person',
      }[view] +
      '</button>';
  let cards = '';
  for (const item of data.items) {
    const id = item._id;
    if (view === 'notices')
      cards += card(
        item.title,
        item.body,
        'NOTICE',
        `${date(item.createdAt)} · ${item.author?.name || 'Campus'}`,
        canWrite() && (user.role === 'admin' || item.author?._id === user.id)
          ? button('Delete', 'deleteNotice', id)
          : '',
      );
    if (view === 'events')
      cards += card(
        item.title,
        item.description,
        'CAMPUS EVENT',
        `${date(item.date)} · ${item.location} · ${item.registered}/${item.capacity} seats`,
        user.role === 'student' ? button('Register', 'register', id) : '',
      );
    if (view === 'assignments')
      cards += card(
        item.title,
        item.description,
        'COURSEWORK',
        `Due ${date(item.due)} · ${item.author?.name || 'Faculty'}`,
        user.role === 'student'
          ? `<label class="btn btn-sm btn-outline-success">Submit PDF<input class="visually-hidden" type="file" accept="application/pdf,.pdf" data-upload="${id}"></label>`
          : '',
      );
    if (view === 'complaints')
      cards += card(
        item.title,
        item.description,
        item.status,
        `${item.category} · ${item.student?.name || 'Student'} · ${date(item.createdAt)}`,
        user.role === 'admin'
          ? `<label class="visually-hidden" for="status-${id}">Request status</label><select id="status-${id}" class="form-select" data-status="${id}">${['Open', 'In Progress', 'Resolved'].map((s) => `<option ${s === item.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`
          : '',
      );
    if (view === 'registrations')
      cards += card(
        item.event?.title || 'Event unavailable',
        'Your registration is confirmed.',
        'REGISTERED',
        date(item.createdAt),
      );
    if (view === 'submissions')
      cards += card(
        item.assignment?.title || 'Assignment',
        item.student?.name || 'Student',
        'SUBMITTED',
        date(item.createdAt),
        `<a class="btn btn-sm btn-outline-success" href="/api/submissions/${id}/file">Download PDF</a>`,
      );
    if (view === 'users')
      cards += card(
        item.name,
        item.email,
        item.role,
        item.branch || 'Profile awaiting details',
      );
  }
  return `<div class="section-head"><div><h1 class="page-title">${names[view]}</h1><p class="text-secondary mb-0">${{ notices: 'The latest updates from across your college.', events: 'Find your people. Try something new.', assignments: 'Your learning, one milestone at a time.', complaints: 'A clear path from a request to a resolution.', submissions: 'Submitted work and downloadable documents.', registrations: 'The experiences you have signed up for.', users: 'Manage your college community.' }[view]}</p></div>${create}</div>${cards ? `<div class="row g-3">${cards}</div>` : '<div class="empty">Nothing here yet. New updates will appear here.</div>'}${pager(data)}`;
}
function profile() {
  return `<h1 class="page-title">Your corner of campus.</h1><p class="page-subtitle">Keep your details up to date.</p><div class="panel profile-form"><form id="profileForm"><div class="mb-3"><label class="form-label" for="profileName">Full name</label><input class="form-control" id="profileName" name="name" value="${esc(user.name)}" required minlength="2" maxlength="80"></div><div class="mb-3"><label class="form-label" for="profileBranch">Department / branch</label><input class="form-control" id="profileBranch" name="branch" value="${esc(user.branch)}" maxlength="80"></div><p class="text-secondary">${esc(user.email)} · ${esc(user.role)}</p><button class="btn btn-primary">Save profile</button></form>${user.role === 'student' ? '<hr><h2 class="fs-5">Your resume</h2><p class="text-secondary">PDF only, up to ' + (uploadLimitBytes / (1024 * 1024)) + ' MB. Accessible only through your signed-in account.</p><label class="form-label" for="resume">Upload resume</label><input class="form-control mb-3" id="resume" type="file" accept="application/pdf,.pdf"><a href="/api/me/resume" class="btn btn-outline-success">Download current resume</a>' : ''}</div>`;
}
function field(name, label, type = 'text', extra = '') {
  return `<div class="mb-3"><label class="form-label" for="field-${name}">${label}</label>${type === 'textarea' ? `<textarea class="form-control" id="field-${name}" name="${name}" required minlength="10" maxlength="5000" rows="4"></textarea>` : `<input class="form-control" id="field-${name}" name="${name}" type="${type}" required ${extra}>`}</div>`;
}
function editor() {
  let fields = '',
    title = '';
  const route = view;
  switch (route) {
    case 'notices':
      title = 'Post a notice';
      fields =
        field('title', 'Title', 'text', 'minlength="3" maxlength="120"') +
        field('body', 'Notice', 'textarea');
      break;
    case 'events':
      title = 'Create an event';
      fields =
        field('title', 'Event name', 'text', 'minlength="3" maxlength="120"') +
        field('description', 'About the event', 'textarea') +
        field('location', 'Location') +
        field('date', 'Date and time', 'datetime-local') +
        field('capacity', 'Capacity', 'number', 'min="1" max="10000"');
      break;
    case 'assignments':
      title = 'New assignment';
      fields =
        field(
          'title',
          'Assignment title',
          'text',
          'minlength="3" maxlength="120"',
        ) +
        field('description', 'Instructions', 'textarea') +
        field('due', 'Submission deadline', 'datetime-local');
      break;
    case 'complaints':
      title = 'How can we help?';
      fields =
        field('title', 'Subject', 'text', 'minlength="3" maxlength="120"') +
        field('description', 'Tell us more', 'textarea') +
        '<label class="form-label" for="category">Category</label><select id="category" class="form-select" name="category"><option>Academic</option><option>Hostel</option><option>IT</option><option>Facilities</option></select>';
      break;
    case 'users':
      title = 'Add a community member';
      fields =
        field('name', 'Full name', 'text', 'minlength="2" maxlength="80"') +
        field('email', 'Email', 'email') +
        field(
          'password',
          'Initial password',
          'password',
          'minlength="12" maxlength="100"',
        ) +
        '<label class="form-label" for="role">Role</label><select id="role" class="form-select" name="role"><option value="faculty">Faculty</option><option value="student">Student</option></select>';
  }
  $('#editorTitle').textContent = title;
  $('#editorFields').innerHTML = fields;
  $('#editorError').textContent = '';
  editorAction = async (form) => {
    const body = Object.fromEntries(new FormData(form));
    if (body.capacity) body.capacity = Number(body.capacity);
    for (const key of ['date', 'due'])
      if (body[key]) body[key] = new Date(body[key]).toISOString();
    await api('/' + route, { method: 'POST', body });
  };
  bootstrap.Modal.getOrCreateInstance($('#editor')).show();
}
$('#editorForm').onsubmit = async (e) => {
  e.preventDefault();
  const b =
    e.target.querySelector('button[type="submit"]') ||
    e.target.querySelector('.btn-primary');
  b.disabled = true;
  try {
    await editorAction(e.target);
    bootstrap.Modal.getInstance($('#editor')).hide();
    toast('Saved successfully.');
    await render();
  } catch (e) {
    $('#editorError').textContent = e.message;
  } finally {
    b.disabled = false;
  }
};
async function upload(file, url) {
  if (!file) return;
  if (file.size > uploadLimitBytes)
    throw Error('File must be ' + (uploadLimitBytes / (1024 * 1024)) + ' MB or smaller.');
  const data = new FormData();
  data.append('file', file);
  await api(url, { method: 'POST', body: data });
  toast('PDF uploaded successfully.');
}
function bind() {
  document.querySelectorAll('[data-page]').forEach(
    (b) =>
      (b.onclick = () => {
        page = Number(b.dataset.page);
        render();
      }),
  );
  $('#create')?.addEventListener('click', editor);
  document.querySelectorAll('[data-action]').forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          if (b.dataset.action === 'deleteNotice') {
            if (!confirm('Delete this notice?')) return;
            await api('/notices/' + b.dataset.id, { method: 'DELETE' });
          } else
            await api('/events/' + b.dataset.id + '/register', {
              method: 'POST',
            });
          toast('Done.');
          await render();
        } catch (e) {
          toast(e.message);
        } finally {
          b.disabled = false;
        }
      }),
  );
  document.querySelectorAll('[data-status]').forEach(
    (s) =>
      (s.onchange = async () => {
        try {
          await api('/complaints/' + s.dataset.status, {
            method: 'PATCH',
            body: { status: s.value },
          });
          toast('Status updated.');
        } catch (e) {
          toast(e.message);
          render();
        }
      }),
  );
  document.querySelectorAll('[data-upload]').forEach(
    (i) =>
      (i.onchange = async () => {
        try {
          await upload(
            i.files[0],
            '/assignments/' + i.dataset.upload + '/submit',
          );
        } catch (e) {
          toast(e.message);
        } finally {
          i.value = '';
        }
      }),
  );
  $('#profileForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('/me', {
        method: 'PATCH',
        body: Object.fromEntries(new FormData(e.target)),
      });
      user = r.user;
      $('#userName').textContent = user.name;
      toast('Profile saved.');
    } catch (e) {
      toast(e.message);
    }
  });
  $('#resume')?.addEventListener('change', async (e) => {
    try {
      await upload(e.target.files[0], '/me/resume');
    } catch (e) {
      toast(e.message);
    } finally {
      e.target.value = '';
    }
  });
}
(async () => {
  try {
    const r = await api('/session');
    uploadLimitBytes = r.uploadLimitBytes ?? uploadLimitBytes;
    user = r.user;
    csrf = r.csrf;
    user ? showApp() : showAuth();
  } catch (e) {
    showAuth();
    $('#authError').textContent =
      'Unable to reach the server. Please refresh to retry.';
  }
})();
