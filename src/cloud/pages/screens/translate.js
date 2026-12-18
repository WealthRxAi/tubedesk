// Translated titles and descriptions. The creator (or their AI app) writes the translation; TubeDesk shows it next
// to what YouTube has now, sends it only after a yes, and can take it off again.
import { answerTranslate, mostWatched } from '../answers.js';
import { h, fill, api, state, view, enc, notice, problem, busy, loading, setTitle } from '../ui.js';

const LANGS = [['es', 'Spanish'], ['pt-BR', 'Portuguese (Brazil)'], ['hi', 'Hindi'], ['fr', 'French'], ['de', 'German'], ['id', 'Indonesian'], ['ar', 'Arabic'], ['ja', 'Japanese'], ['ko', 'Korean'], ['it', 'Italian'], ['ru', 'Russian'], ['tr', 'Turkish'], ['vi', 'Vietnamese'], ['zh-Hans', 'Chinese (Simplified)'], ['en', 'English']];

export default async function showTranslate() {
  setTitle('Translate titles');
  fill(view, loading());
  const paid = state.me.account.plan !== 'free';
  const vids = await api(`/api/channels/${enc(state.channelId)}/videos?limit=60&sort=published_at&dir=desc`);
  const videos = (vids.videos || []).filter(v => !v.is_live);
  const pick = h('select', { 'aria-label': 'Video to translate' }, videos.map(v => h('option', { value: v.id }, v.title)));
  const lang = h('select', { 'aria-label': 'Language of the translation' }, LANGS.map(([code, name]) => h('option', { value: code }, `${name} (${code})`)));
  const title = h('input', { type: 'text', maxlength: '100', 'aria-label': 'Translated title' });
  const desc = h('textarea', { 'aria-label': 'Translated description', maxlength: '5000' });
  const count = h('div', { class: 'count' });
  const original = h('div', { class: 'diff' });
  const out = h('div', {});
  const tick = () => { count.textContent = `${title.value.length} of 100 characters`; };
  title.addEventListener('input', tick); tick();
  const showOriginal = () => { const v = videos.find(x => x.id === pick.value); fill(original, h('div', { class: 'count' }, 'The original title'), v ? v.title : ''); fill(out); };
  pick.addEventListener('change', showOriginal);
  if (videos.length) pick.value = mostWatched(videos).id; // the sentence on top names this one
  const side = v => (v ? h('div', {}, h('strong', {}, v.title), v.description ? h('div', { class: 'pre' }, v.description.slice(0, 600)) : null) : '(no translation yet)');

  const previewBtn = h('button', { class: 'button', type: 'submit' }, 'Preview the translation');
  const form = h('form', { class: 'editor', onsubmit: busy(previewBtn, async () => {
    if (!title.value.trim()) return fill(out, notice('Type the translated title first.', 'warn'));
    try {
      const p = await api('/api/bulk/preview', { method: 'POST', body: { channelId: state.channelId, videoIds: [pick.value], ops: [{ field: 'localizations', action: 'set', lang: lang.value, title: title.value.trim(), description: desc.value.trim() }] } });
      const item = p.items?.[0];
      if (!item) return fill(out, notice('YouTube already has exactly this translation, so there is nothing to change.'));
      const key = Object.keys(item.after.localizations)[0];
      const applyBtn = h('button', { class: 'button small', type: 'button' }, 'Put it on YouTube');
      applyBtn.addEventListener('click', busy(applyBtn, async () => {
        try {
          const r = await api(`/api/bulk/${enc(p.batchId)}/apply`, { method: 'POST', body: {} });
          if (!r.applied) return fill(out, notice(`Nothing was changed: ${r.results?.[0]?.skipped || r.results?.[0]?.error || 'YouTube did not accept it'}.`, 'warn'));
          const undo = h('button', { class: 'button small quiet', type: 'button' }, 'Undo');
          undo.addEventListener('click', busy(undo, async () => {
            try { const u = await api(`/api/bulk/${enc(p.batchId)}/undo`, { method: 'POST', body: {} }); fill(out, u.applied ? notice('Put back the way it was.', 'good') : notice(`Not undone: ${u.results?.[0]?.skipped || 'it was changed on YouTube since'}.`, 'warn')); }
            catch (e) { fill(out, problem(e)); }
          }));
          fill(out, notice(`Viewers whose YouTube is set to this language now see the translated title and description.`, 'good', undo));
        } catch (e) { out.querySelector('.notice.warn, .notice.bad')?.remove(); out.append(problem(e)); }
      }));
      fill(out,
        h('div', { class: 'diff' }, h('div', { class: 'count' }, `On YouTube now (${key})`), h('del', {}, side(item.before.localizations[key])), h('div', { class: 'count', style: 'margin-top:10px' }, 'After'), h('ins', {}, side(item.after.localizations[key]))),
        item.notes?.length ? notice(item.notes.join(' ')) : null,
        item.problems?.length ? notice(`This cannot be sent yet: ${item.problems.join('; ')}.`, 'warn') : h('div', { class: 'acts' }, applyBtn, h('span', { class: 'count' }, 'Nothing changes until you press this. You can undo it afterwards.')));
    } catch (e) { fill(out, problem(e)); }
  }) },
    h('label', { class: 'field' }, 'Video', pick), original,
    h('label', { class: 'field' }, 'Language', lang),
    h('label', { class: 'field' }, 'Translated title', title), count,
    h('label', { class: 'field' }, 'Translated description (optional)', desc),
    h('div', { class: 'acts' }, previewBtn), out);

  fill(view, h('section', { class: 'view translate' },
    h('h2', {}, 'Translate titles and descriptions'),
    h('p', { class: 'headline answer' }, answerTranslate({ videos })),
    h('p', { class: 'sub' }, 'Add a title and description in another language. YouTube shows them to viewers who use that language; everyone else keeps seeing the original.'),
    h('p', { class: 'sub' }, 'TubeDesk does not translate for you. Type or paste the translation here, or connect ChatGPT or Claude and ask it to translate your videos: it prepares the same preview for you to approve.'),
    paid ? null : notice('You can preview on any plan. Putting a translation on YouTube comes with the Creator plan.', 'warn', h('a', { class: 'button small', href: '#/plan' }, 'See plans')),
    videos.length ? form : notice('This channel has no videos yet.'),
    h('p', { class: 'sub', style: 'margin-top:18px' }, h('a', { href: '#/changes' }, 'See every change TubeDesk has made'), ' · ', h('a', { href: '#/apps' }, 'Connect your AI')),
  ));
  showOriginal();
}
