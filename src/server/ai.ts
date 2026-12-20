// Traduit une phrase libre en actions que le moteur connaît déjà. Ne modifie jamais rien : le serveur valide, l'utilisateur confirme.
const URL_API = 'https://api.anthropic.com/v1/messages';
const MODEL = process.env.LIFEOS_AI_MODEL ?? 'claude-sonnet-5-5';
const TIMEOUT_MS = 25_000;

export interface Proposal { reply: string; actions: Record<string, unknown>[] }
const TYPES = ['school_end', 'shift_add', 'shift_cancel', 'car', 'fatigue', 'bad_sleep', 'transit_delay', 'bed', 'event_add', 'mode'];
const MODES = ['normal', 'lightened', 'recovery', 'emergency', 'free', 'night'];

const SYSTEM = `Tu es l'assistant d'un planning personnel (horaires fixes, missions ou gardes, sport, études). L'utilisateur t'écrit librement un imprévu ou un souci du jour. Tu réponds UNIQUEMENT en appelant l'outil "propose".
Tu ne modifies pas le planning toi-même : tu proposes des actions que le moteur appliquera après confirmation. Formats : date YYYY-MM-DD, heure HH:MM (24 h), date-heure YYYY-MM-DDTHH:MM, heure locale.
Actions disponibles :
- school_end {date,time} : les cours finissent à cette heure
- shift_add {start,end,travel_min?} : mission de travail ; shift_cancel {date} : mission annulée
- car {date,value} : voiture dispo (true) ou non (false)
- fatigue {date} : fatigué ; bad_sleep {date} : mal dormi
- transit_delay {minutes,leg?} : retard de transport (leg: out aller, back retour)
- bed {date,time} : heure de coucher voulue ; date = jour du SOIR où la nuit commence (entre 00:00 et 06:00, « cette nuit » = la veille de la date du jour)
- event_add {title,start,end} : bloque un créneau (imprévu, rendez-vous, panne…) que le planning contourne
- mode {date,mode} : mode du jour parmi ${MODES.join(', ')}
Règles : réponds dans la langue du message de l'utilisateur (français ou anglais). Si une conversation précédente est fournie, le nouveau message en est la suite (réponse à ta question, précision, correction) : utilise-la. N'invente aucun horaire ni durée. Si une information indispensable manque ou si c'est ambigu, ne propose aucune action et pose UNE question courte dans "reply". Si le message ne demande rien de planifiable (simple remarque), réponds brièvement sans action. Un imprévu qui occupe du temps = event_add ; si l'utilisateur dit seulement « maintenant pour X minutes/heures », pars de l'heure actuelle. Fatigue ou mauvaise nuit : ajoute fatigue/bad_sleep, et un mode adapté seulement si c'est clairement justifié. 5 actions maximum. "reply" : une ou deux phrases en français, tutoiement, qui disent ce que tu vas changer.`;

/** Un tour de la conversation en cours (l'API Anthropic est sans état : on rejoue l'historique à chaque appel). */
export interface Turn { role: 'user' | 'assistant'; text: string }
export const MAX_TURNS = 6;
const convo = (h: Turn[]) => h.length ? `Conversation en cours (du plus ancien au plus récent) :\n${h.map(t => `${t.role === 'user' ? 'Utilisateur' : 'Assistant'} : ${t.text}`).join('\n')}\n\n` : '';

const TOOL = {
  name: 'propose',
  description: 'Propose les actions de planning et explique-les à l\'utilisateur.',
  input_schema: {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'Message court, dans la langue de l\'utilisateur, affiché à l\'utilisateur.' },
      actions: {
        type: 'array', maxItems: 5,
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: TYPES },
            date: { type: 'string' }, time: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
            travel_min: { type: 'integer' }, value: { type: 'boolean' }, minutes: { type: 'integer' },
            leg: { type: 'string', enum: ['out', 'back'] }, title: { type: 'string' }, mode: { type: 'string', enum: MODES },
          },
          required: ['type'],
        },
      },
    },
    required: ['reply', 'actions'],
  },
};

/** Normalise la sortie du modèle (API) : champs vides retirés, 5 actions max. */
function toProposal(input: { reply?: unknown; actions?: unknown } | undefined): Proposal {
  if (!input || typeof input.reply !== 'string' || !Array.isArray(input.actions)) throw new Error('réponse IA inexploitable');
  const actions = input.actions.slice(0, 5).map(a => Object.fromEntries(Object.entries(a as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && v !== '')));
  return { reply: input.reply.slice(0, 500), actions };
}

/** Optional feature: only called when ANTHROPIC_API_KEY is set. The plan context and the message are sent to the Anthropic API. */
export const proposeActions = (text: string, context: string, key: string, history: Turn[] = []): Promise<Proposal> => proposeViaApi(text, context, key, fetch, history);

export async function proposeViaApi(text: string, context: string, key: string, fetchFn: typeof fetch = fetch, history: Turn[] = []): Promise<Proposal> {
  const res = await fetchFn(URL_API, {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, max_tokens: 1024, system: SYSTEM,
      tools: [TOOL], tool_choice: { type: 'tool', name: 'propose' },
      messages: [{ role: 'user', content: `${context}\n\n${convo(history)}Message de l'utilisateur :\n${text}` }],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`API IA HTTP ${res.status}`);
  const data = await res.json() as { content?: { type: string; input?: { reply?: unknown; actions?: unknown } }[] };
  return toProposal(data.content?.find(b => b.type === 'tool_use')?.input);
}
