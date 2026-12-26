// Interface de l'appli : liste, filtres, éditeur, aperçu, liens, sauvegarde automatique.
// Routage par hash : #/ (liste) et #/note/<id>.
import { listerNotes, creerNote, modifierNote, supprimerNote, ouvrirCopie, fermerCopie, modificationsEnAttente, changementsServeur } from './notes.js';
import { regler, brancherSync } from './sync-dialogue.js';
import { brancherInstallation, proposerInstallation } from './installation.js';
import { rendre, colorer, extrait, compterMots, definirResolveur } from './markdown.js';
import { normaliserDossier, dossierExistant, dansDossier, listerDossiers, compterTags, filtrer, filtresAvances, comparerTitres } from './arbre.js';
import { cite, remplacerLien, liensEntrants } from './liens.js';
import { afficherNavigation } from './navigation.js';
import { brancherMeta, afficherMeta, majNomFichier } from './meta.js';
import { brancherPalette, ouvrirPalette } from './palette.js';
import { enrichir, brancherCopie } from './rendu-avance.js';
import { brancherDefilement } from './defilement.js';
import { construireGraphe, filtrerGraphe, couleursDossiers, dessinerGraphe } from './graphe.js';
import { continuerListe } from './listes.js';
import { brancherAnnulation } from './annuler.js';
import { positionsDesCases, listerTaches, basculerCase } from './taches.js';
import { ouvrirHistorique, brancherHistorique } from './historique.js';
import { demander } from './dialogue.js';
import { slug } from './export.js';
import { nomNote, nomDossier, depuisRacine, sansDossier } from './noms.js';
import { ouvrirApparence } from './theme.js';
import { brancherImport, lancerImport, lancerExport } from './import-dialogue.js';

const DELAI_SAUVEGARDE = 1000;
const ACTUALISATION = 60000;   // vérification des changements faits ailleurs (ms)
const CLE_MODE = 'cairn-mode';
const etroit = window.matchMedia('(max-width: 760px)');

const $ = (id) => document.getElementById(id);

let annulation = { reinitialiser() {} };   // remplacé par brancherAnnulation (annuler.js)

const etat = {
  notes: [],          // toutes les notes, triées par updated_at décroissant
  courante: null,     // id de la note ouverte
  titreOuverture: '', // titre de la note à son ouverture (pour proposer de mettre à jour les liens)
  filtre: { dossier: '', tags: [], recherche: '', exact: false, titreSeul: false, periode: '' },
  enAttente: {},      // champs modifiés pas encore envoyés
  minuteur: null,
  sauvegarde: null,   // promesse de la sauvegarde en cours
  mode: lireMode(),
  branche: false,
  reseau: { horsLigne: false, enAttente: new Set(), conflits: [] },
  conflitsMontres: new Set(),   // conflits déjà proposés (la fenêtre ne s'ouvre qu'une fois d'elle-même)
};

// ---------- Outils ----------

function lireMode() {
  try {
    const m = localStorage.getItem(CLE_MODE);
    if (m === 'edit' || m === 'split' || m === 'view') return m;
  } catch { /* préférences indisponibles */ }
  return 'split';
}

function ecrireMode(m) {
  try { localStorage.setItem(CLE_MODE, m); } catch { /* tant pis */ }
}


const fmtHeure = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fmtJour = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const fmtJourAn = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

function dateCourte(iso) {
  const d = new Date(iso);
  const maintenant = new Date();
  const jour = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ecart = Math.round((jour(maintenant) - jour(d)) / 86400000);
  if (ecart === 0) return fmtHeure.format(d);
  if (ecart === 1) return 'hier';
  return d.getFullYear() === maintenant.getFullYear() ? fmtJour.format(d) : fmtJourAn.format(d);
}

function trier() {
  etat.notes.sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
}

const noteCourante = () => etat.notes.find((n) => n.id === etat.courante) || null;
const parTitre = (titre) => etat.notes.find((n) => n.title.toLowerCase() === titre.trim().toLowerCase()) || null;
const pluriel = (n, mot) => n + ' ' + mot + (n > 1 ? 's' : '');

function remplacerNote(note) {
  const i = etat.notes.findIndex((n) => n.id === note.id);
  if (i >= 0) etat.notes[i] = note; else etat.notes.unshift(note);
  trier();
}

function etatSauvegarde(html) {
  $('etat-sauvegarde').innerHTML = html;
}

const MESSAGES = {
  'titre-pris': 'Une note porte déjà ce titre : il n\'a pas été enregistré.',
  'titre-vide': 'Le titre ne peut pas être vide.',
  'reseau': 'Serveur injoignable : la note sera enregistrée au retour du réseau.',
  'introuvable': 'Cette note n\'existe plus.',
  'modifiee-ailleurs': 'Cette note a changé sur un autre appareil : copier votre texte, puis recharger la page.',
  'inconnue': 'Erreur inattendue du serveur.',
};

function afficherErreur(code) {
  $('note-message').textContent = MESSAGES[code] || MESSAGES.inconnue;
}

// ---------- Liste et navigation ----------

function afficherListe() {
  // Ordre alphabétique ; les notes dont le titre commence par « _ » (ex. _Accueil) en tête.
  const visibles = filtrer(etat.notes, etat.filtre).sort((a, b) => comparerTitres(a.title, b.title));
  const ul = $('liste-notes');
  ul.replaceChildren();
  for (const n of visibles) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = '#/note/' + n.id;
    a.dataset.id = n.id;
    if (n.id === etat.courante) a.setAttribute('aria-current', 'true');

    const haut = document.createElement('span');
    haut.className = 'ln-haut';
    const nom = document.createElement('span');
    nom.className = 'ln-nom';
    nom.textContent = nomNote(n.title);
    nom.title = n.title;
    if (etat.reseau.enAttente.has(n.id)) {
      const point = document.createElement('span');
      point.className = 'ln-attente';
      point.textContent = ' •';
      point.title = 'pas encore envoyée au serveur';
      nom.append(point);
    }
    const date = document.createElement('span');
    date.className = 'ln-date';
    date.textContent = dateCourte(n.updated_at);
    haut.append(nom, date);

    const ext = document.createElement('span');
    ext.className = 'ln-extrait';
    ext.textContent = extrait(n.content) || '(vide)';
    a.append(haut, ext);

    // Dossier (s'il diffère du dossier affiché) et tags.
    const dossier = normaliserDossier(n.folder);
    const infos = [];
    if (dossier && dossier !== etat.filtre.dossier) infos.push(nomDossier(dossier));
    for (const t of n.tags || []) infos.push('#' + t);
    if (infos.length) {
      const meta = document.createElement('span');
      meta.className = 'ln-meta';
      meta.textContent = infos.join(' ');
      a.append(meta);
    }
    li.append(a);
    ul.append(li);
  }

  const message = $('liste-message');
  if (etat.notes.length === 0) {
    message.hidden = false;
    message.textContent = 'aucune note — « + nouvelle » pour poser la première pierre';
  } else if (visibles.length === 0) {
    message.hidden = false;
    message.textContent = 'aucune note ne correspond';
  } else {
    message.hidden = true;
  }
  $('compte-liste').textContent = pluriel(visibles.length, 'note');
}

function rafraichir() {
  afficherNavigation({ notes: etat.notes, filtre: etat.filtre, surFiltre: changerFiltre, surRenommer: renommerDossier });
  afficherListe();
  $('bouton-filtres').classList.toggle('actif', filtresAvances(etat.filtre) || Boolean(etat.filtre.dossier));
  if (!$('panneau-filtres').hidden) afficherPanneauFiltres();
  const n = tachesOuvertes().length;
  $('menu-taches-compte').textContent = n ? String(n) : '';
  if (!$('vue-taches').hidden) afficherTaches();
  if (!$('vue-graphe').hidden) afficherGraphe();
}

// ---------- Panneau de filtres de la recherche (direction B) ----------

function option(valeur, texte, choisie) {
  const o = document.createElement('option');
  o.value = valeur;
  o.textContent = texte;
  o.selected = choisie;
  return o;
}

function afficherPanneauFiltres() {
  const f = etat.filtre;
  $('pf-dossier').replaceChildren(option('', 'tous', !f.dossier),
    ...listerDossiers(etat.notes).map((d) => option(d, depuisRacine(d), d === f.dossier)));
  $('pf-tags-choisis').replaceChildren(...f.tags.map((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pf-puce';
    b.setAttribute('aria-label', 'Retirer le tag ' + t);
    b.textContent = '#' + t + ' ×';
    b.addEventListener('click', () => changerFiltre({ tags: f.tags.filter((x) => x !== t) }));
    return b;
  }));
  const restants = compterTags(etat.notes).map((t) => t.tag).filter((t) => !f.tags.includes(t));
  $('pf-tag-ajout').replaceChildren(option('', restants.length ? '+ tag' : '—', true), ...restants.map((t) => option(t, '#' + t, false)));
  $('pf-tag-ajout').disabled = !restants.length;
  $('pf-exact').checked = f.exact;
  for (const b of document.querySelectorAll('#pf-dans button')) b.setAttribute('aria-pressed', String((b.dataset.valeur === 'titre') === f.titreSeul));
  for (const b of document.querySelectorAll('#pf-periode button')) b.setAttribute('aria-pressed', String(b.dataset.valeur === f.periode));
  $('pf-compte').textContent = pluriel(filtrer(etat.notes, f).length, 'note');
}

function brancherPanneauFiltres() {
  const bouton = $('bouton-filtres');
  const panneau = $('panneau-filtres');
  const fermer = () => { panneau.hidden = true; bouton.setAttribute('aria-expanded', 'false'); };
  bouton.addEventListener('click', (e) => {
    e.preventDefault();
    const ouvrir = panneau.hidden;
    if (ouvrir) afficherPanneauFiltres();
    panneau.hidden = !ouvrir;
    bouton.setAttribute('aria-expanded', String(ouvrir));
    if (ouvrir) $('pf-dossier').focus();
  });
  $('pf-dossier').addEventListener('change', (e) => changerFiltre({ dossier: e.target.value }));
  $('pf-tag-ajout').addEventListener('change', (e) => { if (e.target.value) changerFiltre({ tags: [...etat.filtre.tags, e.target.value] }); });
  $('pf-exact').addEventListener('change', (e) => changerFiltre({ exact: e.target.checked }));
  $('pf-dans').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) changerFiltre({ titreSeul: b.dataset.valeur === 'titre' }); });
  $('pf-periode').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) changerFiltre({ periode: b.dataset.valeur }); });
  $('pf-effacer').addEventListener('click', () => changerFiltre({ dossier: '', tags: [], exact: false, titreSeul: false, periode: '' }));
  $('pf-fermer').addEventListener('click', () => { fermer(); bouton.focus(); });
  panneau.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); fermer(); bouton.focus(); } });
  document.addEventListener('click', (e) => {
    // (un élément du panneau peut avoir été redessiné entre-temps : il n'est plus dans la page)
    if (!panneau.hidden && e.target.isConnected && !e.target.closest('#panneau-filtres, #bouton-filtres')) fermer();
  });
}

// ---------- Graphe des notes (page à part) ----------

let filtreGraphe = '';
let graphePret = null;   // signature des notes dessinées (pour ne pas tout redessiner sans raison)

function afficherGraphe(force = false) {
  const signature = filtreGraphe + '|' + etat.notes.map((n) => n.id + n.updated_at).join(',');
  if (!force && signature === graphePret) return;
  graphePret = signature;
  const complet = construireGraphe(etat.notes);
  const couleurs = couleursDossiers(complet.noeuds);
  const g = filtrerGraphe(complet, filtreGraphe);
  $('graphe-compte').textContent = pluriel(g.noeuds.length, 'note') + ' · ' + pluriel(g.aretes.length, 'lien');
  // Filtres : tout, chaque dossier de premier niveau, orphelines.
  const racines = [...couleurs.keys()].filter(Boolean);
  const boutons = [['', 'tout'], ...racines.map((r) => [r, depuisRacine(r)]), ['orphelines', 'orphelines']].map(([valeur, texte]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = texte;
    b.setAttribute('aria-pressed', String(valeur === filtreGraphe));
    b.addEventListener('click', () => { filtreGraphe = valeur; afficherGraphe(true); });
    return b;
  });
  $('graphe-filtres').replaceChildren(...boutons);
  $('graphe-legende').replaceChildren(...[...couleurs.entries()].map(([r, c]) => {
    const s = document.createElement('span');
    const pastille = document.createElement('i');
    pastille.style.background = c;
    s.append(pastille, r ? nomDossier(r) : sansDossier());
    return s;
  }));
  $('graphe-bulle').hidden = true;
  $('graphe-vide').hidden = g.noeuds.length > 0;
  dessinerGraphe($('graphe-zone'), g, couleurs, {
    surOuvrir: (id) => { location.hash = '#/note/' + id; },
    surChoix: (nd) => {
      $('graphe-bulle').hidden = !nd;
      if (!nd) return;
      $('graphe-bulle-titre').textContent = nd.titre;
      $('graphe-bulle-infos').textContent = (nd.dossier ? nomDossier(nd.dossier) : sansDossier()) + ' · ' + pluriel(nd.degre, 'lien');
      $('graphe-ouvrir').onclick = () => { location.hash = '#/note/' + nd.id; };
    },
  });
}

// ---------- Tâches ouvertes (page à part) ----------

/** Tâches non cochées de toutes les notes, notes les plus récentes d'abord. */
function tachesOuvertes() {
  const liste = [];
  for (const note of etat.notes) {
    listerTaches(note.content || '').forEach((t, index) => { if (!t.faite) liste.push({ note, index, texte: t.texte }); });
  }
  return liste;
}

function afficherTaches() {
  const taches = tachesOuvertes();
  const notes = new Set(taches.map((t) => t.note.id)).size;
  $('taches-compte').textContent = taches.length ? pluriel(taches.length, 'tâche') + (notes > 1 ? ' · ' + notes + ' notes' : '') : '';
  $('taches-vide').hidden = taches.length > 0;
  $('taches-liste').replaceChildren(...taches.map(({ note, index, texte }) => {
    const li = document.createElement('li');
    li.className = 'tache';
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.setAttribute('aria-label', 'Cocher : ' + texte);
    c.addEventListener('change', () => cocherTache(note.id, index, c));
    const a = document.createElement('a');
    a.className = 'tache-texte';
    a.href = '#/note/' + note.id;
    a.textContent = texte;
    const n = document.createElement('span');
    n.className = 'tache-note';
    n.textContent = note.title;
    li.append(c, a, n);
    return li;
  }));
}

/** Coche la tâche n° `index` de la note (dans son Markdown), enregistre, puis la retire de la liste. */
async function cocherTache(id, index, caseCochee) {
  $('taches-message').textContent = '';
  const note = etat.notes.find((n) => n.id === id);
  const contenu = note && basculerCase(note.content || '', index);
  if (!contenu) { afficherTaches(); return; }
  caseCochee.disabled = true;
  const r = await modifierNote(id, { content: contenu }, { base: note.updated_at }).catch(() => ({ erreur: 'reseau' }));
  if (r.erreur) {
    caseCochee.disabled = false;
    caseCochee.checked = false;
    $('taches-message').textContent = MESSAGES[r.erreur] || MESSAGES.inconnue;
    return;
  }
  remplacerNote(r.note);
  setTimeout(rafraichir, 300);     // le temps de voir la case cochée
}

function changerFiltre(changement) {
  Object.assign(etat.filtre, changement);
  rafraichir();
  // Sur téléphone, choisir un dossier ou un tag ramène à la liste.
  if (etroit.matches && etat.courante && ('dossier' in changement || 'tags' in changement)) location.hash = '#/';
}

// ---------- Note ouverte ----------

function modeEffectif() {
  return etroit.matches && etat.mode === 'split' ? 'view' : etat.mode;
}

function appliquerMode() {
  const m = modeEffectif();
  $('note').dataset.mode = m;
  for (const b of document.querySelectorAll('.bascule button')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  }
}

function majEditeur() {
  const texte = $('note-contenu').value;
  $('editeur-fond').innerHTML = colorer(texte);
  if (modeEffectif() !== 'edit') majApercu();
  $('etat-mots').textContent = pluriel(compterMots(texte), 'mot');
}

let apercuDemande = false;
function majApercu() {
  if (apercuDemande) return;
  apercuDemande = true;
  requestAnimationFrame(() => {
    apercuDemande = false;
    rendreApercu();
  });
}

function rendreApercu() {
  {
    const texte = $('note-contenu').value;
    const apercu = $('note-apercu');
    if (texte.trim()) {
      apercu.innerHTML = rendre(texte);       // rendre() passe toujours par DOMPurify
      apercu.classList.remove('apercu-vide');
      // Cases à cocher cliquables, si elles correspondent une à une aux tâches du Markdown.
      const cases = apercu.querySelectorAll('input[type="checkbox"]');
      if (cases.length === positionsDesCases(texte).length) {
        cases.forEach((c, i) => { c.disabled = false; c.dataset.tache = i; c.setAttribute('aria-label', 'Cocher la tâche'); });
      }
      enrichir(apercu);                       // code coloré et diagrammes mermaid
    } else {
      apercu.textContent = '// note vide';
      apercu.classList.add('apercu-vide');
    }
  }
}

// ---------- Impression / PDF ----------

const fmtDateLongue = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** En-tête de la page imprimée : dossier, tags, date, puis le titre. */
function preparerImpression() {
  const note = noteCourante();
  const entete = $('impression-entete');
  if (!note) { entete.replaceChildren(); return; }
  const infos = [depuisRacine(normaliserDossier(note.folder || '')), (note.tags || []).map((t) => '#' + t).join(' ')]
    .filter((x) => x && x !== '~/');
  const ligne = document.createElement('p');
  ligne.className = 'impression-infos';
  const gauche = document.createElement('span');
  gauche.textContent = infos.join(' · ');
  const droite = document.createElement('span');
  droite.textContent = note.updated_at ? 'modifiée le ' + fmtDateLongue.format(new Date(note.updated_at)) : '';
  ligne.append(gauche, droite);
  const titre = document.createElement('h1');
  titre.className = 'impression-titre';
  titre.textContent = $('note-titre').value || note.title;
  entete.replaceChildren(ligne, titre);
}

/** Imprime la note ouverte (le navigateur propose aussi « Enregistrer en PDF »). */
async function imprimerNote() {
  if (!noteCourante()) return;
  rendreApercu();                                  // aperçu à jour, même en mode edit
  // Laisser le temps au code coloré et aux diagrammes (chargés à la demande) de s'afficher.
  if ($('note-contenu').value.includes('```')) await new Promise((ok) => setTimeout(ok, 800));
  preparerImpression();
  window.print();
}

function afficherLiensEntrants() {
  const note = noteCourante();
  const entrants = liensEntrants(etat.notes, note);
  const ul = $('liens-entrants-liste');
  ul.replaceChildren();
  for (const { note: n, contexte } of entrants) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = '#/note/' + n.id;
    const nom = document.createElement('span');
    nom.textContent = nomNote(n.title);
    const ctx = document.createElement('span');
    ctx.className = 'muet';
    ctx.textContent = ' « ' + (contexte.length > 90 ? contexte.slice(0, 89) + '…' : contexte) + ' »';
    a.append(nom, ctx);
    li.append(a);
    ul.append(li);
  }
  $('liens-entrants').hidden = entrants.length === 0;
  $('liens-entrants-titre').textContent = '← LIENS ENTRANTS (' + entrants.length + ')';
  $('etat-liens').textContent = !note ? ''
    : entrants.length ? '← ' + pluriel(entrants.length, 'lien') + ' entrant' + (entrants.length > 1 ? 's' : '')
      : '← aucun lien entrant';
}

function afficherNote(note) {
  $('note-vide').hidden = Boolean(note);
  $('note').hidden = !note;
  $('note-message').textContent = '';
  $('note-renommage').hidden = true;
  if (!note) {
    $('etat-mots').textContent = '';
    $('etat-liens').textContent = '';
    return;
  }
  etat.titreOuverture = note.title;
  $('note-titre').value = note.title;
  $('note-titre').removeAttribute('aria-invalid');
  $('note-contenu').value = note.content;
  annulation.reinitialiser();      // Ctrl+Z ne remonte pas dans la note précédente
  afficherMeta(note, slug(note.title) + '.md');
  appliquerMode();
  majEditeur();
  majApercu();
  afficherLiensEntrants();
  etatSauvegarde('<span class="ok">●</span> enregistré');
}

// ---------- Sauvegarde ----------

function planifierSauvegarde() {
  etatSauvegarde('<span class="accent">○</span> modifié');
  clearTimeout(etat.minuteur);
  etat.minuteur = setTimeout(sauvegarder, DELAI_SAUVEGARDE);
}

/** Envoie les modifications en attente. Renvoie quand tout est enregistré (ou a échoué). */
async function sauvegarder() {
  clearTimeout(etat.minuteur);
  etat.minuteur = null;
  if (etat.sauvegarde) await etat.sauvegarde;     // une seule sauvegarde à la fois
  const id = etat.courante;
  const champs = etat.enAttente;
  if (!id || Object.keys(champs).length === 0) return;
  etat.enAttente = {};

  etat.sauvegarde = (async () => {
    etatSauvegarde('<span class="accent">…</span> enregistrement');
    // base : la version que cet appareil connaît ; si la note a changé ailleurs depuis, conflit.
    const base = etat.notes.find((n) => n.id === id)?.updated_at;
    const envoyer = (c) => modifierNote(id, c, { base }).catch(() => ({ erreur: 'reseau' }));
    let r = await envoyer(champs);
    let titreRefuse = false;

    if (r.erreur === 'titre-pris' && 'title' in champs) {
      titreRefuse = true;
      afficherErreur('titre-pris');
      $('note-titre').setAttribute('aria-invalid', 'true');
      const { title, ...reste } = champs;
      if (Object.keys(reste).length === 0) {
        etatSauvegarde('<span class="erreur">!</span> titre refusé');
        return;
      }
      r = await envoyer(reste);
    }

    if (r.erreur) {
      // Les champs repartent en attente pour un prochain essai (sauf un titre refusé).
      etat.enAttente = { ...champs, ...etat.enAttente };
      if (titreRefuse) delete etat.enAttente.title;
      afficherErreur(r.erreur);
      etatSauvegarde('<span class="erreur">!</span> non enregistré');
      if (r.erreur === 'reseau') etat.minuteur = setTimeout(sauvegarder, 5000);
      return;
    }

    remplacerNote(r.note);
    rafraichir();
    if (!titreRefuse) {
      $('note-titre').removeAttribute('aria-invalid');
      $('note-message').textContent = '';
    }
    if (etat.courante === id) {
      if ('title' in champs && !titreRefuse) {
        majNomFichier(slug(r.note.title) + '.md');
        proposerRenommageLiens();
        afficherLiensEntrants();
      }
      if ('content' in champs) majApercu();        // les liens [[…]] peuvent avoir changé de cible
    }
    if (r.conflit) {
      etatSauvegarde('<span class="erreur">!</span> modifiée ailleurs : à régler');
      return;
    }
    if (Object.keys(etat.enAttente).length === 0) {
      etatSauvegarde(titreRefuse
        ? '<span class="erreur">!</span> titre refusé'
        : r.local
          ? '<span class="accent">●</span> enregistré sur l\'appareil'
          : '<span class="ok">●</span> enregistré ' + fmtHeure.format(new Date(r.note.updated_at)));
    }
  })();

  try { await etat.sauvegarde; } finally { etat.sauvegarde = null; }
}

// ---------- Renommages ----------

/** Après un changement de titre : proposer de mettre à jour les [[ancien titre]] des autres notes. */
function proposerRenommageLiens() {
  const note = noteCourante();
  const ancien = etat.titreOuverture;
  if (!note || !ancien || ancien.toLowerCase() === note.title.toLowerCase()) {
    $('note-renommage').hidden = true;
    return;
  }
  const citantes = etat.notes.filter((n) => n.id !== note.id && cite(n.content, ancien));
  if (!citantes.length) {
    etat.titreOuverture = note.title;
    $('note-renommage').hidden = true;
    return;
  }
  $('renommage-texte').textContent = pluriel(citantes.length, 'note') + ' cite' + (citantes.length > 1 ? 'nt' : '')
    + ' [[' + ancien + ']]. Mettre à jour vers [[' + note.title + ']] ?';
  $('note-renommage').hidden = false;
}

async function mettreAJourLiens() {
  const note = noteCourante();
  if (!note) return;
  const ancien = etat.titreOuverture;
  const nouveau = note.title;
  $('note-renommage').hidden = true;
  const citantes = etat.notes.filter((n) => n.id !== note.id && cite(n.content, ancien));
  let echecs = 0;
  for (const n of citantes) {
    const r = await modifierNote(n.id, { content: remplacerLien(n.content, ancien, nouveau) }).catch(() => ({ erreur: 'reseau' }));
    if (r.erreur) echecs++; else remplacerNote(r.note);
  }
  etat.titreOuverture = nouveau;
  rafraichir();
  afficherLiensEntrants();
  $('note-message').textContent = echecs
    ? pluriel(echecs, 'note') + ' n\'ont pas pu être mises à jour.'
    : '';
  etatSauvegarde('<span class="ok">●</span> ' + pluriel(citantes.length - echecs, 'lien') + ' mis à jour');
}

async function renommerDossier(ancien) {
  const saisi = await demander({
    commande: '$ mv', nom: nomDossier(ancien),
    texte: 'Nouveau chemin du dossier. Ses sous-dossiers suivent.',
    champ: 'nouveau chemin', valeur: ancien, ok: 'renommer',
  });
  if (saisi === null) return;
  const nouveau = dossierExistant(saisi, etat.notes);
  if (!nouveau || nouveau === ancien) return;

  await sauvegarder();
  const concernees = etat.notes.filter((n) => dansDossier(normaliserDossier(n.folder), ancien));
  let echecs = 0;
  etatSauvegarde('<span class="accent">…</span> déplacement');
  for (const n of concernees) {
    const dossier = nouveau + normaliserDossier(n.folder).slice(ancien.length);
    const r = await modifierNote(n.id, { folder: dossier }).catch(() => ({ erreur: 'reseau' }));
    if (r.erreur) echecs++; else remplacerNote(r.note);
  }
  etat.filtre.dossier = nouveau;
  rafraichir();
  const note = noteCourante();
  if (note) afficherMeta(note, slug(note.title) + '.md');
  etatSauvegarde(echecs
    ? '<span class="erreur">!</span> ' + pluriel(echecs, 'note') + ' non déplacée' + (echecs > 1 ? 's' : '')
    : '<span class="ok">●</span> ' + pluriel(concernees.length, 'note') + ' déplacée' + (concernees.length > 1 ? 's' : ''));
}

// ---------- Actions ----------

function titreLibre() {
  const pris = new Set(etat.notes.map((n) => n.title.toLowerCase()));
  if (!pris.has('sans titre')) return 'sans titre';
  let i = 2;
  while (pris.has('sans titre ' + i)) i++;
  return 'sans titre ' + i;
}

async function ouvrirNouvelle(champs, { focusTitre, curseur = null }) {
  await sauvegarder();
  const r = await creerNote({ content: '', ...champs }).catch(() => ({ erreur: 'reseau' }));
  if (r.erreur) {
    alert(MESSAGES[r.erreur] || MESSAGES.inconnue);
    return;
  }
  remplacerNote(r.note);
  if (modeEffectif() === 'view') { etat.mode = 'edit'; ecrireMode('edit'); }
  location.hash = '#/note/' + r.note.id;
  // Attendre que le routeur ait affiché la note (sur un appareil lent, il passe après
  // l'image suivante, et un champ encore caché ne prend pas le focus).
  const id = r.note.id;
  await new Promise((ok) => {
    const essai = (n) => ((etat.courante === id && !$('note').hidden) || n > 300 ? ok() : requestAnimationFrame(() => essai(n + 1)));
    essai(0);
  });
  const champ = focusTitre ? $('note-titre') : $('note-contenu');
  champ.focus();
  if (focusTitre) champ.select();
  else if (curseur !== null) champ.setSelectionRange(curseur, curseur);
}

// ---------- Note du jour ----------

/** Menu sous ◷ : aujourd'hui, demain, après-demain, ou une date choisie. */
function brancherMenuJour() {
  const bouton = $('bouton-jour');
  const menu = $('menu-jour');
  const fermer = () => { menu.hidden = true; bouton.setAttribute('aria-expanded', 'false'); };
  const dans = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  bouton.addEventListener('click', () => {
    const ouvrir = menu.hidden;
    if (ouvrir) {
      for (const b of menu.querySelectorAll('[data-decalage]')) b.querySelector('span').textContent = dateDuJour(dans(Number(b.dataset.decalage)));
      $('jour-choisi').value = '';
    }
    menu.hidden = !ouvrir;
    bouton.setAttribute('aria-expanded', String(ouvrir));
    // Sur téléphone, le menu prend la largeur de l'écran sous le bouton (sinon il déborde à gauche).
    menu.style.top = etroit.matches ? (bouton.getBoundingClientRect().bottom + 6) + 'px' : '';
    if (ouvrir) menu.querySelector('button').focus();
  });
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-decalage]');
    if (!b) return;
    fermer();
    noteDuJour(dans(Number(b.dataset.decalage)));
  });
  $('jour-choisi').addEventListener('change', (e) => {
    const [a, m, j] = (e.target.value || '').split('-').map(Number);
    if (!a || !m || !j) return;
    fermer();
    noteDuJour(new Date(a, m - 1, j));
  });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); fermer(); bouton.focus(); } });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.zone-jour')) fermer(); });
}

const MODELE_JOUR = '## À faire\n- [ ] \n\n## Notes\n';

/** Date locale au format 2026-11-06. */
function dateDuJour(d = new Date()) {
  const deux = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + deux(d.getMonth() + 1) + '-' + deux(d.getDate());
}

/** Ouvre la note d'un jour (titre = date, aujourd'hui par défaut), ou la crée dans journal/ avec le petit modèle. */
async function noteDuJour(jour = new Date()) {
  const titre = dateDuJour(jour);
  const existante = parTitre(titre);
  if (existante) { location.hash = '#/note/' + existante.id; return; }
  await ouvrirNouvelle({
    title: titre,
    folder: dossierExistant('journal', etat.notes) || 'journal',
    tags: ['a-trier'],
    content: MODELE_JOUR,
  }, { focusTitre: false, curseur: MODELE_JOUR.indexOf('- [ ] ') + 6 });
}

function nouvelleNote() {
  // La note naît dans le dossier et avec le tag affichés.
  return ouvrirNouvelle({
    title: titreLibre(),
    folder: etat.filtre.dossier,
    tags: [...etat.filtre.tags],
  }, { focusTitre: true });
}

async function creerDepuisLien(titre) {
  const existante = parTitre(titre);
  if (existante) { location.hash = '#/note/' + existante.id; return; }
  const ok = await demander({
    commande: '$ touch', nom: nomNote(titre),
    texte: '« ' + titre + ' » n\'existe pas encore. Créer la note ?', ok: 'créer',
  });
  if (!ok) return;
  const courante = noteCourante();
  await ouvrirNouvelle({ title: titre, folder: courante ? courante.folder : etat.filtre.dossier }, { focusTitre: false });
}

/** Ouvre l'historique de la note (après avoir enregistré la frappe en cours). */
async function ouvrirLog() {
  await sauvegarder();
  const note = noteCourante();
  if (!note) return;
  ouvrirHistorique(note, (restauree) => {
    remplacerNote(restauree);
    rafraichir();
    if (etat.courante === restauree.id) afficherNote(restauree);
  });
}

async function demanderSuppression() {
  const note = noteCourante();
  if (!note) return;
  const ok = await demander({
    commande: '$ rm', nom: nomNote(note.title),
    texte: 'Supprimer définitivement cette note et son historique ? Penser à exporter avant en cas de doute.',
    ok: 'supprimer', danger: true,
  });
  if (!ok) return;

  clearTimeout(etat.minuteur);
  etat.enAttente = {};
  if (etat.sauvegarde) await etat.sauvegarde;
  const r = await supprimerNote(note.id).catch(() => ({ erreur: 'reseau' }));
  if (r.erreur) { afficherErreur(r.erreur); return; }
  etat.notes = etat.notes.filter((n) => n.id !== note.id);
  etat.courante = null;
  location.hash = '#/';
  router();
}

// ---------- Palette « lier une note » ----------

/**
 * Ouvre la palette ; le lien choisi remplace le texte entre `debut` et `fin`.
 * Sans choix, rien ne change et le curseur revient où il était.
 */
function lierNote(debut, fin, requete = '') {
  const zone = $('note-contenu');
  let insere = false;
  ouvrirPalette({
    requete,
    surChoix: (titre) => {
      // Si des ]] suivent déjà (fermeture automatique), on les remplace aussi.
      const fermeDeja = zone.value.slice(fin, fin + 2) === ']]';
      zone.focus();
      zone.setRangeText('[[' + titre + ']]', debut, fermeDeja ? fin + 2 : fin, 'end');
      insere = true;
      zone.dispatchEvent(new Event('input'));
    },
    surFermeture: () => {
      zone.focus();
      if (!insere) zone.selectionStart = zone.selectionEnd = fin;
    },
  });
}

/** Bouton [[ ]] ou Ctrl+Maj+L : la sélection éventuelle sert de recherche et est remplacée. */
function lierSelection() {
  if (!etat.courante) return;
  if (modeEffectif() === 'view') { etat.mode = etroit.matches ? 'edit' : 'split'; ecrireMode(etat.mode); appliquerMode(); }
  const zone = $('note-contenu');
  const { selectionStart: d, selectionEnd: f } = zone;
  const choisi = zone.value.slice(d, f);
  lierNote(d, f, choisi.includes('\n') ? '' : choisi.trim());
}

// ---------- Menu, export et import ----------

function fermerMenu() {
  $('menu-principal').hidden = true;
  $('bouton-menu').setAttribute('aria-expanded', 'false');
}

async function exporter() {
  await sauvegarder();
  etatSauvegarde('<span class="accent">…</span> export');
  try {
    const n = await lancerExport(etat.notes);
    etatSauvegarde('<span class="ok">●</span> ' + pluriel(n, 'note') + ' exportée' + (n > 1 ? 's' : ''));
  } catch {
    etatSauvegarde('<span class="erreur">!</span> export impossible (bibliothèque injoignable ?)');
  }
}

async function importer(fichiers) {
  await sauvegarder();
  await lancerImport(fichiers, {
    notes: etat.notes,
    surFin: async () => {
      // On recharge tout depuis le serveur : c'est lui qui fait foi.
      const r = await listerNotes().catch(() => ({ erreur: 'reseau' }));
      if (r.erreur) return;
      etat.notes = r.notes;
      trier();
      rafraichir();
      const note = noteCourante();
      if (etat.courante && !note) { location.hash = '#/'; return; }
      if (note) afficherNote(note);
    },
  });
}

function brancherMenu() {
  const bouton = $('bouton-menu');
  const menu = $('menu-principal');
  const elements = () => [...menu.querySelectorAll('[role="menuitem"]')].filter((b) => b.offsetParent !== null);
  bouton.addEventListener('click', () => {
    const ouvrir = menu.hidden;
    menu.hidden = !ouvrir;
    bouton.setAttribute('aria-expanded', String(ouvrir));
    if (ouvrir) elements()[0]?.focus();
  });
  menu.addEventListener('keydown', (e) => {
    const liste = elements();
    const i = liste.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); liste[(i + 1) % liste.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); liste[(i - 1 + liste.length) % liste.length].focus(); }
    if (e.key === 'Escape') { e.preventDefault(); fermerMenu(); bouton.focus(); }
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.menu-zone')) fermerMenu(); });
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-menu]');
    if (!item) return;
    fermerMenu();
    const action = item.dataset.menu;
    if (action === 'export') exporter();
    if (action === 'imprimer') imprimerNote();
    if (action === 'taches') location.hash = '#/taches';
    if (action === 'graphe') location.hash = '#/graphe';
    if (action === 'historique') ouvrirLog();
    if (action === 'import') $('import-fichier').click();
    if (action === 'import-dossier') $('import-dossier').click();
    if (action === 'apparence') ouvrirApparence();
    if (action === 'theme') document.querySelector('.barre-haut [data-action="theme"]').click();
    if (action === 'logout') $('bouton-deconnexion').click();
  });
  for (const id of ['import-fichier', 'import-dossier']) {
    $(id).addEventListener('change', async () => {
      const fichiers = [...$(id).files];
      $(id).value = '';                 // pour pouvoir rechoisir le même fichier
      if (fichiers.length) await importer(fichiers);
    });
  }
}

// ---------- Routage ----------

async function router() {
  const m = location.hash.match(/^#\/note\/([0-9a-f-]+)$/i);
  const id = m ? m[1] : null;
  const taches = location.hash === '#/taches';
  const graphe = location.hash === '#/graphe';

  if (id !== etat.courante) {
    await sauvegarder();
    etat.courante = id;
    if (id && !noteCourante()) {
      history.replaceState(null, '', '#/');
      etat.courante = null;
    }
    afficherNote(noteCourante());
  }
  $('vue-taches').hidden = !taches;
  $('vue-graphe').hidden = !graphe;
  $('menu-imprimer').hidden = !etat.courante;
  if (taches) { $('note-vide').hidden = true; afficherTaches(); }
  else if (graphe) { $('note-vide').hidden = true; requestAnimationFrame(() => afficherGraphe(true)); }
  else if (!etat.courante) $('note-vide').hidden = false;
  $('ecran-appli').dataset.vue = etat.courante || taches || graphe ? 'note' : 'liste';
  afficherListe();
}

// ---------- Branchement ----------

function brancher() {
  if (etat.branche) return;
  etat.branche = true;

  definirResolveur((titre) => parTitre(titre)?.id || null);

  window.addEventListener('hashchange', router);
  $('bouton-nouvelle').addEventListener('click', nouvelleNote);
  brancherMenuJour();
  brancherPanneauFiltres();
  window.addEventListener('beforeprint', preparerImpression);   // aussi pour Ctrl+P
  $('bouton-supprimer').addEventListener('click', demanderSuppression);
  $('bouton-historique').addEventListener('click', ouvrirLog);
  brancherHistorique();
  $('renommage-oui').addEventListener('click', mettreAJourLiens);
  $('renommage-non').addEventListener('click', () => {
    etat.titreOuverture = noteCourante()?.title || '';
    $('note-renommage').hidden = true;
  });
  $('bouton-effacer-filtres').addEventListener('click', () => {
    $('recherche').value = '';
    changerFiltre({ dossier: '', tags: [], recherche: '', exact: false, titreSeul: false, periode: '' });
  });

  // Menu ⋯ : export, import (et, sur téléphone, thème et déconnexion).
  brancherMenu();
  brancherImport();
  brancherSync();
  brancherInstallation();
  document.addEventListener('cairn-sync', surSynchro);
  $('etat-reseau').addEventListener('click', () => {
    if (etat.reseau.conflits.length) sauvegarder().then(() => regler(etat.reseau.conflits, recharger));
  });

  // Recherche dans les titres et le contenu.
  const recherche = $('recherche');
  recherche.addEventListener('input', () => {
    etat.filtre.recherche = recherche.value;
    rafraichir();
    if (etroit.matches && etat.courante) location.hash = '#/';
  });
  recherche.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { recherche.value = ''; etat.filtre.recherche = ''; rafraichir(); recherche.blur(); }
    if (e.key === 'Enter') {
      const premier = document.querySelector('#liste-notes a');
      if (premier) { e.preventDefault(); location.hash = premier.getAttribute('href'); }
    }
  });

  // Dossier et tags de la note.
  brancherMeta({
    dossiers: () => listerDossiers(etat.notes),
    tags: () => compterTags(etat.notes).map((t) => t.tag),
    resoudreDossier: (chemin) => dossierExistant(chemin, etat.notes),
    surDossier: (folder) => { etat.enAttente.folder = folder; sauvegarder(); },
    surTags: (tags) => { etat.enAttente.tags = tags; sauvegarder(); },
  });

  // Contenu. Taper [[ ouvre la palette « lier une note ».
  const zone = $('note-contenu');
  annulation = brancherAnnulation(zone);
  brancherPalette({ notes: () => etat.notes, courante: noteCourante });
  // Entrée dans une liste (- , - [ ] , 1. ) : la puce continue à la ligne suivante.
  zone.addEventListener('beforeinput', (e) => {
    if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
    const r = continuerListe(zone.value, zone.selectionStart, zone.selectionEnd);
    if (!r) return;
    e.preventDefault();
    zone.setSelectionRange(r.debut, r.fin);
    // execCommand garde l'annulation (Ctrl+Z) ; sinon, remplacement direct.
    const fait = r.texte ? document.execCommand('insertText', false, r.texte) : document.execCommand('delete');
    if (!fait) {
      zone.setRangeText(r.texte, r.debut, r.fin, 'end');
      zone.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  zone.addEventListener('input', (e) => {
    etat.enAttente.content = zone.value;
    majEditeur();
    planifierSauvegarde();
    const c = zone.selectionStart;
    const frappe = /^insert(Text|CompositionText|ReplacementText)$/.test(e.inputType || '');
    if (frappe && zone.selectionEnd === c
        && zone.value.slice(c - 2, c) === '[[' && zone.value[c - 3] !== '[') {
      lierNote(c - 2, c);
    }
  });
  $('bouton-lier').addEventListener('click', lierSelection);

  // Titre.
  $('note-titre').addEventListener('input', () => {
    const t = $('note-titre').value.trim();
    $('note-titre').removeAttribute('aria-invalid');
    if (!t) {
      delete etat.enAttente.title;
      afficherErreur('titre-vide');
      return;
    }
    $('note-message').textContent = '';
    etat.enAttente.title = t;
    planifierSauvegarde();
  });
  $('note-titre').addEventListener('blur', () => {
    const note = noteCourante();
    if (note && !$('note-titre').value.trim()) {
      $('note-titre').value = note.title;      // titre vide : on remet l'ancien
      $('note-message').textContent = '';
    }
  });
  $('note-titre').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('note-contenu').focus(); }
  });

  // Liens [[…]] de l'aperçu vers une note qui n'existe pas encore.
  brancherCopie($('note-apercu'));
  // En split, l'aperçu suit le défilement de l'éditeur (et l'inverse).
  brancherDefilement(() => modeEffectif() === 'split');
  // Changer de style ou de luminosité : noms affichés, diagrammes et graphe aux bonnes couleurs.
  document.addEventListener('cairn-theme', () => {
    rafraichir();
    if (etat.courante) { majEditeur(); majApercu(); afficherLiensEntrants(); }
  });
  // Style « page nue » : les dossiers sont dans un volet ouvert par ☰.
  const volet = (ouvert) => {
    $('ecran-appli').classList.toggle('volet-ouvert', ouvert);
    $('bouton-dossiers').setAttribute('aria-expanded', String(ouvert));
  };
  $('bouton-dossiers').addEventListener('click', () => volet(!$('ecran-appli').classList.contains('volet-ouvert')));
  document.addEventListener('click', (e) => {
    const dehors = !e.target.closest('#col-dossiers, #bouton-dossiers, dialog');
    if (e.target.isConnected && (dehors || e.target.closest('#col-dossiers .ligne-nav, #col-dossiers .puce-tag'))) volet(false);
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) volet(false); });
  // Cocher une case de l'aperçu : « - [ ] » ↔ « - [x] » dans le Markdown, enregistré aussitôt.
  $('note-apercu').addEventListener('change', (e) => {
    const c = e.target.closest('input[data-tache]');
    if (!c) return;
    const zone = $('note-contenu');
    const p = positionsDesCases(zone.value)[Number(c.dataset.tache)];
    if (p === undefined) { c.checked = !c.checked; return; }
    const [debut, fin] = [zone.selectionStart, zone.selectionEnd];
    zone.setRangeText(zone.value[p] === ' ' ? 'x' : ' ', p, p + 1);
    zone.setSelectionRange(debut, fin);
    zone.dispatchEvent(new Event('input', { bubbles: true }));
    sauvegarder();
  });
  $('note-apercu').addEventListener('click', (e) => {
    const a = e.target.closest('a.lien-absent');
    if (!a) return;
    e.preventDefault();
    creerDepuisLien(a.dataset.titre || a.textContent);
  });

  for (const b of document.querySelectorAll('.bascule button')) {
    b.addEventListener('click', () => {
      etat.mode = b.dataset.mode;
      ecrireMode(etat.mode);
      appliquerMode();
      majApercu();
    });
  }
  etroit.addEventListener('change', appliquerMode);

  document.addEventListener('keydown', (e) => {
    if ($('ecran-appli').hidden || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); sauvegarder(); }
    if (k === 'l' && e.shiftKey) { e.preventDefault(); lierSelection(); }
    if (k === 'k') { e.preventDefault(); if (etroit.matches && etat.courante) location.hash = '#/'; recherche.focus(); recherche.select(); }
  });
  // Ne rien perdre en quittant ou en changeant d'onglet ; au retour, reprendre ce qui a changé ailleurs.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sauvegarder(); else actualiser(); });
  window.addEventListener('focus', actualiser);
  setInterval(actualiser, ACTUALISATION);
  window.addEventListener('pagehide', () => { sauvegarder(); });
}

// ---------- Hors ligne et synchronisation ----------

let minuteurSynchronisees = null;

function afficherReseau(extra = {}) {
  const b = $('etat-reseau');
  const { horsLigne, enAttente, conflits } = etat.reseau;
  b.classList.remove('etat-conflit');
  b.disabled = true;
  if (conflits.length) {
    b.innerHTML = '<span class="erreur">!</span> ' + pluriel(conflits.length, 'conflit') + ' à régler';
    b.classList.add('etat-conflit');
    b.disabled = false;
  } else if (horsLigne) {
    b.innerHTML = '<span class="accent">○</span> hors ligne' + (enAttente.size ? ' · ' + enAttente.size + ' en attente' : '');
  } else if (enAttente.size) {
    b.innerHTML = '<span class="accent">○</span> ' + enAttente.size + ' en attente';
  } else if (extra.synchronisees) {
    b.innerHTML = '<span class="ok">●</span> ' + pluriel(extra.synchronisees, 'note') + ' synchronisée' + (extra.synchronisees > 1 ? 's' : '');
    clearTimeout(minuteurSynchronisees);
    minuteurSynchronisees = setTimeout(() => { if (!etat.reseau.horsLigne && !etat.reseau.enAttente.size && !etat.reseau.conflits.length) b.hidden = true; }, 6000);
    b.hidden = false;
    return;
  } else {
    b.hidden = true;
    return;
  }
  b.hidden = false;
}

/**
 * Reprend les notes modifiées ou supprimées sur un autre appareil (au retour au premier plan,
 * et toutes les 60 s tant que Cairn est affiché). Requête légère : id et dates, puis le contenu
 * des seules notes changées. La note ouverte n'est remplacée que si rien n'attend d'être enregistré.
 */
/** Une frappe sur la note ouverte attend-elle d'être enregistrée ? */
const frappeEnCours = () => Boolean(etat.sauvegarde || etat.minuteur || Object.keys(etat.enAttente).length);

/** Réaffiche la note ouverte avec sa nouvelle version, en gardant le curseur. */
function reafficherOuverte(note) {
  const zone = $('note-contenu');
  const avait = document.activeElement === zone;
  const [debut, fin] = [zone.selectionStart, zone.selectionEnd];
  afficherNote(note);
  if (avait) { zone.focus(); zone.setSelectionRange(debut, fin); }
}

let actualisation = null;
let derniereActualisation = 0;
async function actualiser() {
  if ($('ecran-appli').hidden || document.visibilityState !== 'visible' || navigator.onLine === false) return;
  if (actualisation || Date.now() - derniereActualisation < 2000) return;
  derniereActualisation = Date.now();
  actualisation = (async () => {
    const connues = new Map(etat.notes.map((n) => [n.id, n.updated_at]));
    const r = await changementsServeur(connues).catch(() => null);
    if (!r || (!r.modifiees.length && !r.supprimees.length)) return;
    // Note ouverte avec une frappe pas encore enregistrée : on n'y touche pas (la sauvegarde verra le conflit).
    const occupee = (id) => id === etat.courante && frappeEnCours();
    let courante = null;
    for (const n of r.modifiees) {
      const ici = etat.notes.find((x) => x.id === n.id);
      if ((ici && ici.updated_at !== connues.get(n.id)) || occupee(n.id)) continue;   // changée ici entre-temps
      remplacerNote(n);
      if (n.id === etat.courante) courante = n;
    }
    let ouverteSupprimee = false;
    for (const id of r.supprimees) {
      if (occupee(id)) continue;
      etat.notes = etat.notes.filter((x) => x.id !== id);
      if (id === etat.courante) ouverteSupprimee = true;
    }
    rafraichir();
    if (ouverteSupprimee) { location.hash = '#/'; return; }
    if (courante) {
      reafficherOuverte(courante);
      etatSauvegarde('<span class="accent">↻</span> mise à jour depuis un autre appareil');
    }
  })();
  try { await actualisation; } finally { actualisation = null; }
}

/** Recharge les notes (après une synchronisation ou un conflit réglé) sans toucher à la saisie en cours. */
async function recharger() {
  const r = await listerNotes().catch(() => ({ erreur: 'reseau' }));
  if (r.erreur) return;
  etat.notes = r.notes;
  trier();
  rafraichir();
  const note = noteCourante();
  if (etat.courante && !note) { location.hash = '#/'; return; }
  // La note ouverte n'est remplacée que si aucune frappe n'attend d'être enregistrée.
  if (note && !frappeEnCours()) reafficherOuverte(note);
}

function surSynchro(e) {
  const d = e.detail;
  const avant = etat.reseau.enAttente;
  etat.reseau = { horsLigne: d.horsLigne, enAttente: new Set(d.enAttente), conflits: d.conflits };
  afficherReseau(d);
  if (avant.size !== etat.reseau.enAttente.size || [...avant].some((id) => !etat.reseau.enAttente.has(id))) afficherListe();
  if (d.synchronisees) recharger();
  // Nouveau conflit : la fenêtre s'ouvre d'elle-même une fois ; ensuite, via la barre d'état.
  const nouveaux = d.conflits.filter((c) => !etat.conflitsMontres.has(c.id));
  if (nouveaux.length && !$('dialogue-sync').open && !$('ecran-appli').hidden) {
    for (const c of d.conflits) etat.conflitsMontres.add(c.id);
    sauvegarder().then(() => regler(d.conflits, recharger));
  }
}

/** Avant de se déconnecter : enregistrer, prévenir si des modifications n'ont pas pu partir. */
export async function avantDeconnexion() {
  await sauvegarder();
  const n = modificationsEnAttente();
  if (n) {
    const ok = await demander({
      commande: '$ logout', nom: '',
      texte: pluriel(n, 'note') + ' modifiée' + (n > 1 ? 's' : '') + ' hors ligne n\'' + (n > 1 ? 'ont' : 'a') + ' pas encore été envoyée' + (n > 1 ? 's' : '')
        + ' au serveur. En vous déconnectant, ces modifications seront perdues.',
      ok: 'se déconnecter quand même', danger: true,
    });
    if (!ok) return false;
  }
  await fermerCopie();
  return true;
}

/** Appelée à chaque connexion. */
export async function demarrerAppli(utilisateur) {
  brancher();
  await ouvrirCopie(utilisateur.id);
  etat.courante = null;
  etat.enAttente = {};
  etat.filtre = { dossier: '', tags: [], recherche: '', exact: false, titreSeul: false, periode: '' };
  $('recherche').value = '';
  $('liste-message').hidden = false;
  $('liste-message').innerHTML = 'chargement<span class="curseur">_</span>';
  $('liste-notes').replaceChildren();
  afficherNote(null);

  const r = await listerNotes().catch(() => ({ erreur: 'reseau' }));
  if (r.erreur) {
    $('liste-message').textContent = MESSAGES[r.erreur] || MESSAGES.inconnue;
    return;
  }
  etat.notes = r.notes;
  trier();
  rafraichir();
  await router();
  setTimeout(proposerInstallation, 3000);
}

/** Appelée à la déconnexion : on oublie tout ce qui est en mémoire. */
export function arreterAppli() {
  clearTimeout(etat.minuteur);
  etat.notes = [];
  etat.courante = null;
  etat.enAttente = {};
  $('liste-notes').replaceChildren();
  afficherNote(null);
  for (const id of ['arbre', 'nuage-tags', 'ariane', 'sous-dossiers', 'tags-mobile']) $(id).replaceChildren();
  etat.reseau = { horsLigne: false, enAttente: new Set(), conflits: [] };
  etat.conflitsMontres.clear();
  $('etat-reseau').hidden = true;
  $('carte-installation').hidden = true;
}
