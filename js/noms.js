// Noms affichés selon le style : façon fichiers en « terminal » (note.md, ~/dossier/),
// vrais titres et noms de dossiers dans les styles sobres (« papier » et « page »).
import { slug } from './export.js';

export function estSobre() {
  return document.documentElement.classList.contains('sobre');
}

export const nomNote = (titre) => (estSobre() ? titre : slug(titre) + '.md');
export const nomDossier = (nom) => (estSobre() ? nom.replaceAll('/', ' / ') : nom + '/');
/** Dossier écrit depuis la racine, sans barre finale : ~/travail ou travail. */
export const depuisRacine = (chemin) => (estSobre() ? chemin.replaceAll('/', ' / ') : '~/' + chemin);
/** La racine : toutes les notes (navigation) ou les notes sans dossier (infos d'une note). */
export const nomRacine = () => (estSobre() ? 'Toutes les notes' : '~/');
export const sansDossier = () => (estSobre() ? 'Sans dossier' : '~/');
