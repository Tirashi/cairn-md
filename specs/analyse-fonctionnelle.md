# Cairn — analyse fonctionnelle (pour convertir un ancien système de notes)

Document destiné à une autre session de Claude Code : comprendre ce que Cairn sait faire, et surtout **le format exact qu'il importe**, pour convertir un ancien système de notes (Zettelkasten, « second brain », Obsidian, Logseq, Notion, dossiers de `.md`…) en un zip que Cairn importera sans perte ni surprise.

Voir aussi [`outils/migration-obsidian.CLAUDE.md`](../outils/migration-obsidian.CLAUDE.md) : consignes prêtes à copier dans un dossier de travail pour une migration Obsidian (essai sur 10 notes, rapport, doublons non renommés sans accord).

Rédigé le 02/12/2026 d'après le code (`js/export.js`, `js/arbre.js`, `js/markdown.js`, `js/taches.js`, `js/ui.js`). En cas de doute, le code fait foi.

---

## 1. Ce qu'est Cairn

- Application web personnelle de prise de notes en **Markdown**, un seul utilisateur : https://tirashi.github.io/cairn-md/ (installable sur téléphone, marche hors ligne).
- Données dans Supabase (Postgres) : une table `notes`. **Aucune pièce jointe** : seulement du texte.
- Une note = **titre** + **dossier** + **tags** + **contenu Markdown**. Les notes sont reliées par des liens `[[Titre]]`.
- Le seul moyen d'y faire entrer des notes en masse est **l'import** (menu `⋯` › `$ import`) : un `.zip`, des `.md`, ou un dossier.

## 2. Modèle d'une note

| Champ | Type | Règles |
|---|---|---|
| `id` | uuid | Attribué par Cairn. **À ne pas fournir** pour une conversion (sinon la note est vue comme une note existante). |
| `title` | texte | **Obligatoire, unique sans tenir compte de la casse** (`Projet` et `projet` ne peuvent pas coexister). C'est la cible des liens `[[…]]`. Tous les caractères sont permis. |
| `folder` | texte | Chemin `A/B/C` (séparateur `/`, pas de `/` au début ni à la fin, espaces autour des segments retirés). `""` = racine `~/`. Les dossiers n'existent que par leurs notes. Casse libre, mais un dossier existant de même nom (casse près) est repris. |
| `tags` | liste | Normalisés : `#` retiré, espaces → `-`, **minuscules**. `#Mon Tag` → `mon-tag`. Dédoublonnés. |
| `content` | texte | Markdown brut (voir § 4). Le titre n'a **pas** besoin d'être répété en `# Titre` dans le contenu (l'interface l'affiche à part). |
| `created_at`, `updated_at` | dates | Gérées par Cairn. **À l'import, la date de création n'est pas reprise** : une note importée naît le jour de l'import. |

Pas d'autre champ : alias, statut, priorité, auteur, etc. n'existent pas. Les garder dans le contenu (voir § 6).

## 3. Format d'import (ce qu'il faut produire)

### Un fichier par note
```markdown
---
title: "Effet Zeigarnik"
folder: "Psychologie/Mémoire"
tags: ["concept", "a-relire"]
---
Le contenu en Markdown, avec des liens [[Autre note]]…
```

- **En-tête (frontmatter) facultatif** mais recommandé, entre deux lignes `---` tout en haut du fichier.
  - Clés lues : `title`, `folder`, `tags` (et `id`, `updated_at`, à **omettre** pour une conversion). Les autres clés sont **ignorées** (perdues).
  - Valeurs : de préférence en JSON (`"…"`, `["a", "b"]`), mais l'import accepte aussi les guillemets simples, les valeurs sans guillemets, `tags: [a, b]` et la forme en lignes :
    ```yaml
    tags:
      - a
      - b
    ```
  - YAML complexe (objets imbriqués, multilignes `|`, `>`) : **non compris**, à éviter.
- **Sans en-tête** : le titre = nom du fichier sans `.md`, le dossier = chemin du fichier dans le zip, pas de tags.
- Encodage UTF-8 ; BOM et fins de ligne Windows acceptés.

### Le zip
- Un `.md` (ou `.markdown`) par note, rangé dans des dossiers qui reflètent `folder` (ex. `Psychologie/Mémoire/effet-zeigarnik.md`). Si l'en-tête donne `folder`, c'est l'en-tête qui fait foi.
- Les fichiers et dossiers commençant par `.` et `__MACOSX` sont ignorés ; tout fichier non Markdown (images, PDF…) est **ignoré** et listé comme tel.
- Nom de fichier conseillé : le « slug » du titre (minuscules, sans accents, `-` à la place du reste), comme l'export de Cairn ; mais n'importe quel nom marche si l'en-tête contient `title`.

### Ce que fait l'import
1. Lit tous les fichiers et affiche un **récapitulatif avant toute écriture** : nouvelles / modifiées / en conflit / identiques.
2. Sans `id` : une note est **nouvelle**, sauf si une note **porte déjà ce titre** (casse ignorée) : c'est alors un **conflit** (choix : garder Cairn, prendre le fichier, ou garder les deux → copie « Titre (import) »).
3. Propose de télécharger une sauvegarde zip de Cairn avant d'importer (case cochée par défaut).
4. Crée les notes une à une, puis recharge la liste.

Conséquence : **deux fichiers du zip avec le même titre** (casse ignorée) → le second devient « Titre (import) ». Dédoublonner les titres **avant** de produire le zip (§ 6).

## 4. Markdown compris par Cairn

- **GFM** (via `marked`) : titres `#`, gras, italique, ~~barré~~, listes, listes numérotées, citations `>`, tableaux, liens `[texte](url)`, code en ligne, blocs de code ```` ```lang ````, règles `---`.
- **Liens entre notes** : `[[Titre]]` et `[[Titre|texte affiché]]`.
  - Résolus **par titre**, casse ignorée. Le lien vers un titre inexistant s'affiche en « à créer » (pas d'erreur).
  - **Non supportés** : `[[Titre#section]]`, `[[Titre^bloc]]`, `![[inclusion]]`, `[[dossier/Titre]]` (le chemin ferait partie du titre cherché). Les convertir (§ 6).
  - Pas de lien dans les blocs de code.
  - Les **liens entrants** (backlinks) sont calculés automatiquement : inutile de les écrire.
- **Tâches** : `- [ ] texte` / `- [x] texte` (texte obligatoire après la case). Elles deviennent des cases cochables et alimentent la page « tâches ouvertes » (toutes les cases non cochées de toutes les notes).
- **Code coloré** (highlight.js) et **diagrammes** ```` ```mermaid ````.
- **Images** : seulement par URL publique `![](https://…)`. **Pas d'images stockées** dans Cairn pour l'instant (prévu au passage sur un VPS).
- HTML brut : passé au filtre de sécurité DOMPurify (scripts, iframes, styles dangereux retirés). Éviter de compter dessus.
- Les `#tags` écrits **dans le texte** restent du texte : ce ne sont **pas** des tags Cairn (seuls les tags de l'en-tête comptent).

## 5. Conventions de Cairn à respecter

| Convention | Règle |
|---|---|
| **Journal** | Notes quotidiennes : titre `AAAA-MM-JJ` (ex. `2026-12-02`), dossier `journal`. Le bouton ◷ ouvre ou crée la note du jour, ou d'une autre date. Une note du jour créée par Cairn a le modèle `## À faire` / `- [ ] ` / `## Notes` et le tag `a-trier`. |
| **Notes épinglées** | Un titre qui commence par `_` (ex. `_Accueil`, `_Index Psychologie`) passe **en tête de la liste**. Utile pour les notes structurantes (MOC, index, sommaires). |
| **Ordre** | La liste des notes est triée **par ordre alphabétique** du titre (`_…` d'abord). |
| **Tâches** | `- [ ] …` n'importe où ; regroupées dans « tâches ouvertes ». |
| **Graphe** | Menu `⋯` › « ⊛ graphe » : les notes et leurs liens `[[…]]` résolus. Une note sans aucun lien apparaît comme « orpheline » : bien convertir les liens rend le graphe utile. |
| **Recherche** | Titre + contenu, sans accents ni casse, tous les mots ; filtres dossier, tags, expression exacte, titre seul, période. |

## 6. Guide de conversion (ancien système → Cairn)

### Correspondances générales
| Ancien système | Dans Cairn |
|---|---|
| Fichier / page / carte | Une note (`title` = titre lisible, pas l'identifiant) |
| Dossier, « area », « resource » (PARA) | `folder` (ex. `Projets/Cairn`, `Ressources/Psychologie`) |
| Tags `#tag` dans le texte, propriétés `tags:` | `tags` de l'en-tête (normalisés). Garder aussi le `#tag` dans le texte n'est pas utile. |
| Wikilink `[[Note]]` | identique, à condition que `Note` soit exactement le **titre Cairn** de la cible (casse libre) |
| `[[Note#Section]]`, `[[Note^bloc]]` | `[[Note]]` (+ éventuellement « (section Section) » en texte) |
| `[[Note\|alias]]` | identique |
| `![[Note]]` (inclusion) | `[[Note]]` sur sa propre ligne, ou recopier le contenu si c'est court |
| `![[image.png]]`, pièces jointes | **Non importables** : lien vers une URL publique si l'image est en ligne, sinon une mention `(image : image.png)` et lister les fichiers concernés dans un rapport |
| Liens Markdown entre notes `[texte](autre-note.md)` | `[[Titre de autre-note\|texte]]` |
| Alias / `aliases:` | Une ligne `Alias : …` en haut du contenu (Cairn ne résout pas les alias). Si des liens visent un alias, les **réécrire vers le vrai titre**. |
| Note d'index, MOC, sommaire | Titre préfixé par `_` (`_Index Psychologie`) pour l'épingler |
| Notes quotidiennes (`2026-12-02.md`, `Dec 2nd, 2026`…) | Titre `2026-12-02`, dossier `journal` |
| Propriétés diverses (status, source, auteur, date de création…) | Bloc en tête du contenu, ex. `Source : …` / `Créée le : 2021-03-04` (sinon perdues) |
| Blocs Logseq / outline imbriqué | Listes Markdown `-` imbriquées (indentation de 2 espaces) ; retirer les `id::`, `collapsed::` et autres propriétés de bloc |
| Références de bloc `((uuid))` | Recopier le texte du bloc cité, ou un lien `[[Note source]]` |
| Requêtes / embeds dynamiques (Dataview, `{{query}}`) | Pas d'équivalent : remplacer par une liste statique ou les supprimer (et le signaler) |

### Zettelkasten (identifiants dans les noms)
- Fichiers du type `202103041530 Effet Zeigarnik.md` ou `1a2b Titre.md` : le **titre Cairn** = la partie lisible (`Effet Zeigarnik`). Garder l'identifiant si l'utilisateur y tient, en première ligne du contenu (`ID : 202103041530`) ; sinon le retirer.
- Liens par identifiant (`[[202103041530]]`) : construire une table identifiant → titre et **réécrire** en `[[Effet Zeigarnik]]`.
- Notes « permanentes / littérature / éphémères » : un dossier chacune (`Zettel/Permanentes`…), ou un tag (`permanente`, `litterature`, `ephemere`). Choisir l'un ou l'autre avec l'utilisateur.

### Unicité des titres (obligatoire)
1. Calculer le titre final de chaque note.
2. Repérer les doublons en ignorant la casse (`Projet` / `projet`) : les distinguer (`Projet (perso)`, `Projet (travail)`), puis **réécrire les liens** qui les visent.
3. Un titre vide → nom du fichier.

### Étapes conseillées
1. Inventorier l'ancien système (nombre de notes, dossiers, formats de liens, pièces jointes, propriétés) et **montrer ce bilan à l'utilisateur avant de convertir**.
2. Construire en mémoire : titre final, dossier, tags, contenu converti, et une table « ancien nom / identifiant / alias → titre final ».
3. Réécrire tous les liens avec cette table ; lister les **liens qui ne pointent vers rien**.
4. Produire le zip (§ 3), **sans `id`**, et un **rapport** (`rapport-conversion.md`) : notes converties, titres renommés, liens cassés, pièces jointes non reprises, propriétés perdues.
5. Vérifier le zip (script) : chaque fichier a un en-tête lisible, titres uniques sans la casse, aucun `[[…]]` vers un titre absent (sauf voulu), tags en minuscules sans espace.
6. Conseiller à l'utilisateur de **faire un export de Cairn** avant (l'import le propose aussi), puis d'importer et de vérifier le récapitulatif (tout doit être « nouvelle » ; un « conflit » = titre déjà pris dans Cairn).

### À ne pas faire
- Fournir des `id` ou `updated_at` inventés (les notes seraient prises pour des notes existantes ou des conflits).
- Mettre des tags dans le texte en croyant qu'ils deviendront des tags Cairn.
- Compter sur des liens `[[dossier/Titre]]`, `[[Titre#section]]` ou des inclusions.
- Joindre des images ou PDF dans le zip (ignorés).
- Utiliser un YAML complexe dans l'en-tête.

## 7. Exemple complet

Ancienne note Obsidian `Zettel/202103041530 Effet Zeigarnik.md` :
```markdown
---
aliases: [Zeigarnik]
tags: [psycho, concept]
created: 2021-03-04
---
#mémoire
On retient mieux les tâches inachevées. Voir [[202103041602]] et [[Biais cognitifs#Mémoire]].
![[zeigarnik.png]]
```

Fichier produit pour Cairn `Zettel/effet-zeigarnik.md` :
```markdown
---
title: "Effet Zeigarnik"
folder: "Zettel"
tags: ["psycho", "concept", "memoire"]
---
Alias : Zeigarnik · Créée le : 2021-03-04

On retient mieux les tâches inachevées. Voir [[Ovsiankina]] et [[Biais cognitifs]] (section Mémoire).
(image non reprise : zeigarnik.png)
```
(`202103041602` est l'identifiant de la note intitulée « Ovsiankina ».)
