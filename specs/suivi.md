# Suivi des chantiers

Détail des chantiers ; `CLAUDE.md` n'en garde qu'une ligne dans « En cours ». Maquettes : [artefact](https://claude.ai/artifact/5bt29wqWkuZcnrFtcC32sZ), sources dans `maquettes/interface/project/`.

## Démarrage (05/11)
- `CLAUDE.md` repris de la Ludothèque, plan V1 ([`plan-v1.md`](plan-v1.md)), logos fournis (`assets/logo.svg`, `icon-maskable.svg`).
- Maquette de l'interface : directions A, B « Terminal », C sur téléphone. **B choisie**, puis version desktop validée (barre du haut, dossiers/tags 240 px, liste 320 px, note en `edit | split | view`).

## Étape 2 — connexion (05/11)
- Squelette, écrans (chargement, config manquante, connexion, appli), thème sombre/clair, routage par hash.
- Projet Supabase dédié (`laboemcpllcfozovwcsj`), clé publiable dans `js/config.js`.
- ✅ Validée sur https://tirashi.github.io/cairn-md/ ; **RLS vérifiée** avec un second compte (05/11).

## Étape 3 — notes (05/11)
- CRUD, sauvegarde automatique (1 s, `Ctrl+S`), titres uniques sans casse, suppression confirmée, mobile un panneau à la fois.
- Éditeur : `<textarea>` transparent sur les lignes colorées ; aperçu `marked` + DOMPurify.
- ✅ Validée sur le vrai site.

## Étape 4 — dossiers, tags, liens (05/11)
- Maquette : trois façons de changer dossier et tags (D-chemin, D-frontmatter, D-infos) ; **A « chemin éditable »** choisie.
- Dossiers en chemin `A/B`, tags en minuscules, filtres, recherche dans le navigateur, liens `[[Titre]]` / `[[Titre|texte]]`, liens entrants, renommage de note (mise à jour des liens) et de dossier.
- ✅ Validée sur le vrai site (06/11).

## Liens et code (05/11)
- Demande : choisir une note à lier parmi des centaines ; mermaid et coloration du code.
- Maquette : L-bulle, L-palette, L-explorateur, P-code ; **palette A** et couleurs validées.
- Palette « lier une note » (`[[`, bouton `[[ ]]`, `Ctrl+Maj+L`, filtres partout / même dossier / récentes) ; highlight.js et mermaid chargés à la demande, SVG repassé par DOMPurify.
- Correctif : décalage du curseur après des lignes vides dans un bloc de code (leçon dans `CLAUDE.md`).
- ✅ Validés sur le vrai site (06/11).

## Étape 6 — export / import (05/11)
- Maquette : I-statut, I-dialogue, I-conflit ; **A avec le lien « voir le détail » de C** pour un conflit.
- Export zip (un `.md` par note, en-tête YAML) ; import zip / `.md` / dossier, classement nouvelle / modifiée / conflit / identique, choix par conflit, sauvegarde zip avant import.
- ✅ Validée sur le vrai site (06/11).

## PWA et hors ligne (05/11)
- Maquette : H-discret, H-bandeau, H-file ; **A + carte d'installation de B + conflit de C**.
- `manifest.webmanifest`, icônes PNG, `sw.js` (réseau d'abord pour Cairn, cache d'abord pour le CDN, jamais Supabase), copie IndexedDB + file d'attente (`local.js`), synchronisation au retour du réseau, fenêtre de conflit, carte « Installer Cairn ? ».
- ✅ Validée sur le vrai site : installation, mode avion, synchronisation (06/11).

## Défilement lié (06/11)
- Demande : faire défiler le Markdown fait défiler l'aperçu. Pas de maquette (comportement, rien de nouveau à l'écran).
- `js/defilement.js` : en split seulement, chaque bloc de l'aperçu est accroché à la ligne où il commence (`debutsDesBlocs`, lexer de `marked`), position interpolée entre deux blocs ; dans les deux sens. Si l'aperçu ne correspond pas bloc à bloc (HTML brut), défilement proportionnel. Points recalculés à chaque défilement (diagrammes et images qui changent de taille).
- ✅ Validé sur le vrai site (06/11).

## Historique des versions (06/11)
- Question de départ : le poids. Réponse : une version par séance d'écriture (au plus une toutes les 10 min), tri qui s'éclaircit avec le temps, 50 max par note ; quelques dizaines de Mo au pire après des années.
- Maquette : V-panneau, V-frise, V-log ; **A « liste + différences »** choisie.
- Base : `supabase/versions.sql` (table `note_versions`, RLS, trigger `garder_version` after update, `trier_versions`). Les versions sont créées par la base, donc aussi pour les notes envoyées après un passage hors ligne.
- Interface : bouton `log` (téléphone : menu `⋯`), fenêtre `$ cairn log` : versions groupées (aujourd'hui, hier, cette semaine, ce mois-ci, cette année, plus anciennes), `+a −b` par version, différences avec l'actuelle (contexte de 2 lignes), `voir` (rendu assaini), `restaurer` (contenu, dossier, tags ; l'état actuel est d'abord gardé). Messages : hors ligne, table absente, note en attente d'envoi.
- ✅ Testé avec le faux backend. `supabase/versions.sql` exécuté sur Supabase ; affichage validé et RLS revérifiée avec le second compte (06/11).

## Plusieurs appareils (06/11)
- Constat de l'utilisateur : une note modifiée sur le PC n'apparaît pas sur le téléphone (PWA restée ouverte) ; pire, taper dessus écrasait la version du PC.
- Contrainte : trafic sortant du palier gratuit de Supabase (~5 Go/mois) ; recharger toutes les notes toutes les 30 s aurait coûté ~70 Mo/h.
- Reprise : au retour au premier plan et toutes les 60 s si visible, `id, updated_at` de toutes les notes (~15 Ko pour 200), puis contenu des seules notes changées ; notes supprimées ailleurs retirées. Note ouverte remplacée seulement sans frappe en attente, curseur gardé.
- Sauvegarde conditionnelle : `eq('updated_at', base)` ; si la note a changé ailleurs, conflit dans la fenêtre existante (appareil / serveur / les deux). Même contenu avec une autre date : pas de faux conflit. Sans IndexedDB : message « recharger la page ».
- Realtime de Supabase écarté (propre à Supabase, contraire à la portabilité).
- Premier essai réel raté : le téléphone mélangeait anciens et nouveaux fichiers (cache de 10 min de GitHub Pages). Correctif : `sw.js` demande les fichiers de Cairn en `no-cache` et met le cache à jour même après le délai de 3 s.
- ✅ Validé sur le vrai site, téléphone + PC (06/11).

## Note du jour et listes (06/11)
- Première maquette (J-*) trop chargée : elle mélangeait note du jour, vue des tâches, bande de la semaine, écran d'accueil ; l'utilisateur n'a pas compris. **Leçon** : une maquette par idée, et sans ajouts non demandés.
- Fait sans maquette (un seul bouton) : « ◷ aujourd'hui » à côté de « + nouvelle » (sur téléphone : ◷ seul). Titre `AAAA-MM-JJ` (date locale), dossier `journal/` (casse d'un dossier existant reprise), modèle `## À faire / - [ ] / ## Notes`, curseur sur la première case. Si la note existe, elle est rouverte.
- Demande ajoutée : Entrée dans une liste (`-`, `*`, `+`, `- [ ]`, `1.`) continue la puce ; Entrée sur un élément vide la termine ; pas dans un bloc de code. `js/listes.js` (pure), branché sur `beforeinput` (marche aussi avec les claviers de téléphone), `execCommand` pour garder Ctrl+Z.
- Cases à cocher (demandées en essayant : « la case ne se coche pas ») : faites sans maquette, rien de nouveau à l'écran. `js/taches.js` retrouve la n-ième tâche (règle de marked : `[ ]` suivi d'un espace puis de texte ; blocs de code ignorés) ; les cases ne sont rendues cliquables que si leur nombre correspond. Clic → `[ ]` ↔ `[x]` dans le Markdown, enregistré aussitôt ; tâche faite barrée.
- Premier essai réel raté : la publication GitHub Pages avait échoué deux fois (incident GitHub), le site servait l'ancienne version ; relancée, elle est passée à la troisième.
- ✅ Note du jour, listes et cases à cocher validées sur le vrai site (06/11).

## Tâches ouvertes (06/11)
- Maquette simple (T-A filtre, T-B page à part) ; **B choisie**.
- Menu `⋯` › « ☐ tâches ouvertes N » ouvre `#/taches` dans la colonne de la note (← toujours visible). Liste : tâches non cochées de toutes les notes (`listerTaches`), notes les plus récentes d'abord, nom de la note à droite ; blocs de code ignorés. Cocher → `basculerCase` dans la note, `modifierNote` avec `base` (conflit si changée ailleurs), la tâche disparaît ; texte → ouvre la note.
- ✅ Validé sur le vrai site (25/11).

## Note d'un autre jour (12/11)
- Demande : créer la note d'une date future pour préparer des listes de tâches. Maquette N-A (menu sous ◷) / N-B (‹ jour › dans la note) ; **A choisie**.
- ◷ ouvre `#menu-jour` : aujourd'hui, demain, après-demain (avec leur date), « choisir une date… » (`<input type="date">`). `noteDuJour(jour)` : ouvre la note `AAAA-MM-JJ` ou la crée dans `journal/` avec le modèle. Échap ou clic ailleurs referme. Sur téléphone, le menu prend la largeur de l'écran sous le bouton.
- Icône (même jour) : maquette K (A plus grande, B fond ambre, C fond ardoise) **refusée** : le dessin est à retravailler entièrement. Puis K2 (galets en relief / terminal / coucher de soleil : A et C aimés), K3 (mélanges A+C), K4-K5 (carnets à la place des galets) : rien ne convient, **mis de côté** ; l'icône actuelle reste.
- ✅ Validé sur le vrai site (25/11).

## Imprimer / PDF (25/11)
- Le plus simple des chantiers restants : pas de bibliothèque, l'impression du navigateur (« Enregistrer en PDF »).
- Maquette PDF-A (menu ⋯) / PDF-B (bouton ⎙ dans la note) + page imprimée ; **A choisie**. Ménage de l'artefact : planches de la direction B Terminal archivées.
- Menu `⋯` › « ⎙ imprimer / PDF » visible seulement quand une note est ouverte : aperçu rendu (même en mode edit), 0,8 s pour le code et mermaid, en-tête rempli, `window.print()`. Ctrl+P remplit aussi l'en-tête (`beforeprint`).
- `@media print` : variables du thème clair, seul `#note-apercu` + `#impression-entete` (dossier, tags, « modifiée le … », titre), sans bouton copier ; blocs de code et diagrammes non coupés ; diagrammes mermaid sur fond sombre si le thème d'écran est sombre (leurs couleurs sont celles de l'écran).
- ✅ Validé sur le vrai site (25/11).

## Recherche avancée (25/11)
- Maquette R-A (syntaxe `tag:` + puces + aide), R-B (panneau de filtres), R-C (syntaxe proposée à la frappe) ; **B choisie** (« plus simple »).
- Recherche simple : désormais **tous les mots** (dans n'importe quel ordre) au lieu de la phrase exacte.
- Bouton ⚲ au bout du champ de recherche → `#panneau-filtres` : dossier (liste), tags (puces × + liste « + tag », tous requis), « expression exacte », « titre et contenu / titre seul », « modifiée toujours / ce mois (30 j) / cette semaine (7 j) », « effacer les filtres » et nombre de notes trouvées. Bouton allumé quand un filtre est actif ; filtres rappelés au-dessus de la liste. Les tags de la colonne de gauche remplissent le même `tags[]` (un seul tag par clic).
- ⏳ Testé avec le faux backend, **essai réel à faire**.

## Ordre, épinglage, arborescence, a-trier (02/12)
- Demandes groupées : arborescence repliable (ordinateur), notes par ordre alphabétique, `_` devant un titre pour l'épingler en tête, tag `a-trier` sur les notes du journal, graphe des relations.
- Faits sans maquette (comportements, ou petit chevron dans le style de l'arbre) : `comparerTitres` (`_` d'abord, puis `localeCompare('fr', { sensitivity: 'base', numeric: true })`), `slug` garde le `_` initial (`_accueil.md`) ; `lignesArbre(arbre, replies)` + boutons ▾/▸ (`aria-expanded`), dossiers repliés dans `localStorage` ; `noteDuJour` crée avec `tags: ['a-trier']`. La date reste affichée dans la liste.
- Graphe : maquette G-A (page à part, toutes les notes), G-B (voisines sous chaque note), G-C (page à part centrée sur la note) ; **A choisie**. `js/graphe.js` : liens sortants (hors blocs de code, liens cassés ignorés, doublons fusionnés), disposition par forces maison (répulsion jusqu'à 300 px, ressorts sur les liens, rappel au centre ; départ en spirale, déterministe), SVG ; couleur par dossier de premier niveau (~/ en ambre), rayon selon le nombre de liens ; titres d'une **taille fixe à l'écran** quel que soit le zoom (`--zoom`, halo sombre) ; tous les titres jusqu'à 40 notes, sinon seuil de liens qui baisse avec le zoom (zoom 1 : ≥ 9 liens, zoom 2 : ≥ 3, zoom 4 : tous) ; titres des voisines d'un point choisi seulement s'il en a ≤ 12 (retour de l'utilisateur, 02/12 : textes énormes qui cachaient les points en zoomant). Glisser / molette / pincer ; toucher → liens et voisines en avant + bulle « ouvrir → » ; double-clic ou Entrée → ouvre. Filtres tout / dossier / orphelines. Calcul en O(n²) par tour (300 tours) : à surveiller au-delà de quelques centaines de notes.
- Analyse fonctionnelle pour une autre session de Claude (conversion d'un ancien système) : [`analyse-fonctionnelle.md`](analyse-fonctionnelle.md).
- ⏳ Testé avec le faux backend, **essai réel à faire**.

## Icône, reprise (26/12)
- Six propositions générées avec **Google Nano Banana 3** (`gemini-nano-banana-3`, clé fournie par l'environnement de la session, jamais dans le dépôt) : 1 galets et pierre lumineuse, 2 crépuscule, 3 pile de carnets, 4 galets et carnet ouvert, 5 pixel art, 6 papier découpé. Originaux 1024 px : `maquettes/interface/archive/K6/`.
- **6 « papier découpé » choisie.** Recadrée (carré de 800 px autour du cairn, 600 px et coins arrondis pour l'onglet) : `assets/icone-papier-192`, `-512` (aussi « maskable » : le cairn tient dans le cercle de 80 %), `-iphone` (180), `-onglet` (64). Nouveaux noms de fichiers pour que les appareils voient le changement ; `sw.js` passe à `cairn-v2`.
- Le 27/12, à la demande de l'utilisateur, elle remplace aussi le logo dans l'appli (en-tête, connexion) : `icone-papier-onglet.png`, passée à 128 px. `logo.svg` est gardé, plus utilisé. Logo remis en haut dans Papier et Page nue aussi (l'avoir retiré n'avait pas été demandé). Extraits de la liste sans signes Markdown (`**Dev**` → Dev).
- ⏳ **Essai réel à faire** (iPhone : retirer puis réinstaller l'appli pour voir la nouvelle icône ; Android : mise à jour parfois différée).

## Style plus sobre (26/12)
- Demande : un style plus sobre pour l'application. Maquette de trois directions (ordinateur, liste et note sur téléphone), planches dans `maquettes/interface/archive/S-styles/` : **A « Terminal apaisé »** (JetBrains Mono gardée, décor retiré), **B « Papier »** (Inter, gris chauds en couches, accord avec l'icône), **C « Page nue »** (texte en Source Serif, sans couleur d'accent, dossiers derrière un menu).
- Décision : ajouter **deux thèmes** et une option pour en changer ; écriture toujours en JetBrains Mono. Retenus : **B « Papier »** et **C « Page nue »** (A, variante légère du Terminal, n'est pas programmée). Le Terminal reste le style par défaut.
- Fait : `css/sobre.css`, `js/noms.js`, fenêtre « apparence » (`⋯`), version claire de chaque style, icônes dessinées pour Cairn (symboles SVG dans `index.html`), éditeur à 15 px sans numéros de ligne, volet ☰ des dossiers en Page nue, loupe qui s'ouvre en champ, bouton « + » flottant sur téléphone. Polices chargées seulement si le style sert.
- Retours du 27/12 (captures Android) : menu `⋯` rendu identique dans les trois styles (icônes et mots communs) ; filets entre les zones et entre les notes en Papier et Page nue, comme dans le Terminal ; « Installer Cairn » reste dans le menu hors de l'appli installée, avec la marche à suivre quand le navigateur ne propose rien (déjà installée, refus récent). Entrée « Clair / sombre » retirée du menu : doublon de la fenêtre « Apparence » ; bouton ☾ de la barre du Terminal retiré aussi (il reste sur l'écran de connexion, qui n'a pas de menu).
- 28/12 : branches `├─ └─` de l'arborescence et numéros de ligne de l'éditeur ajoutés en Papier et Page nue (ils manquaient) ; pliage ▾ à gauche du nom, comme dans le Terminal.
- ⏳ **Essai réel en cours** (téléphone : style Papier affiché ; reste PC et Page nue).

## Prochains chantiers possibles
Voir [`IDEES.md`](../IDEES.md) : accès MCP (reporté au passage sur un VPS), table `note_links`.
