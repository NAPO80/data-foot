# Data Foot

Application web **locale** d'analyse de matchs de foot (usage personnel). Budget 0 EUR : uniquement des sources gratuites, aucune dépendance npm.

> Outil d'analyse, aucun gain garanti. Les probabilités viennent d'un modèle simple (Poisson) qui ignore blessures, compositions, motivation, météo, etc.

## Installation

Prérequis : Node.js 18 ou plus récent.

```bash
cd data-foot
npm install          # aucune dépendance à installer, commande facultative
npm run update       # télécharge et met en cache les données (1 à 2 minutes)
npm start            # http://localhost:5393
```

Le bouton « Mettre à jour les données » de la page *Données* fait la même chose que `npm run update`. Le serveur n'écoute que sur `127.0.0.1`.

Clé et port : copier `env.example` en `.env` (`cp env.example .env`). Le fichier `.env` est ignoré par Git.

```
FOOTBALL_DATA_ORG_KEY=      # optionnel
PORT=5393                   # optionnel
```

> Note : le modèle de fichier s'appelle `env.example` (et non `.env.example`) car la création de `.env.*` était bloquée dans l'environnement de développement. Vous pouvez le renommer.

## Clé gratuite football-data.org (optionnelle)

À faire par vous-même :
1. Aller sur https://www.football-data.org/client/register et créer un compte gratuit.
2. Récupérer le jeton (token) reçu par e-mail.
3. Le coller dans `.env` : `FOOTBALL_DATA_ORG_KEY=votre_jeton`.
4. Relancer une mise à jour.

Avec la clé : calendrier à venir de la Ligue des champions (déjà couvert par ESPN sans clé) et des ligues PL, Championship, Liga, Serie A, Bundesliga, Ligue 1 (limite gratuite : 10 requêtes par minute, l'app espace les appels). Sans clé, tout fonctionne (le calendrier de la Ligue des champions vient alors d'ESPN).

## Ce que fait l'app

- **Matchs** : à venir et récents, filtres par compétition, équipe, présence de cotes.
- **Équipe** : forme (5 derniers), stats domicile/extérieur, buts marqués/encaissés, % over 2,5, % BTTS, corners, cartons, Elo.
- **Match** : probabilités 1N2, over/under 2,5, BTTS, scores les plus probables, cotes « justes » (1/proba), face-à-face, comparaison des équipes.
- **Séries** : matchs consécutifs sans but en 1re mi-temps, sans +1,5, sans BTTS, avec +2,5, avec BTTS, victoires, sans défaite (championnats, 2 saisons chargées), avec le prochain match.
- **Évènements** : matchs à venir classés par probabilité de +0,5 but MT, +1,5, +2,5 ou BTTS (fréquence domicile de l'hôte et extérieur de l'invité, saison en cours, effectifs affichés) à côté de la proba du modèle.
- **Mi-temps** (page match) : 1N2 MT, buts attendus MT, +0,5 MT, par Poisson avec λ MT = λ du match x part des buts marqués en 1re mi-temps (mesurée sur les données HTHG/HTAG de la compétition). Stats de la compétition sous la prédiction.
- **Profilage de cotes** (page match, sous les cotes) : retrouve les matchs terminés dont les cotes moyennes domicile et extérieur étaient à ±4/7/10/15 % (même championnat par défaut, ou tous), puis compare proba implicite (sans marge), fréquence réelle, écart et ROI historique (profit moyen par unité misée, avec intervalle de confiance à 95 %) pour 1, N, 2, +2,5, -2,5, et liste les 10 derniers matchs comparables. Sous 30 matchs, l'app propose d'élargir sans le faire seule. La page Value bets affiche aussi ce ROI historique. Un ROI passé positif ne garantit rien.
- **Algorithmes** : vos règles de pari (marché, championnats, conditions combinées en ET : proba du modèle, cote, marge, proba empirique « Évènements », ROI historique du profilage de cotes et son n, écart de points ou de classement, séries, fiabilité). Trois exemples inactifs sont fournis. Chaque algorithme a trois onglets : correspondances à venir (avec bouton « + pari » vers la bankroll active), backtest et suivi réel.
  - *Backtest walk-forward* : pour chaque match passé, le modèle de Poisson (reconstruit par championnat et par date), les parts de buts MT, les séries, les fréquences, le profilage de cotes, le classement et la fiabilité n'utilisent que les matchs de date strictement antérieure (pas le jour même, pas le résultat du match). Au moins 60 matchs du championnat sont requis avant un match ; sur les 2 saisons chargées, les premières journées de la plus ancienne ne sont donc pas jouées. Mise fixe de 1 unité aux cotes moyennes historiques du CSV ; ROI, intervalle de confiance, drawdown maximum, courbe cumulée, détail par championnat et par mois. Résultats mis en cache par (règle, version des données). Résultats passés ≠ résultats futurs.
  - Les marchés +1,5, BTTS et +0,5 MT n'ont pas de cotes dans les CSV : le backtest donne alors le nombre de paris et le taux de réussite, sans profit ni ROI (saisissez la cote à la main pour un pari réel).
  - *Suivi réel* : les correspondances des algorithmes actifs sont enregistrées (cote et proba figées) au chargement des correspondances et après chaque mise à jour, puis réglées gagné/perdu quand le match est terminé (remboursé si le match disparaît des données plus de 7 jours). Stockage : `data/algos.json`. Limité aux 10 championnats.
- **Fiabilité** : badge « fiable (≥10 matchs) » ou « peu de données » selon le plus petit nombre de matchs analysés des deux équipes.
- **Value bets** : compare la probabilité du modèle aux cotes moyennes des bookmakers et affiche la marge (`proba x cote - 1`).
- **Mes paris** : plusieurs bankrolls (créer, renommer, supprimer, choisir l'active), chaque pari rattaché à une bankroll ; ajout, marqué gagné/perdu/remboursé, bankroll, ROI, taux de réussite. Stocké dans `data/bets.json`.

### Modèle

Poisson avec forces d'attaque et de défense domicile/extérieur relatives à la moyenne de la ligue, pondérées par la récence (demi-vie 240 jours) et ramenées vers la moyenne pour les petits échantillons. L'avantage du terrain est intégré via les moyennes de buts domicile/extérieur de la ligue. Pour les coupes d'Europe : moyenne géométrique entre un modèle Elo (ClubElo) et les forces nationales des clubs. Sans Elo, l'estimation n'est pas ajustée entre ligues et un avertissement s'affiche.

## Sources

| Source | Usage | Remarque |
|---|---|---|
| football-data.co.uk (CSV) | Résultats, tirs, corners, cartons, cotes de 15 championnats (E0, E1, SP1, SP2, I1, I2, D1, D2, F1, F2, P1, N1, B1, T1, SC0), saison en cours et précédente, plus `fixtures.csv` (matchs à venir avec cotes) | Sans compte |
| ClubElo `api.clubelo.com` | Elo des clubs européens | Sans compte. Si indisponible : Elo interne approximatif par ligue |
| openfootball (GitHub, `europe-champions-league`) | Résultats de la Ligue des champions | Sans compte |
| ESPN (API publique non officielle, `site.api.espn.com`) | Europa League, Conference League et Ligue des champions : résultats et calendrier, saison en cours (du 1er juillet à aujourd'hui + 14 jours, jours mardi à jeudi, un appel par jour et par compétition) | Sans clé ni compte. Cache par jour : un jour passé entièrement terminé n'est plus retéléchargé |
| football-data.org v4 | Calendrier à venir (si clé) | Optionnel |

Les noms d'équipes sont rapprochés entre sources par une table d'alias (`lib/aliases.js`). Un club absent de la table peut apparaître en double ; ajoutez une ligne dans la table.

## Limites

- **Europa League, Conference League, Ligue des champions (saison en cours)** : proviennent de l'API ESPN, non officielle et non documentée. Elle peut changer, être limitée ou disparaître sans préavis ; les échecs sont tolérés (l'ancien cache est conservé). Seule une date unique est acceptée par requête, d'où l'import jour par jour. Pas de stats détaillées (corners, cartons, cotes) pour ces matchs. Les matchs à élimination directe prolongés sont enregistrés avec le score ESPN, tirs au but non pris en compte.
- Pour ces coupes, l'estimation combine l'Elo (ClubElo) et les stats nationales ; pour un club sans championnat chargé (hors des 10 ligues), repli sur ses résultats dans la compétition (échantillon réduit, avertissement affiché). Sans Elo, pas d'ajustement entre ligues.
- Les résultats de la Ligue des champions 2025-26 viennent d'openfootball ; le dépôt n'a pas de fichiers Europa/Conference récents.
- Les cotes à venir ne couvrent que la semaine qui suit, pour les championnats de `fixtures.csv`. Pas de cotes BTTS.
- Corners et cartons : disponibles uniquement pour les matchs de championnat (CSV).
- Mi-temps : données seulement pour les 10 championnats (CSV) ; pour les coupes d'Europe, la part de buts en 1re mi-temps est empruntée aux championnats.
- Profilage de cotes : limité aux matchs de championnat des deux saisons chargées ayant des cotes (CSV) ; les échantillons de moins de 30 matchs donnent des résultats très incertains.
- Face-à-face limité aux deux saisons chargées.
- Une marge positive peut venir d'une erreur du modèle, pas d'une cote erronée.
- Les données de saison en cours dépendent de la mise à jour des sources (délai de quelques heures à un jour).

## Fichiers

- `server.js` : serveur HTTP local (API + statique).
- `lib/` : sources, mise à jour, modèle, stats, paris, API.
- `public/` : interface (HTML/CSS/JS).
- `data/` : cache et données locales (ignoré par Git).
- `npm run rebuild` : reconstruit les matchs depuis le cache sans télécharger.
- `scripts/update.js`, `scripts/test.js` (`npm test`) : mise à jour en ligne de commande et tests de la logique.

## Lot 3 : analyses
- `npm run evaluate` : évaluation walk-forward (log-loss, Brier) de l'ancien modèle, de ses variantes (demi-vie, Dixon-Coles, Elo) et des cotes. Le modèle par défaut n'a pas été remplacé : aucune variante ne baisse nettement la log-loss.
- Page Outils > Fiabilité (`#/fiabilite`, `/api/calibration`, cache `data/calibration.json` recalculé au rebuild).
- Outils > Combiné (`#/combine`, `POST /api/combo`) ; mise conseillée = Kelly 1/4 plafonné à 2 % de la bankroll active.
- Fiche match, onglet Prono : bloc « Corners & cartons » (≥ 6 matchs avec stats par équipe) et Elo interne.

## Lot B : favoris, comparateur, historique, alertes, nouveaux championnats

- **Favoris** (`#/favoris`) : étoiles sur les équipes (fiche équipe, page match, cartes de match) et les championnats ; fil des prochains matchs et derniers résultats via `/api/favorites`. Les favoris restent dans le navigateur (`localStorage`).
- **Comparateur** (`#/comparer?a=...&b=...`) : forme sur N matchs (points glissants sur 5, buts pour/contre), moyennes domicile/extérieur, Elo interne dans le temps et confrontations directes, en SVG sans librairie (`/api/compare`).
- **Historique du modèle** (`#/historique`) : prédiction 1-N-2 recalculée en walk-forward (aucune donnée postérieure au match, `lib/evaluation.js`), résultat, juste/faux, taux de bon favori et log-loss modèle contre cotes sur la même sélection (`/api/history`). Ce ne sont pas des pronostics publiés à l'époque.
- **Alertes value bets** (Mes paris) : tant que l'appli est ouverte, `/api/today?all=1` est interrogé toutes les 10 minutes ; notification du navigateur (permission demandée au clic) ou message dans la page, une seule fois par value bet (`df.alertSeen`). En moyenne, les value bets ne battent pas la cote de clôture.
- **Championnats ajoutés** : Portugal P1 (`por.1`), Pays-Bas N1 (`ned.1`), Belgique B1 (`bel.1`), Turquie T1 (`tur.1`), Écosse SC0 (`sco.1`). Pas de calcul d'enjeu pour B1, T1 et SC0 (play-offs avec points partagés, effectifs variables). Après `npm run update`, les noms ESPN non reconnus sont listés dans la page Données : ajoutez-les dans `lib/aliases.js`.

## Partager avec un ami (Tailscale)

Chaque personne a son espace : ses propres paris, bankrolls, limites et alertes. Les pages de consultation (matchs, analyses, top, compos, historique, fiabilité) sont partagées en lecture seule ; un invité ne peut ni mettre à jour les données ni gérer les algorithmes ou les espaces.

```
tailscale serve --bg 5394            # port invités : toute requête y est invitée (jamais propriétaire)
tailscale serve --https=443 off      # arrête le partage
```

1. Ouvrez http://localhost:5393/#/donnees, section « Espaces invités », saisissez un nom et cliquez sur « Créer un espace ».
2. Le code d'accès s'affiche une seule fois : copiez-le et envoyez-le par message privé (il donne accès à cet espace seulement). « Nouveau code » en génère un autre et déconnecte l'invité ; « Supprimer » déplace son fichier de paris dans `data/trash/`.
3. L'ami ouvre l'adresse `https://<machine>.<tailnet>.ts.net`, puis « Mes paris » (ou « Se connecter ») et saisit le nom de l'espace et le code. La session dure 90 jours.

Fonctionnement et sécurité :
- Le serveur écoute toujours uniquement sur 127.0.0.1. Tailscale relaie vers lui en ajoutant des en-têtes (`X-Forwarded-*`, `Tailscale-*`). Une requête qui en porte un est « distante » ; seule une connexion locale directe, sans aucun de ces en-têtes, est le propriétaire (aucune connexion). Un en-tête `Tailscale-User-Login` forgé ne donne jamais les droits du propriétaire.
- Point voulu : toute personne qui a accès au Mac lui-même, en localhost, est propriétaire.
- Codes hachés avec scrypt (sel par espace) dans `data/spaces.json` ; sessions dans `data/sessions.json` (jeton aléatoire stocké haché, cookie HttpOnly, SameSite=Strict, Secure en HTTPS). 5 essais ratés par 15 min et par nom d'espace, plafond global de 40.
- Paris du propriétaire : `data/bets.json` (inchangé). Paris d'un invité : `data/bets_<id>.json`. Tout `data/` est ignoré par git.
- Tester le mode invité en local : `curl -H 'X-Forwarded-For: 1.2.3.4' localhost:5393/api/me`.
