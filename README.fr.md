# Life OS Community

**Un système de planification et de productivité personnel, local d'abord, qui s'adapte à tes contraintes réelles.**

[English](README.md) · [Installation](docs/INSTALL.md) · [Utilisation](docs/USAGE.md) · [Sécurité](SECURITY.md) · [Contribuer](CONTRIBUTING.md)

## Le problème
Les agendas et les listes de tâches supposent une journée plate et prévisible. Les vraies journées ont des horaires fixes, des trajets, un sommeil irrégulier, des repas et l'énergie dont tu disposes vraiment. Quand ça dérape, un planificateur classique te laisse une pile de retards et de culpabilité.

## Ce que fait le logiciel
Tu décris tes contraintes une fois (réveil, jours fixes, trajets, objectif de sommeil, repas, loisirs, objectifs hebdomadaires). Life OS construit une semaine réaliste autour, **se recalcule quand la réalité change** (« je suis fatigué », « mon train a 20 min de retard », « les cours finissent plus tôt ») et explique chaque décision. Tout tourne sur ta machine, dans un seul fichier SQLite.

## Fonctionnalités (toutes implémentées et testées, sauf mention)
- **Moteur de planification déterministe** : blocs fixes, trajets, sommeil, repas, détente protégée, tâches avec plafond quotidien, quotas hebdomadaires (études, business, finances, sport). Le sommeil n'est jamais sacrifié en silence : les obligations le *réduisent* et le conflit est signalé. Fuseau horaire et changements d'heure gérés.
- **Modes** : normal, allégé, récupération, urgence, journée libre, travail de nuit.
- **Changements rapides et texte libre** : fatigue, mauvaise nuit, voiture, retard de transport, fin de cours, imprévu, missions (y compris de nuit), coucher. Un interpréteur local comprend des phrases simples en français et en anglais (heures en 24 h) et pose une question plutôt que de deviner.
- **Créneaux fixés, ignorés, reportés, annulation** (30 derniers changements), historique « prévu / réalisé » figé.
- **Apprentissage des trajets** : après 3 trajets enregistrés par sens, la médiane des 5 derniers remplace la durée configurée.
- **Pages** : Aujourd'hui, Semaine, Objectifs, Business Lab (parcours de découverte), Études, Physique (séances, poids — aucun objectif imposé), Sommeil, Finances (revenus/dépenses/dettes/épargne, récurrents, démarches), Historique, Paramètres.
- **Notifications natives** sous Linux (`notify-send`), dédupliquées, regroupées après une veille.
- **Sauvegardes** : instantané SQLite quotidien (14 conservés), sauvegarde manuelle, export JSON, commande de restauration.
- **Mode démonstration** avec données clairement fictives, dossier et port séparés.
- Interface **anglais / français**. **Boîte IA** optionnelle (désactivée sans clé d'API).

Non implémenté : comptes, synchronisation, application mobile, cloud, multi-utilisateur, import/export de calendrier, notifications hors Linux.

## Démarrage rapide
Prérequis : **Node.js ≥ 22.23** (aucun `npm install` : zéro dépendance). Optionnel : `libnotify` (notifications), Chromium (fenêtre d'application ; sinon le navigateur par défaut).

```bash
git clone <ce dépôt> life-os-community && cd life-os-community
bin/life-os demo          # données fictives, http://127.0.0.1:47852 (Ctrl+C pour arrêter)
bin/life-os demo --open   # idem, et ouvre la fenêtre
bin/life-os run           # tes données, http://127.0.0.1:47851
bin/life-os open          # dans un autre terminal : ouvrir l'interface
```
Détails (service, sauvegarde, désinstallation) : [docs/INSTALL.md](docs/INSTALL.md).

## Architecture
```
src/engine/   logique de planification pure (sans E/S) : plan.ts, time.ts, interpret.ts, types.ts, tests
src/server/   API node:http sur 127.0.0.1, SQLite (node:sqlite, migrations par user_version), notifications, IA optionnelle, démo
ui/           modules ES natifs servis en statique ; i18n.js = couche anglaise
bin/life-os   lanceur (run, demo, backup, restore, service systemd utilisateur optionnel)
tests/        smoke (vrai serveur), E2E navigateur, balayage de couverture i18n
```
Aucun framework, aucun bundler, aucune dépendance d'exécution.

## Confidentialité
- Les données restent dans `~/.local/share/life-os-community` (SQLite `0600`, dossier `0700`). Aucune télémétrie, aucune requête externe, aucune ressource tierce.
- **Modèle mono-utilisateur, local, sans authentification.** Le serveur n'écoute que sur `127.0.0.1` et n'a aucun identifiant : tout programme lancé sous ton utilisateur peut lire et modifier tes données. N'expose pas le port (ni proxy inverse, ni tunnel, ni compte partagé).
- Seule fonction réseau : la boîte IA optionnelle (`ANTHROPIC_API_KEY`). **Uniquement quand tu y envoies un message**, partent vers `api.anthropic.com` (HTTPS) : (1) ton message (500 caractères max) ; (2) les échanges précédents de cette conversation IA (6 derniers, 600 caractères chacun) ; (3) la date et l'heure et ton planning d'**aujourd'hui et de demain** — pour chaque bloc : début, fin, titre et statut (prévu/fait/ignoré), sommeil exclu. Les titres peuvent contenir ce que tu as saisi (tâches, événements) et les noms d'école/salle de ton profil. Rien d'autre : ni réglages, ni finances, ni poids, ni sommeil, ni historique, ni autres jours ; la clé sert seulement à authentifier la requête. Sans la variable, rien n'est jamais envoyé.

## Sauvegarde
```bash
bin/life-os backup                 # instantané (serveur lancé)
bin/life-os export [fichier.json]  # export lisible
bin/life-os restore FICHIER.db     # application arrêtée ; validée d'abord (format, intégrité, schéma), base actuelle mise de côté, jamais supprimée
```

## Contribuer
Voir [CONTRIBUTING.md](CONTRIBUTING.md) (en anglais). Jamais de données personnelles, même dans les tests.

## État et plateformes testées
Vérifié : Linux, Node 22.23.5 / 26.8.2 / 26.13.1 / 26.14.0, Chromium. Non vérifié : macOS, Windows, autres navigateurs, Node 24.

## Licence
MIT — voir [LICENSE](LICENSE).
