// Annuler / rétablir (Ctrl+Z) de l'éditeur, propre à la note ouverte.
// Le navigateur garde une pile unique pour tout le document : après un changement de note, elle
// pouvait ressusciter dans la nouvelle note le texte supprimé dans la précédente. On prend donc la
// main : chaque note repart d'une pile vide (`reinitialiser`), le Ctrl+Z natif est neutralisé.

const GROUPE_MS = 700;     // frappes rapprochées = une seule étape d'annulation
const MAX_ETAPES = 200;

/** Famille d'une saisie : seules des saisies de même famille se regroupent. */
function famille(inputType) {
  if (/^insert(Text|CompositionText)$/.test(inputType || '')) return 'ajout';
  if (/^delete(Content|Word|Soft|Hard)?(Backward|Forward)?$/.test(inputType || '')) return 'suppression';
  return null;
}

/** Curseur après un changement de `avant` vers `apres` : fin de la partie modifiée. */
export function curseurApres(avant, apres) {
  let d = 0;
  const max = Math.min(avant.length, apres.length);
  while (d < max && avant[d] === apres[d]) d++;
  let f = 0;
  while (f < max - d && avant[avant.length - 1 - f] === apres[apres.length - 1 - f]) f++;
  return apres.length - f;
}

export function brancherAnnulation(zone) {
  let pile = [{ valeur: zone.value }];
  let i = 0;
  let dernier = { heure: 0, famille: null };

  function reinitialiser() {
    pile = [{ valeur: zone.value }];
    i = 0;
    dernier = { heure: 0, famille: null };
  }

  function aller(cible, type) {
    const avant = zone.value;
    i = cible;
    zone.value = pile[i].valeur;
    const c = curseurApres(avant, zone.value);
    zone.setSelectionRange(c, c);
    dernier = { heure: 0, famille: null };
    zone.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: type }));
  }

  const annuler = () => { if (i > 0) aller(i - 1, 'historyUndo'); };
  const retablir = () => { if (i < pile.length - 1) aller(i + 1, 'historyRedo'); };

  // Raccourcis : le navigateur ne signale « rétablir » que s'il a lui-même quelque chose à rétablir,
  // ce qui n'est plus le cas puisqu'on neutralise son annulation. On écoute donc les touches.
  zone.addEventListener('keydown', (e) => {
    if (e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z') { e.preventDefault(); (e.shiftKey ? retablir : annuler)(); }
    else if (k === 'y' && e.ctrlKey && !e.metaKey) { e.preventDefault(); retablir(); }
  });

  // Menu « Édition » ou geste du système : même effet.
  zone.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'historyUndo') { e.preventDefault(); annuler(); }
    else if (e.inputType === 'historyRedo') { e.preventDefault(); retablir(); }
  });

  zone.addEventListener('input', (e) => {
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') return;
    const maintenant = Date.now();
    const f = famille(e.inputType);
    const etape = { valeur: zone.value };
    if (i === pile.length - 1 && i > 0 && f && f === dernier.famille && maintenant - dernier.heure < GROUPE_MS) {
      pile[i] = etape;                       // on prolonge l'étape en cours
    } else {
      pile.length = i + 1;                   // une nouvelle saisie efface le « rétablir »
      pile.push(etape);
      if (pile.length > MAX_ETAPES) pile.shift();
      i = pile.length - 1;
    }
    dernier = { heure: maintenant, famille: f };
  });

  return { reinitialiser };
}
