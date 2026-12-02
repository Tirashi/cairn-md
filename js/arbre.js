// Dossiers, tags et filtres : fonctions pures (aucun accès au DOM ni au backend).

/** 'Travail//Projets/ ' → 'Travail/Projets' ; '' = racine. */
export function normaliserDossier(chemin) {
  return (chemin || '').split('/').map((s) => s.trim()).filter(Boolean).join('/');
}

/** '#Mon Tag' → 'mon-tag'. */
export function normaliserTag(tag) {
  return (tag || '').trim().replace(/^#+/, '').trim().replace(/\s+/g, '-').toLowerCase();
}

/** Pour comparer sans tenir compte des majuscules ni des accents. */
export function plier(texte) {
  return (texte || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** `dossier` contient-il `chemin` (lui-même ou un sous-dossier) ? */
export function dansDossier(chemin, dossier) {
  return !dossier || chemin === dossier || chemin.startsWith(dossier + '/');
}

/** Tous les dossiers existants, sous-dossiers intermédiaires compris, triés. */
export function listerDossiers(notes) {
  const tous = new Set();
  for (const n of notes) {
    const parts = normaliserDossier(n.folder).split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) tous.add(parts.slice(0, i).join('/'));
  }
  return [...tous].sort((a, b) => plier(a).localeCompare(plier(b)));
}

/** Si un dossier existe déjà avec une autre casse, on garde l'existant. */
export function dossierExistant(chemin, notes) {
  const c = normaliserDossier(chemin);
  return listerDossiers(notes).find((d) => plier(d) === plier(c)) || c;
}

/**
 * Arbre des dossiers : { nom, chemin, total, enfants: [...] } où total compte
 * les notes du dossier et de ses sous-dossiers. La racine a chemin ''.
 */
export function construireArbre(notes) {
  const racine = { nom: '~', chemin: '', total: 0, enfants: new Map() };
  for (const n of notes) {
    racine.total++;
    let noeud = racine;
    for (const part of normaliserDossier(n.folder).split('/').filter(Boolean)) {
      const chemin = noeud.chemin ? noeud.chemin + '/' + part : part;
      if (!noeud.enfants.has(part)) noeud.enfants.set(part, { nom: part, chemin, total: 0, enfants: new Map() });
      noeud = noeud.enfants.get(part);
      noeud.total++;
    }
  }
  const figer = (noeud) => ({
    ...noeud,
    enfants: [...noeud.enfants.values()].sort((a, b) => plier(a.nom).localeCompare(plier(b.nom))).map(figer),
  });
  return figer(racine);
}

/** Lignes à afficher, avec les préfixes ├─ └─ │. */
export function lignesArbre(arbre, replies = new Set()) {
  const lignes = [];
  const parcourir = (noeud, prefixe) => {
    noeud.enfants.forEach((enfant, i) => {
      const dernier = i === noeud.enfants.length - 1;
      const replie = replies.has(enfant.chemin);
      lignes.push({ prefixe: prefixe + (dernier ? '└─ ' : '├─ '), nom: enfant.nom, chemin: enfant.chemin, total: enfant.total,
        aEnfants: enfant.enfants.length > 0, replie });
      if (!replie) parcourir(enfant, prefixe + (dernier ? '   ' : '│  '));
    });
  };
  parcourir(arbre, '');
  return lignes;
}

/** Tags et nombre de notes, les plus utilisés d'abord. */
export function compterTags(notes) {
  const compte = new Map();
  for (const n of notes) for (const t of n.tags || []) compte.set(t, (compte.get(t) || 0) + 1);
  return [...compte.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, total]) => ({ tag, total }));
}

/**
 * Notes qui passent les filtres : dossier (sous-dossiers compris), tags (tous requis),
 * recherche (tous les mots, ou l'expression exacte), dans le titre seul ou titre + contenu,
 * modifiées depuis 7 ou 30 jours.
 */
export function filtrer(notes, { dossier = '', tags = [], recherche = '', exact = false, titreSeul = false, periode = '' } = {}, maintenant = Date.now()) {
  const q = plier(recherche.trim());
  const mots = exact ? (q ? [q] : []) : q.split(/\s+/).filter(Boolean);
  const depuis = periode === 'semaine' ? maintenant - 7 * 864e5 : periode === 'mois' ? maintenant - 30 * 864e5 : 0;
  return notes.filter((n) => {
    if (!dansDossier(normaliserDossier(n.folder), dossier)) return false;
    if (tags.some((t) => !(n.tags || []).includes(t))) return false;
    if (depuis && Date.parse(n.updated_at || 0) < depuis) return false;
    if (!mots.length) return true;
    const texte = titreSeul ? plier(n.title) : plier(n.title) + '\n' + plier(n.content || '');
    return mots.every((m) => texte.includes(m));
  });
}

/** Ordre de la liste : titres commençant par « _ » d'abord, puis ordre alphabétique (accents, casse et nombres compris). */
export function comparerTitres(a, b) {
  const ea = a.startsWith('_'), eb = b.startsWith('_');
  if (ea !== eb) return ea ? -1 : 1;
  return a.replace(/^_+/, '').localeCompare(b.replace(/^_+/, ''), 'fr', { sensitivity: 'base', numeric: true }) || a.localeCompare(b);
}

/** Des filtres du panneau sont-ils actifs (en plus du dossier et de la recherche) ? */
export const filtresAvances = (f) => Boolean(f.tags.length || f.exact || f.titreSeul || f.periode);
