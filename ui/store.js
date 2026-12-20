// État partagé de l'interface (une seule source : le serveur ; ceci n'est qu'un cache d'affichage).
export const S = { st: null, items: new Map(), reply: null, pending: null, refresh: async () => {}, weekOffset: 0 };
export const reg = i => { S.items.set(i.key, i); return i; };
