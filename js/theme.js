// Apparence : style (terminal, papier, page) et luminosité (sombre, clair), deux réglages indépendants.
// Le choix initial est posé par le script inline du <head>, qui définit aussi window.CAIRN_STYLES.
const CLE_LUMIERE = 'cairn-theme';
const CLE_STYLE = 'cairn-style';
const STYLES = window.CAIRN_STYLES;
const racine = document.documentElement;
const $ = (id) => document.getElementById(id);

const lumiereActuelle = () => (racine.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
const styleActuel = () => (Object.hasOwn(STYLES, racine.getAttribute('data-style')) ? racine.getAttribute('data-style') : 'terminal');

function appliquer(style, lumiere) {
  window.cairnPolice(style);
  racine.setAttribute('data-style', style);
  racine.classList.toggle('sobre', style !== 'terminal');
  racine.setAttribute('data-theme', lumiere);
  $('recherche').placeholder = style === 'terminal' ? 'grep notes…' : 'Rechercher';
  $('note-dossier').placeholder = style === 'terminal' ? '(racine)' : 'Sans dossier';
  document.querySelector('meta[name="theme-color"]').setAttribute('content', STYLES[style][lumiere]);
  for (const b of document.querySelectorAll('[data-action="theme"]')) {
    b.textContent = lumiere === 'dark' ? '☾' : '☀';
    b.setAttribute('aria-label', lumiere === 'dark' ? 'Passer au thème clair' : 'Passer au thème sombre');
  }
  for (const b of document.querySelectorAll('[data-style-choix]')) b.setAttribute('aria-pressed', String(b.dataset.styleChoix === style));
  for (const b of document.querySelectorAll('[data-lumiere]')) b.setAttribute('aria-pressed', String(b.dataset.lumiere === lumiere));
}

function choisir(style, lumiere) {
  appliquer(style, lumiere);
  try {
    localStorage.setItem(CLE_STYLE, style);
    localStorage.setItem(CLE_LUMIERE, lumiere);
  } catch { /* stockage indisponible : le choix n'est pas retenu */ }
  document.dispatchEvent(new CustomEvent('cairn-theme', { detail: { style, lumiere } }));
}

export function ouvrirApparence() {
  for (const style of Object.keys(STYLES)) window.cairnPolice(style);   // les échantillons « Aa »
  $('dialogue-apparence').showModal();
}

export function brancherTheme() {
  appliquer(styleActuel(), lumiereActuelle());
  for (const b of document.querySelectorAll('[data-action="theme"]')) {
    b.addEventListener('click', () => choisir(styleActuel(), lumiereActuelle() === 'dark' ? 'light' : 'dark'));
  }
  for (const b of document.querySelectorAll('[data-style-choix]')) {
    b.addEventListener('click', () => choisir(b.dataset.styleChoix, lumiereActuelle()));
  }
  for (const b of document.querySelectorAll('[data-lumiere]')) {
    b.addEventListener('click', () => choisir(styleActuel(), b.dataset.lumiere));
  }
  $('apparence-fermer').addEventListener('click', () => $('dialogue-apparence').close());
}
