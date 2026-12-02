// Graphe des notes (direction A) : une page à part avec toutes les notes en points,
// reliées par leurs liens [[…]]. Couleur = premier niveau de dossier, taille = nombre de liens.
// Disposition calculée ici (forces simples, sans bibliothèque), dessin en SVG.
// Glisser pour déplacer, molette ou pincer pour zoomer, toucher un point pour le mettre en avant.
import { normaliserDossier, plier, dansDossier } from './arbre.js';

// ---------- Données (fonctions pures) ----------

/** Titres visés par les liens [[Titre]] / [[Titre|texte]] d'un contenu (hors blocs de code). */
export function liensSortants(contenu) {
  const sansCode = (contenu || '').replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '');
  const titres = [];
  for (const m of sansCode.matchAll(/\[\[([^\[\]\n|]+?)(?:\|[^\[\]\n]*)?\]\]/g)) titres.push(m[1].trim());
  return titres;
}

/** { noeuds: [{ id, titre, dossier, racine, degre }], aretes: [[i, j]] } — liens résolus par titre, casse ignorée. */
export function construireGraphe(notes) {
  const index = new Map(notes.map((n, i) => [plier(n.title.trim()), i]));
  const noeuds = notes.map((n) => {
    const dossier = normaliserDossier(n.folder);
    return { id: n.id, titre: n.title, dossier, racine: dossier.split('/')[0] || '', degre: 0 };
  });
  const vues = new Set();
  const aretes = [];
  notes.forEach((n, i) => {
    for (const titre of liensSortants(n.content)) {
      const j = index.get(plier(titre));
      if (j === undefined || j === i) continue;
      const cle = i < j ? i + '-' + j : j + '-' + i;
      if (vues.has(cle)) continue;
      vues.add(cle);
      aretes.push([i, j]);
      noeuds[i].degre++;
      noeuds[j].degre++;
    }
  });
  return { noeuds, aretes };
}

/** Garde les notes d'un dossier (sous-dossiers compris), ou les orphelines (sans aucun lien). */
export function filtrerGraphe(graphe, filtre) {
  const garder = graphe.noeuds.map((n) => (filtre === 'orphelines' ? n.degre === 0 : !filtre || dansDossier(n.dossier, filtre)));
  const nouvelIndex = [];
  const noeuds = [];
  graphe.noeuds.forEach((n, i) => { if (garder[i]) { nouvelIndex[i] = noeuds.length; noeuds.push(n); } });
  const aretes = graphe.aretes.filter(([a, b]) => garder[a] && garder[b]).map(([a, b]) => [nouvelIndex[a], nouvelIndex[b]]);
  return { noeuds, aretes };
}

/**
 * Disposition par forces : les notes se repoussent, les liens rapprochent, un léger rappel
 * vers le centre garde les îlots à l'écran. Déterministe (départ en spirale). Renvoie [{ x, y }].
 */
export function disposer({ noeuds, aretes }, { iterations = 300 } = {}) {
  const n = noeuds.length;
  if (!n) return [];
  const k = 40;                                   // distance « idéale » entre deux notes reliées
  const pos = noeuds.map((_, i) => {
    const a = i * 2.399963;                       // angle d'or : spirale régulière
    const r = k * 0.8 * Math.sqrt(i + 1);
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  });
  let temperature = k * 2;
  for (let it = 0; it < iterations; it++) {
    const dep = pos.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = 0.1; dy = 0.1; d2 = 0.02; }
        if (d2 > 90000) continue;                 // au-delà de 300 px, la répulsion est négligeable
        const f = (k * k) / d2;
        dep[i].x += dx * f; dep[i].y += dy * f;
        dep[j].x -= dx * f; dep[j].y -= dy * f;
      }
    }
    for (const [a, b] of aretes) {
      const dx = pos[a].x - pos[b].x, dy = pos[a].y - pos[b].y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.1;
      const f = d / k;
      dep[a].x -= dx * f; dep[a].y -= dy * f;
      dep[b].x += dx * f; dep[b].y += dy * f;
    }
    for (let i = 0; i < n; i++) {
      dep[i].x -= pos[i].x * 0.08; dep[i].y -= pos[i].y * 0.08;   // rappel vers le centre (les orphelines ne s'éloignent pas)
      const l = Math.sqrt(dep[i].x ** 2 + dep[i].y ** 2) || 1;
      const pas = Math.min(l, temperature);
      pos[i].x += (dep[i].x / l) * pas;
      pos[i].y += (dep[i].y / l) * pas;
    }
    temperature = Math.max(1, temperature * 0.97);
  }
  return pos;
}

// ---------- Dessin et interactions ----------

const COULEURS = ['#8fb8d6', '#a5c98f', '#e39b7b', '#c9a0dc', '#7fc4bf', '#d6c08f', '#e08fa8', '#9aa0a8'];
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

/** Couleur de chaque dossier de premier niveau (la racine ~/ en ambre). */
export function couleursDossiers(noeuds) {
  const racines = [...new Set(noeuds.map((n) => n.racine).filter(Boolean))].sort((a, b) => plier(a).localeCompare(plier(b)));
  const c = new Map([['', 'var(--accent)']]);
  racines.forEach((r, i) => c.set(r, COULEURS[i % COULEURS.length]));
  return c;
}

/**
 * Dessine le graphe dans `zone` (un élément vide). surOuvrir(id) ouvre une note ;
 * surChoix(noeud | null) prévient quand un point est mis en avant.
 */
export function dessinerGraphe(zone, graphe, couleurs, { surOuvrir, surChoix }) {
  zone.replaceChildren();
  const pos = disposer(graphe);
  const svg = svgEl('svg', { class: 'graphe-svg', role: 'img', 'aria-label': 'Graphe des notes' });
  const scene = svgEl('g');
  const gAretes = svgEl('g', { class: 'graphe-aretes' });
  const gNoeuds = svgEl('g', { class: 'graphe-noeuds' });
  scene.append(gAretes, gNoeuds);
  svg.append(scene);
  zone.append(svg);

  const lignes = graphe.aretes.map(([a, b]) => {
    const l = svgEl('line', { x1: pos[a].x, y1: pos[a].y, x2: pos[b].x, y2: pos[b].y });
    gAretes.append(l);
    return l;
  });
  const voisins = graphe.noeuds.map(() => new Set());
  graphe.aretes.forEach(([a, b], k) => { voisins[a].add(b); voisins[b].add(a); lignes[k].dataset.a = a; lignes[k].dataset.b = b; });

  const groupes = graphe.noeuds.map((nd, i) => {
    const r = 4 + Math.sqrt(nd.degre) * 2.2;
    const g = svgEl('g', { class: 'graphe-noeud', transform: `translate(${pos[i].x} ${pos[i].y})`, tabindex: '0', role: 'button', 'aria-label': nd.titre });
    g.dataset.i = i;
    g.dataset.id = nd.id;
    const c = svgEl('circle', { r, fill: couleurs.get(nd.racine) || 'var(--muted)' });
    // Sous le point : y en unités du graphe (suit le zoom), décalage en em (taille d'écran fixe).
    const t = svgEl('text', { y: r, dy: '1.1em', 'text-anchor': 'middle' });
    t.textContent = nd.titre.length > 28 ? nd.titre.slice(0, 27) + '…' : nd.titre;
    g.append(c, t);
    gNoeuds.append(g);
    return g;
  });

  // ---------- Vue : déplacer, zoomer ----------
  let vue = { x: 0, y: 0, s: 1 };
  const appliquer = () => {
    scene.setAttribute('transform', `translate(${vue.x} ${vue.y}) scale(${vue.s})`);
    // Le texte garde la même taille à l'écran quel que soit le zoom.
    svg.style.setProperty('--zoom', vue.s);
    // Titres : plus on zoome, plus on en montre (seuil de liens qui baisse avec le zoom).
    // (zoom 1 : notes d'au moins 9 liens ; zoom 2 : 3 ; zoom 4 et plus : toutes)
    const seuil = graphe.noeuds.length <= 40 ? 0 : Math.max(0, Math.round(12 / vue.s) - 3);
    groupes.forEach((g, i) => g.classList.toggle('etiquette', graphe.noeuds[i].degre >= seuil));
  };
  const cadrer = () => {
    const l = zone.clientWidth || 360, h = zone.clientHeight || 400;
    if (!pos.length) return;
    const xs = pos.map((p) => p.x), ys = pos.map((p) => p.y);
    const minX = Math.min(...xs) - 30, maxX = Math.max(...xs) + 30, minY = Math.min(...ys) - 30, maxY = Math.max(...ys) + 40;
    const s = Math.min(2, l / (maxX - minX), h / (maxY - minY));
    vue = { s, x: l / 2 - ((minX + maxX) / 2) * s, y: h / 2 - ((minY + maxY) / 2) * s };
    appliquer();
  };
  cadrer();
  const zoomer = (facteur, cx, cy) => {
    const s = Math.min(6, Math.max(0.2, vue.s * facteur));
    vue.x = cx - ((cx - vue.x) * s) / vue.s;
    vue.y = cy - ((cy - vue.y) * s) / vue.s;
    vue.s = s;
    appliquer();
  };
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    zoomer(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  const pointeurs = new Map();
  let deplace = false;
  let distancePince = 0;
  svg.addEventListener('pointerdown', (e) => {
    pointeurs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    deplace = false;
  });
  svg.addEventListener('pointermove', (e) => {
    const avant = pointeurs.get(e.pointerId);
    if (!avant) return;
    const apres = { x: e.clientX, y: e.clientY };
    pointeurs.set(e.pointerId, apres);
    if (pointeurs.size === 2) {
      const [p, q] = [...pointeurs.values()];
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      const r = svg.getBoundingClientRect();
      if (distancePince) zoomer(d / distancePince, (p.x + q.x) / 2 - r.left, (p.y + q.y) / 2 - r.top);
      distancePince = d;
      deplace = true;
      return;
    }
    const dx = apres.x - avant.x, dy = apres.y - avant.y;
    if (Math.abs(dx) + Math.abs(dy) > 0) {
      if (Math.abs(dx) + Math.abs(dy) > 2) deplace = true;
      vue.x += dx; vue.y += dy;
      appliquer();
    }
  });
  const fin = (e) => { pointeurs.delete(e.pointerId); if (pointeurs.size < 2) distancePince = 0; };
  svg.addEventListener('pointerup', fin);
  svg.addEventListener('pointercancel', fin);

  // ---------- Mise en avant d'une note ----------
  let choisi = null;
  const choisir = (i) => {
    choisi = i;
    svg.classList.toggle('avec-choix', i !== null);
    groupes.forEach((g, k) => {
      g.classList.toggle('choisi', k === i);
      g.classList.toggle('voisin', i !== null && voisins[i].has(k));
      // Titres des voisines seulement s'il y en a peu (sinon ils se chevauchent) ; le zoom montre les autres.
      g.classList.toggle('voisin-nomme', i !== null && voisins[i].size <= 12 && voisins[i].has(k));
    });
    lignes.forEach((l) => l.classList.toggle('active', i !== null && (Number(l.dataset.a) === i || Number(l.dataset.b) === i)));
    surChoix(i === null ? null : { ...graphe.noeuds[i], voisins: voisins[i].size });
  };
  svg.addEventListener('click', (e) => {
    if (deplace) return;
    const g = e.target.closest('.graphe-noeud');
    choisir(g ? Number(g.dataset.i) : null);
  });
  svg.addEventListener('dblclick', (e) => {
    const g = e.target.closest('.graphe-noeud');
    if (g) surOuvrir(g.dataset.id);
  });
  svg.addEventListener('keydown', (e) => {
    const g = e.target.closest('.graphe-noeud');
    if (!g) return;
    if (e.key === 'Enter') { e.preventDefault(); if (choisi === Number(g.dataset.i)) surOuvrir(g.dataset.id); else choisir(Number(g.dataset.i)); }
    if (e.key === 'Escape') choisir(null);
  });

  return { cadrer, choisir, positions: pos };
}
