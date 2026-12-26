// Colonne des dossiers et tags (ordinateur), fil d'Ariane et puces (téléphone), en-tête des filtres.
import { construireArbre, lignesArbre, compterTags } from './arbre.js';
import { estSobre, nomDossier, nomRacine } from './noms.js';

const $ = (id) => document.getElementById(id);

function element(tag, classe, texte) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texte !== undefined) e.textContent = texte;
  return e;
}

function boutonFiltre(contenu, actif, action, classe = 'ligne-nav') {
  const b = element('button', classe);
  b.type = 'button';
  if (actif) b.setAttribute('aria-current', 'true');
  b.append(...contenu);
  b.addEventListener('click', action);
  return b;
}

function boutonRenommer(chemin, surRenommer) {
  const mv = element('button', 'bouton-mv', estSobre() ? 'renommer' : 'mv');
  mv.type = 'button';
  mv.setAttribute('aria-label', 'Renommer le dossier ' + chemin);
  mv.addEventListener('click', (e) => { e.stopPropagation(); surRenommer(chemin); });
  return mv;
}

/**
 * notes : toutes les notes ; filtre : { dossier, tag, recherche } ;
 * surFiltre(changement) : appelé avec { dossier } ou { tag } ; surRenommer(chemin).
 */
// Dossiers repliés dans l'arbre (préférence de l'appareil).
const CLE_REPLIES = 'cairn-dossiers-replies';
function lireReplies() {
  try { return new Set(JSON.parse(localStorage.getItem(CLE_REPLIES)) || []); } catch { return new Set(); }
}
function ecrireReplies(replies) {
  try { localStorage.setItem(CLE_REPLIES, JSON.stringify([...replies])); } catch { /* préférence perdue */ }
}

export function afficherNavigation({ notes, filtre, surFiltre, surRenommer }) {
  const arbre = construireArbre(notes);
  const tags = compterTags(notes);

  // ---------- Arbre (ordinateur) ----------
  const ul = $('arbre');
  ul.replaceChildren();
  const liRacine = element('li');
  liRacine.append(boutonFiltre([element('span', 'nav-nom', nomRacine()), element('span', 'nav-compte', String(arbre.total))],
    filtre.dossier === '', () => surFiltre({ dossier: '' })));
  ul.append(liRacine);
  const replies = lireReplies();
  for (const l of lignesArbre(arbre, replies)) {
    const li = element('li', 'ligne-arbre');
    const actif = filtre.dossier === l.chemin;
    li.style.setProperty('--niveau', l.chemin.split('/').length - 1);   // retrait des styles sobres
    li.append(element('span', 'nav-prefixe', l.prefixe));
    if (l.aEnfants) {
      const pli = element('button', 'bouton-replier', l.replie ? '▸' : '▾');
      pli.type = 'button';
      pli.setAttribute('aria-expanded', String(!l.replie));
      pli.setAttribute('aria-label', (l.replie ? 'Déplier ' : 'Replier ') + l.chemin);
      pli.addEventListener('click', () => {
        if (replies.has(l.chemin)) replies.delete(l.chemin); else replies.add(l.chemin);
        ecrireReplies(replies);
        afficherNavigation({ notes, filtre, surFiltre, surRenommer });
      });
      li.append(pli);
    } else {
      li.append(element('span', 'pli-vide'));
    }
    li.append(boutonFiltre([
      element('span', 'nav-nom', nomDossier(l.nom)),
      element('span', 'nav-compte', String(l.total)),
    ], actif, () => surFiltre({ dossier: l.chemin })));
    if (actif) li.append(boutonRenommer(l.chemin, surRenommer));
    ul.append(li);
  }

  // ---------- Tags (ordinateur) ----------
  const nuage = $('nuage-tags');
  nuage.replaceChildren();
  if (!tags.length) nuage.append(element('li', 'muet', '—'));
  for (const { tag, total } of tags) {
    const li = element('li');
    li.append(boutonFiltre([element('span', '', '#' + tag), element('span', 'nav-compte', String(total))],
      filtre.tags.includes(tag), () => surFiltre({ tags: filtre.tags.includes(tag) ? filtre.tags.filter((t) => t !== tag) : [tag] }), 'puce-tag'));
    nuage.append(li);
  }

  // ---------- Fil d'Ariane, sous-dossiers et tags (téléphone) ----------
  const ariane = $('ariane');
  ariane.replaceChildren();
  const parts = filtre.dossier ? filtre.dossier.split('/') : [];
  ariane.append(boutonFiltre([element('span', '', nomRacine())], parts.length === 0, () => surFiltre({ dossier: '' }), 'miette'));
  parts.forEach((p, i) => {
    const chemin = parts.slice(0, i + 1).join('/');
    ariane.append(boutonFiltre([element('span', '', nomDossier(p))], i === parts.length - 1, () => surFiltre({ dossier: chemin }), 'miette'));
  });
  if (parts.length) ariane.append(boutonRenommer(filtre.dossier, surRenommer));

  let noeud = arbre;
  for (const p of parts) noeud = (noeud.enfants.find((e) => e.nom === p)) || { enfants: [] };
  const sous = $('sous-dossiers');
  sous.replaceChildren();
  noeud.enfants.forEach((e, i) => {
    const li = element('li');
    li.append(boutonFiltre([
      element('span', 'nav-prefixe', i === noeud.enfants.length - 1 ? '└─ ' : '├─ '),
      element('span', 'nav-nom', nomDossier(e.nom)),
      element('span', 'nav-compte', String(e.total)),
    ], false, () => surFiltre({ dossier: e.chemin })));
    sous.append(li);
  });

  const tm = $('tags-mobile');
  tm.replaceChildren();
  for (const { tag } of tags) {
    const li = element('li');
    li.append(boutonFiltre([element('span', '', '#' + tag)], filtre.tags.includes(tag),
      () => surFiltre({ tags: filtre.tags.includes(tag) ? filtre.tags.filter((t) => t !== tag) : [tag] }), 'puce-tag'));
    tm.append(li);
  }

  // ---------- En-tête de la liste ----------
  const morceaux = [estSobre() ? (filtre.dossier ? nomDossier(filtre.dossier) : nomRacine()) : '~/' + (filtre.dossier ? filtre.dossier + '/' : '')];
  for (const t of filtre.tags) morceaux.push('#' + t);
  if (filtre.recherche.trim()) morceaux.push((filtre.exact ? '« ' : '') + filtre.recherche.trim() + (filtre.exact ? ' »' : '') + (filtre.titreSeul ? ' (titre)' : ''));
  if (filtre.periode) morceaux.push(filtre.periode === 'semaine' ? '7 derniers jours' : '30 derniers jours');
  $('filtre-actif').textContent = morceaux.join(' · ');
  $('bouton-effacer-filtres').hidden = !(filtre.dossier || filtre.tags.length || filtre.recherche.trim() || filtre.periode);
}
