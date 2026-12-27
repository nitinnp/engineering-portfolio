'use strict';

const element = id => document.getElementById(id);
const examples = {
  returns: ['How long do I have to return an item?', 'You have 60 days.', 'DOC-2', 'You have 30 days.', 'The reply cites the right source but doubles the return period.'],
  warranty: ['How long does the warranty last?', 'One year. No source cited.', 'DOC-3', 'The warranty lasts one year.', 'The answer is correct, but the source is missing.'],
  shipping: ['How long does shipping take?', 'Two days, according to DOC-1.', 'DOC-1', 'Shipping takes two days.', 'The answer and citation match the approved record.']
};

function selectSample(name) {
  const [question, answer, source, policy, reason] = examples[name];
  const pass = name === 'shipping';
  element('question').textContent = question;
  element('answer').textContent = answer;
  element('source').textContent = 'Approved source · ' + source;
  element('policy').textContent = policy;
  element('decision').textContent = pass ? 'Passes the checks' : 'Hold for review';
  element('decision').parentElement.classList.toggle('pass', pass);
  element('reason').textContent = reason;
  for (const button of element('scenarios').children) {
    button.setAttribute('aria-pressed', String(button.dataset.case === name));
  }
}

function node(tag, value, className) {
  const item = document.createElement(tag);
  item.textContent = value;
  if (className) item.className = className;
  return item;
}

function caseNotes(item) {
  const lines = item.files['README.md'].split('\n');
  const business = lines.find(line => line.startsWith('> ') && !line.startsWith('> **'));
  const metric = lines.find(line => line.startsWith('> **Pilot metric'));
  return {
    decision: business ? business.slice(2) : item.result,
    metric: metric ? metric.split(' · ').slice(1).join(' · ') : ''
  };
}

function openCase(project) {
  const notes = caseNotes(project);
  element('business-note').textContent = notes.decision;
  element('pilot-note').textContent = notes.metric ? 'Pilot metric · ' + notes.metric : '';
  const files = element('files');
  element('case-title').textContent = project.title;
  element('note').textContent = project.design;
  element('limit').textContent = project.limit;
  const illustration = element('illustration');
  illustration.replaceChildren();
  if (project.visual) {
    const details = document.createElement('details');
    const image = document.createElement('img');
    image.src = project.visual;
    image.alt = project.result;
    details.append(node('summary', 'View sample report'), image);
    illustration.append(details);
  }
  const names = Object.keys(project.files);
  // A walkthrough already has its controls directly under the video.
  const lab = element('case-lab');
  lab.replaceChildren();
  if (!films.some(item => item.folder === project.folder)) {
    window.demoLab.mount(lab, project.folder);
  }
  const exampleTest = names.filter(name => !name.startsWith('n8n/')).find(name => name !== project.entry &&
    /(?:^|[/.])tests?(?:[/. _-]|$)|(?:Test|Spec)\./i.test(name));
  const check = element('show-test');
  check.hidden = !exampleTest;
  check.onclick = () => {
    if (!exampleTest) return;
    files.value = exampleTest;
    files.onchange();
    files.focus();
  };
  files.replaceChildren(...names.map(name => new Option(name, name)));
  files.value = project.entry;
  files.onchange = () => {
    const path = [project.folder, files.value].join('/').split('/').map(encodeURIComponent).join('/');
    element('source-link').href = 'https://github.com/nitinnp/engineering-portfolio/blob/main/' + path;
    element('code').textContent = project.files[files.value];
    element('code').parentElement.scrollTo(0, 0);
  };
  files.onchange();
  element('reader').showModal();
  element('reader').scrollTop = 0;
}

function showProjects(category) {
  const entries = projects.filter(item => category === 'All' || item.category.includes(category));
  for (const button of element('filters').children) {
    button.setAttribute('aria-pressed', String(button.textContent === category));
  }
  element('results').textContent = entries.length + ' matching projects';
  element('list').replaceChildren(...entries.map(item => {
    const row = node('article', '', 'case');
    const intro = document.createElement('div');
    intro.append(node('h3', item.title), node('p', item.tools, 'stack'));
    const hasVideo = projects.some(view => view.folder === item.folder && view.film);
    const inspect = node('button', hasVideo ? 'View code' : 'Try scenario');
    inspect.setAttribute('aria-label', inspect.textContent + ' for ' + item.title);
    inspect.onclick = () => openCase(item);
    if (hasVideo) {
      const link = node('a', 'Watch and try');
      link.href = '#demo-' + item.folder;
      intro.append(link);
    }
    row.append(intro, node('p', item.result), inspect);
    return row;
  }));
}

for (const group of ['All', 'AI workflows', 'ML & MLOps', 'APIs', 'Mobile', 'Web3 & crypto', 'React & Angular', 'Salesforce & data']) {
  const filter = node('button', group);
  filter.onclick = () => showProjects(group);
  element('filters').append(filter);
}
for (const button of element('scenarios').children) {
  button.onclick = () => selectSample(button.dataset.case);
}
element('open-evaluator').onclick = () => openCase(projects.find(item => item.entry === 'evaluate.py'));
element('close').onclick = () => element('reader').close();
selectSample('returns');
showProjects('All');

const films = projects.filter(item => item.film).sort((a, b) => a.film.order - b.film.order);
const playlist = element('playlist');
const player = element('film');
const videoUrl = (item, extension) => {
  const file = item.folder + extension;
  return 'reels/' + file + '?v=' + reelVersions[file];
};
const overview = element('overview');
overview.poster = videoUrl({ folder: 'overview' }, '.jpg');
overview.src = videoUrl({ folder: 'overview' }, '.mp4');
overview.onplay = () => player.pause();
player.onplay = () => overview.pause();
const demoHash = item => '#demo-' + item.folder;

function selectFilm(item, startPlayback) {
  const { film } = item;
  player.pause();
  player.poster = videoUrl(item, '.jpg');
  player.src = videoUrl(item, '.mp4');
  element('film-title').textContent = film.title;
  element('film-caption').textContent = film.caption;
  element('film-tech').textContent = film.tech;
  element('film-link').href = player.src;
  element('film-link').download = item.folder + '.mp4';
  element('film-link').textContent = 'Save MP4';
  const notes = caseNotes(item);
  if (item.folder === 'ai-orchestration') {
    notes.decision = 'Can a support lead approve a correction without silently accepting an unsupported warranty?';
    notes.metric = 'Share of approved corrections that match the current policy at decision time.';
  }
  element('film-decision').textContent = notes.decision;
  element('film-metric').textContent = notes.metric;
  element('film-design').textContent = item.design;
  element('film-question').textContent = film.question;
  const appLinks = {
    'returns-assistant': ['returns/', 'Try the returns chatbot'],
    'mobile-booking': ['mobile/', 'Try the booking app'],
    'angular-release-planner': ['angular/', 'Try the release desk'],
    'answer-quality': ['react/', 'Try the review queue']
  };
  const app = appLinks[item.folder];
  const tryIt = element('film-try');
  tryIt.hidden = !app;
  if (app) [tryIt.href, tryIt.textContent] = app;
  window.demoLab.mount(element('interactive-lab'), item.folder);
  element('film-permalink').href = demoHash(item);
  element('inspect-film').onclick = () => { player.pause(); openCase(item); };
  element('film-status').textContent = 'Selected ' + film.title;
  for (const button of playlist.children) {
    button.setAttribute('aria-pressed', String(button.dataset.folder === item.folder));
  }
  if (startPlayback) {
    player.play().catch(() => {
      element('film-status').textContent = 'Press play or open the MP4 directly.';
    });
  }
}

function followDemoLink() {
  const selected = films.find(item => demoHash(item) === location.hash);
  if (!selected) return;
  selectFilm(selected, false);
  const active = playlist.querySelector('[aria-pressed="true"]');
  playlist.scrollTop = active.offsetTop - playlist.firstElementChild.offsetTop;
  element('demos').scrollIntoView({ block: 'start' });
}

for (const item of films) {
  const button = node('button', '');
  const preview = document.createElement('img');
  preview.loading = 'lazy';
  preview.width = 160;
  preview.height = 120;
  preview.alt = '';
  preview.src = videoUrl(item, '.jpg');
  const details = node('span', '');
  details.append(node('small', item.film.tech), node('strong', item.film.title));
  button.dataset.folder = item.folder;
  button.append(preview, details, node('small', item.film.seconds + 's'));
  button.onclick = () => {
    selectFilm(item, true);
    if (location.protocol === 'https:' || location.protocol === 'http:') {
      history.replaceState(null, '', demoHash(item));
    }
    if (player.getBoundingClientRect().top < -90) player.scrollIntoView({ block: 'start' });
  };
  playlist.append(button);
}
selectFilm(films[0], false);
window.addEventListener('hashchange', followDemoLink);
followDemoLink();
