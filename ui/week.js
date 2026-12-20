// Page « Semaine » : calendrier hebdomadaire à échelle horaire (blocs proportionnels, minuit géré, détail au clic).
import { S, reg } from './store.js';
import { itemActions } from './actions.js';
import { CAT, DAYS, ICON, MODES, addDays, api, dateField, dur, fmtD, goalBar, hm, html, longDate, mins, note } from './lib.js';

const PX = 48; // pixels par heure
const minOfDay = (iso, day, end) => (iso.slice(0, 10) === day ? Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16)) : end ? 1440 : 0);

/** Répartit les blocs qui se chevauchent côte à côte (conflits visibles plutôt que superposés). */
function lanes(blocks) {
  blocks.sort((a, b) => a.s - b.s || b.e - a.e);
  let cluster = [], end = -1;
  const flush = () => { const n = Math.max(0, ...cluster.map(b => b.lane + 1)); cluster.forEach(b => { b.lanes = n; }); cluster = []; };
  for (const b of blocks) {
    if (b.s >= end) { flush(); end = -1; }
    const used = new Set(cluster.filter(x => x.e > b.s).map(x => x.lane));
    b.lane = 0; while (used.has(b.lane)) b.lane++;
    cluster.push(b); end = Math.max(end, b.e);
  }
  flush(); return blocks;
}
export const weekItem = key => S.items.get(key);

export async function week() {
  const base = addDays(S.st.date, S.weekOffset * 7), w = await api('GET', `/week?date=${base}`), today = S.st.date, nowIso = S.st.now;
  S.week = w;
  const cols = w.days.map((d, n) => {
    const bl = d.items.filter(i => !i.overlay && i.cat !== 'prep' || i.key.includes(':shp')).map(i => {
      reg(i);
      return { i, s: minOfDay(i.start, d.date, false), e: minOfDay(i.end, d.date, true) };
    }).filter(b => b.e > b.s);
    return html`<div class="dcol ${d.date === today ? 'today' : ''}" style="height:${24 * PX}px">
      ${lanes(bl).map(b => html`<button class="blk ${b.i.cat} ${b.i.status}" data-act="sel" data-key="${b.i.key}" aria-label="${b.i.title}, ${hm(b.i.start)} à ${hm(b.i.end)}" style="top:${(b.s / 60) * PX}px;height:${Math.max(16, ((b.e - b.s) / 60) * PX - 2)}px;left:calc(${(b.lane / b.lanes) * 100}% + 2px);width:calc(${100 / b.lanes}% - 4px)"><span class="bt">${b.i.title}</span><span class="bh">${hm(b.i.start)}–${hm(b.i.end)}</span></button>`)}
      ${d.date === today ? html`<div class="nowmark" style="top:${(minOfDay(nowIso, today, false) / 60) * PX}px"></div>` : ''}</div>`;
  });
  return html`<h1>Semaine du ${fmtD(w.week_start)}</h1>
  <div class="row bar2"><button data-act="wk" data-n="-1" aria-label="Semaine précédente">←</button><button data-act="wk" data-n="0">Cette semaine</button><button data-act="wk" data-n="1" aria-label="Semaine suivante">→</button>
    <form class="row" data-form="goto">${dateField('date', base, '', true)}<button class="sm">Afficher</button></form>
    <span class="legend">${['study', 'business', 'sport', 'finance', 'leisure', 'school', 'work', 'meal', 'transit', 'sleep'].map(c => html`<span class="lg ${c}"><i></i>${CAT[c]}</span>`)}</span></div>
  ${w.calibration ? note('Semaine de calibration : objectifs informatifs, aucun retard compté.') : ''}
  <div class="calwrap"><div class="calhead"><div class="gut"></div>${w.days.map((d, n) => html`<div class="dh ${d.date === today ? 'today' : ''}"><b>${DAYS[n].slice(0, 3)}. ${d.date.slice(8)}</b><span class="pill mode-${d.mode}">${MODES[d.mode]}</span>${d.conflicts.length ? html`<span class="pill bad">${d.conflicts.length} conflit(s)</span>` : ''}</div>`)}</div>
    <div class="calscroll" id="calscroll"><div class="calbody"><div class="gut">${Array.from({ length: 24 }, (_, h) => html`<div class="hr" style="top:${h * PX}px">${String(h).padStart(2, '0')}:00</div>`)}</div>${cols}</div></div></div>
  <div id="drawer" class="card drawer" hidden></div>
  <div class="card" style="margin-top:16px"><h2>Objectifs de la semaine</h2><div class="grid g2">${goalBar('study', w.goals.study, true)}${goalBar('business', w.goals.business, true)}${goalBar('finance', w.goals.finance, true)}${goalBar('sport', w.goals.sport, false)}</div>${w.notes.map(n => note(n))}</div>`;
}

/** Après rendu : défilement vers les horaires pertinents (maintenant, sinon 07:00) + détail d'une activité. */
export function afterWeek() {
  const sc = document.getElementById('calscroll'); if (!sc) return;
  const cur = S.weekOffset === 0 ? Number(S.st.now.slice(11, 13)) * 60 + Number(S.st.now.slice(14, 16)) : 7 * 60;
  sc.scrollTop = Math.max(0, (cur / 60 - 1.5) * PX);
}
export function selectBlock(key) {
  const i = S.items.get(key), dr = document.getElementById('drawer'); if (!i || !dr) return;
  const why = S.week?.days.flatMap(d => d.conflicts).filter(c => c.keys.includes(i.key)).map(c => c.text) ?? [];
  dr.hidden = false;
  dr.innerHTML = html`<div class="row between"><h2>${ICON[i.cat] ?? ''} ${i.title}</h2><button class="sm ghost" data-act="closedrawer" aria-label="Fermer">✕</button></div>
    <div><b>${longDate(i.start.slice(0, 10))}</b> · ${hm(i.start)} → ${hm(i.end)} (${dur(mins(i.start, i.end))})${i.end.slice(0, 10) !== i.start.slice(0, 10) ? ` · se termine le ${fmtD(i.end.slice(0, 10))}` : ''}</div>
    <div class="dim small">${CAT[i.cat]}${i.fixed && !i.pin ? ' · obligation fixe (jamais déplacée par le moteur)' : ''} · ${{ done: 'réalisé', skipped: 'ignoré', past: 'passé', active: 'en cours', planned: 'prévu' }[i.status]}</div>
    ${i.why ? html`<p>${i.why}</p>` : ''}${why.map(t => note(t, 'bad'))}<div class="acts">${itemActions(i)}</div>`.s;
  dr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
