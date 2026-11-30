# Migration Obsidian → Cairn

## Objectif
Convertir mes notes Obsidian (`source/`, copie de mon coffre) en fichiers Markdown au format
de **Cairn** (`sortie/`). Je passerai ensuite `sortie/` dans l'import de Cairn
(« importer » → choisir le dossier ou un zip). Tu ne touches ni à Cairn ni à sa base.

## Règles absolues
- **Ne jamais modifier `source/`** (lecture seule). Écrire uniquement dans `sortie/` et `rapport.md`.
- Pas de réseau, aucune clé, aucun accès à Supabase. Ne rien demander de tel.
- Ne pas inventer de contenu : on convertit, on ne réécrit pas mes notes.
- En cas de doute (doublon, lien ambigu, fichier étrange) : ne pas deviner, le noter dans `rapport.md`.
- Commencer par un **essai sur 10 notes**, me le montrer, attendre mon accord, puis tout faire.

## Format d'un fichier de sortie
Un fichier `.md` par note, rangé dans le dossier correspondant :
`sortie/<dossier>/<nom>.md` (le dossier d'origine, sous-dossiers compris, est conservé).

```
---
title: "Titre de la note"
folder: "Projets/Cairn"
tags: ["idee", "perso"]
---
Contenu Markdown…
```

- `title` : nom du fichier Obsidian sans `.md` (ou le `title` du frontmatter s'il existe). Toujours entre guillemets doubles.
- `folder` : chemin du dossier d'origine avec `/` (ex. `Projets/Cairn`), `""` pour la racine.
- `tags` : liste entre crochets, chaînes entre guillemets doubles. Voir les règles de tags plus bas.
- **Pas de `id`, pas de `created_at`, pas de `updated_at`** : Cairn les crée à l'import
  (une note sans `id` est « nouvelle », ou « conflit » si une note de même titre existe déjà).
- Le contenu commence juste après la ligne `---` fermante.
- Seuls les `.md` sont importés : les autres fichiers (images, PDF…) sont ignorés par Cairn.

## Conversions
**Liens** : Cairn résout `[[Titre]]` et `[[Titre|texte]]` **par titre, sans tenir compte de la casse**
(jamais par chemin).
- `[[dossier/Titre]]` → `[[Titre]]` ; `[[dossier/Titre|texte]]` → `[[Titre|texte]]`.
- `[[Titre#Section]]` et `[[Titre^bloc]]` → `[[Titre]]` (ou `[[Titre|Titre › Section]]`) et le noter dans le rapport.
- Ne pas modifier ce qui est dans un bloc de code ou du code en ligne.
- Un lien vers une note qui n'existe pas dans `source/` : le laisser tel quel et le lister dans le rapport.

**Embeds** : `![[note]]` et `![[image.png]]` n'existent pas dans Cairn. Les laisser tels quels
et les lister dans le rapport (jamais de suppression silencieuse). Images `![](fichier)` : idem.

**Tags** : tags du frontmatter Obsidian (`tags:` / `tag:`) + `#tag` dans le texte
→ liste `tags`. Règle Cairn : minuscules, sans `#`, sans espaces (remplacer les espaces par `-`),
sans accents inutiles si c'est ambigu. Les `#tag` du texte peuvent rester dans le contenu ;
les titres Markdown (`# Titre`, avec espace) ne sont pas des tags.

**Frontmatter Obsidian** : ne garder que `title` et `tags`. Les autres clés (`aliases`, `date`,
`created`, `cssclasses`…) : les lister dans le rapport ; si une valeur me semble utile
(ex. une date), la proposer en début de contenu plutôt que de la perdre.

**Autres syntaxes** : `==surligné==`, `%%commentaire%%`, callouts `> [!note]`, blocs `dataview`,
`^ancre` : les laisser, les compter dans le rapport.

**Cases à cocher** : `- [ ]` / `- [x]` sont compris par Cairn tels quels (page « tâches ouvertes »).

## Doublons de titre
Cairn identifie les liens par titre : deux notes de même titre (casse ignorée) dans des dossiers
différents créent une ambiguïté. **Ne pas renommer toi-même** : les lister dans le rapport avec
leurs chemins, et me proposer un renommage. Ne jamais écraser un fichier de `sortie/`.

## Méthode
1. Inventaire : nombre de notes, dossiers, notes sans titre exploitable, doublons.
2. Essai sur 10 notes variées (avec liens, tags, sous-dossiers) → me les montrer.
3. Après accord : tout le coffre, dossier par dossier.
4. Vérification finale : relire `sortie/`, compter les fichiers, chercher les `[[…/…]]` restants
   et les liens vers un titre inexistant.
5. Écrire `rapport.md` : notes converties, doublons, liens cassés ou modifiés, embeds,
   frontmatter ignoré, cas ambigus. Répondre en français.
