// Page tests: template engine, theme-check, view models against the contract, prompt copies. Run: node test/page.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '..');
const Tpl = require(path.join(root, 'web/template.js'));
const { checkTheme } = require(path.join(root, 'theme-check.js'));
const contract = require(path.join(root, 'web/contract.json'));
let n = 0;
function t(name, fn) { try { fn(); n++; console.log('ok   ' + name); } catch (e) { console.error('FAIL ' + name + '\n' + e.stack); process.exitCode = 1; } }
const r = (src, data, env) => Tpl.render(Tpl.parse(src), data, env || { parts: {}, widgets: {} });

t('escapes values', () => assert.strictEqual(r('{{x}}', { x: '<b>"&' }), '&lt;b&gt;&quot;&amp;'));
t('false renders empty, 0 renders 0', () => assert.strictEqual(r('[{{a}}][{{b}}]', { a: false, b: 0 }), '[][0]'));
t('nested and this', () => assert.strictEqual(r('{{a.b}} {{#each l}}{{this}},{{/each}}', { a: { b: 'x' }, l: [1, 2] }), 'x 1,2,'));
t('each else', () => assert.strictEqual(r('{{#each l}}x{{else}}none{{/each}}', { l: [] }), 'none'));
t('if / else / negation', () => assert.strictEqual(r('{{#if a}}A{{else}}B{{/if}}{{#if !a}}C{{/if}}', { a: 0 }), 'BC'));
t('with', () => assert.strictEqual(r('{{#with o}}{{k}}{{/with}}', { o: { k: 'v' } }), 'v'));
t('parent scope fallback in each', () => assert.strictEqual(r('{{#each l}}{{p}}{{this}}{{/each}}', { p: '-', l: ['a', 'b'] }), '-a-b'));
t('partial', () => assert.strictEqual(r('{{#each l}}{{> item}}{{/each}}', { l: [{ n: 1 }, { n: 2 }] }, { parts: { item: Tpl.parse('<i>{{n}}</i>') }, widgets: {} }), '<i>1</i><i>2</i>'));
t('widget receives scope', () => assert.strictEqual(r('{{widget "w"}}', { k: 5 }, { parts: {}, widgets: { w: s => '<u>' + s.k + '</u>' } }), '<u>5</u>'));
t('data cannot inject markup', () => assert.ok(!/<script/.test(r('<p>{{x}}</p>', { x: '<script>alert(1)</script>' }))));
t('sanitize strips script, on*, javascript:', () => {
  const s = Tpl.sanitize('<div onclick="x()" class="a"><script>x()</script><a href="javascript:alert(1)">y</a><iframe src="//e"></iframe></div>');
  assert.ok(!/script|onclick|javascript:|iframe/i.test(s), s);
  assert.ok(/class="a"/.test(s));
});
t('issues flags script, handlers and remote urls', () => {
  const i = Tpl.issues('<script>1</script><b onmouseover="1"></b><img src="https://x.invalid/a.png">').join(' ');
  assert.ok(/script/i.test(i) && /on/i.test(i) && /remote|http/i.test(i), i);
});

const themes = fs.readdirSync(path.join(root, 'themes')).filter(d => !d.startsWith('_'));
['neon', 'daylight', 'high-contrast', 'glass', 'bridge'].forEach(id => t('theme ' + id + ' passes theme-check with no warnings', () => {
  assert.ok(themes.includes(id));
  const c = checkTheme(path.join(root, 'themes', id));
  assert.deepStrictEqual(c.errors, [], c.errors.join('\n'));
  assert.deepStrictEqual(c.warnings, [], c.warnings.join('\n'));
}));

function tmpTheme(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aotheme-'));
  for (const [f, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), v); }
  return d;
}
const good = { name: 'T', author: 'a', version: 1, contract: 1, mode: 'dark', extends: 'neon' };
t('bad: script in template is an error', () => {
  const d = tmpTheme({ 'theme.json': JSON.stringify({ ...good, templates: ['kpi'] }), 'templates/kpi.html': '<script>x</script>{{value}}' });
  assert.ok(checkTheme(d).errors.length);
});
t('bad: unknown field is an error', () => {
  const d = tmpTheme({ 'theme.json': JSON.stringify({ ...good, templates: ['kpi'] }), 'templates/kpi.html': '{{nonsense}}' });
  assert.ok(checkTheme(d).errors.length);
});
t('warn: missing keep widget', () => {
  const d = tmpTheme({ 'theme.json': JSON.stringify({ ...good, templates: ['agentCard'] }), 'templates/agentCard.html': '<div data-act="drawer" data-sid="{{sid}}" data-who="{{name}}">{{name}}</div>' });
  assert.ok(checkTheme(d).warnings.some(w => /widget/.test(w)));
});
t('bad: .js file is an error', () => {
  const d = tmpTheme({ 'theme.json': JSON.stringify(good), 'evil.js': 'x' });
  assert.ok(checkTheme(d).errors.length);
});
t('bad: remote url in css is an error', () => {
  const d = tmpTheme({ 'theme.json': JSON.stringify(good), 'theme.css': 'a{background:url(https://x.invalid/a.png)}' });
  assert.ok(checkTheme(d).errors.length);
});
t('warn: low contrast text', () => {
  const d = tmpTheme({ 'theme.json': JSON.stringify({ ...good, colors: { bg: '#000000', text: '#111111' } }) });
  const c = checkTheme(d);
  assert.ok(c.warnings.length || c.errors.length);
});
t('warn: alike state colours', () => {
  const d = tmpTheme({ 'theme.json': JSON.stringify({ ...good, colors: { ask: '#C00000', fail: '#C80000' } }) });
  assert.ok(checkTheme(d).warnings.some(w => /alike|look/i.test(w)));
});
t('warn: contract mismatch', () => {
  const d = tmpTheme({ 'theme.json': JSON.stringify({ ...good, contract: 99 }) });
  const c = checkTheme(d);
  assert.ok(c.tags.includes('contract-mismatch'));
});

t('view models only use fields listed in the contract', () => {
  global.self = global; global.Tpl = Tpl;
  require(path.join(root, 'web/vm.js'));
  require(path.join(root, 'web/timeline.js'));
  const VM = global.VM;
  const Sample = require(path.join(root, 'web/sample.js'));
  const smp = Sample.build(Date.now());
  const c = { S: smp.snapshot, glyphs: {}, now: smp.snapshot.now, settings: { muted: {} }, details: smp.details, view: { mode: {}, range: {}, fold: {}, muted: {}, open: {} }, seen: {}, alertsBy: {}, cfg: smp.snapshot.cfg, linked: true, quiet: 45 };
  const sess = VM.session(c, smp.snapshot.sessions[0]);
  const allowed = new Set(contract.schemas.session.fields);
  const extra = Object.keys(sess).filter(k => !allowed.has(k) && !contract.internalFields.includes(k));
  assert.deepStrictEqual(extra, [], 'session view model has fields not in contract: ' + extra);
});

t('prompt copies match the spec text', () => {
  const a = fs.readFileSync(path.join(root, 'web/theme-prompt.md'), 'utf8').trim();
  const b = fs.readFileSync(path.join(root, 'THEME-PROMPT.md'), 'utf8');
  assert.ok(b.includes(a), 'THEME-PROMPT.md must contain web/theme-prompt.md');
  // The spec is a local planning file kept out of git (.gitignore), so a fresh clone or CI has no copy.
  const specPath = path.join(root, 'Agent Ops Feature Spec v2.md');
  if (!fs.existsSync(specPath)) { console.log('     (spec file not present, spec comparison not run)'); return; }
  const spec = fs.readFileSync(specPath, 'utf8');
  assert.ok(spec.includes(a), 'prompt must match the spec block exactly');
});

console.log('\n' + n + ' passed' + (process.exitCode ? ', some FAILED' : ''));
