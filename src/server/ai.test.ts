import test from 'node:test';
import assert from 'node:assert/strict';
import { proposeViaApi } from './ai.ts';

const fake = (input: unknown, ok = true) => (async () => ({ ok, status: ok ? 200 : 500, json: async () => ({ content: [{ type: 'tool_use', input }] }) })) as unknown as typeof fetch;

test('IA : champs vides retirés, 5 actions max', async () => {
  const p = await proposeViaApi('x', 'ctx', 'k', fake({ reply: 'ok', actions: [{ type: 'fatigue', date: '2026-12-10', time: '', value: null }, ...Array(9).fill({ type: 'fatigue', date: '2026-12-10' })] }));
  assert.equal(p.actions.length, 5);
  assert.deepEqual(p.actions[0], { type: 'fatigue', date: '2026-12-10' });
});
test('IA : erreur HTTP ou réponse sans outil → exception', async () => {
  await assert.rejects(proposeViaApi('x', 'c', 'k', fake({}, false)));
  await assert.rejects(proposeViaApi('x', 'c', 'k', fake({ reply: 1 })));
});

test('historique : rejoué dans le prompt de l\'API', async () => {
  const hist = [{ role: 'user' as const, text: 'je me couche à 3h' }, { role: 'assistant' as const, text: 'Quelle nuit ?' }];
  let body = '';
  await proposeViaApi('cette nuit', 'ctx', 'k', (async (_u: unknown, i: { body: string }) => { body = i.body; return { ok: true, json: async () => ({ content: [{ type: 'tool_use', input: { reply: 'ok', actions: [] } }] }) }; }) as never, hist);
  assert.match(JSON.parse(body).messages[0].content, /Utilisateur : je me couche à 3h\nAssistant : Quelle nuit \?\n\nMessage de l'utilisateur :\ncette nuit/);
});
