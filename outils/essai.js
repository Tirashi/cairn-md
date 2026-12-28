// Essai de bout en bout : node outils/essai.js [--captures <dossier>]
// Sert le dépôt en local, remplace supabase-js (CDN) par outils/faux-supabase.js,
// sert marked et DOMPurify depuis le registre npm (mis en cache dans outils/.cache/),
// et vérifie connexion, thème, notes (création, édition, sauvegarde, suppression), aperçu assaini.
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
// Pour que les routes de l'essai servent aussi les requêtes du service worker.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';
const { chromium } = require('playwright');

const RACINE = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

function serveur() {
  return http.createServer((req, res) => {
    const chemin = path.join(RACINE, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!chemin.startsWith(RACINE)) { res.writeHead(403); return res.end(); }
    const fichier = fs.existsSync(chemin) && fs.statSync(chemin).isDirectory() ? path.join(chemin, 'index.html') : chemin;
    fs.readFile(fichier, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(fichier)] || 'application/octet-stream' });
      res.end(data);
    });
  });
}

// ---------- Bibliothèques du CDN, prises sur le registre npm (même version) ----------
const CACHE = path.join(__dirname, '.cache');
const BIBLIOTHEQUES = [
  // [motif dans js/*.js (version en 1er groupe), paquet npm, fichier ES du paquet ou null]
  // null : tout le paquet est servi sous l'URL du CDN (modules découpés en morceaux, comme mermaid).
  [/cdn\.jsdelivr\.net\/npm\/marked@([\d.]+)\/\+esm/, 'marked', 'lib/marked.esm.js'],
  [/cdn\.jsdelivr\.net\/npm\/dompurify@([\d.]+)\/\+esm/, 'dompurify', 'dist/purify.es.mjs'],
  [/cdn\.jsdelivr\.net\/npm\/@highlightjs\/cdn-assets@([\d.]+)\/es\/highlight\.min\.js/, '@highlightjs/cdn-assets', 'es/highlight.min.js'],
  [/cdn\.jsdelivr\.net\/npm\/mermaid@([\d.]+)\/dist\/mermaid\.esm\.min\.mjs/, 'mermaid', null],
  // JSZip n'existe qu'en UMD : on ajoute l'export que fabrique « +esm » sur jsDelivr.
  [/cdn\.jsdelivr\.net\/npm\/jszip@([\d.]+)\/\+esm/, 'jszip', 'dist/jszip.min.js', '\nexport default window.JSZip;'],
];

function telecharger(url, dest) {
  return new Promise((ok, ko) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return telecharger(res.headers.location, dest).then(ok, ko);
      if (res.statusCode !== 200) return ko(new Error(url + ' : HTTP ' + res.statusCode));
      const f = fs.createWriteStream(dest);
      res.pipe(f);
      f.on('finish', () => f.close(ok));
    }).on('error', ko);
  });
}

/**
 * Renvoie les routes à installer : { url, corps } (un fichier) ou { prefixe, dossier } (tout un paquet),
 * pour chaque bibliothèque utilisée par js/, à la version écrite dans le code.
 */
async function preparerBibliotheques() {
  const sources = fs.readdirSync(path.join(RACINE, 'js')).map((f) => fs.readFileSync(path.join(RACINE, 'js', f), 'utf8')).join('\n');
  const routes = [];
  for (const [motif, paquet, fichier, suffixe = ''] of BIBLIOTHEQUES) {
    const m = sources.match(motif);
    if (!m) continue;
    const version = m[1];
    const nomCourt = paquet.split('/').pop();
    const dossier = path.join(CACHE, nomCourt + '-' + version);
    const temoin = path.join(dossier, 'package.json');
    if (!fs.existsSync(temoin)) {
      fs.mkdirSync(dossier, { recursive: true });
      const tgz = path.join(dossier, 'paquet.tgz');
      await telecharger(`https://registry.npmjs.org/${paquet}/-/${nomCourt}-${version}.tgz`, tgz);
      execFileSync('tar', ['xzf', tgz, '-C', dossier, '--strip-components=1']);
      fs.unlinkSync(tgz);
    }
    if (fichier) routes.push({ url: `https://${m[0]}`, corps: fs.readFileSync(path.join(dossier, fichier), 'utf8') + suffixe, dossier });
    else routes.push({ prefixe: `https://cdn.jsdelivr.net/npm/${paquet}@${version}/`, dossier });
  }
  return routes;
}

let routesBibliotheques = [];

let echecs = 0;
function verifier(condition, libelle) {
  console.log((condition ? '  ok   ' : '  ÉCHEC ') + libelle);
  if (!condition) echecs++;
}

// Clair ou sombre, par le seul chemin de l'appli : menu ⋯ › Apparence.
async function luminosite(page, valeur) {
  await page.click('#bouton-menu');
  await page.click('[data-menu="apparence"]');
  await page.click('[data-lumiere="' + valeur + '"]');
  await page.click('#apparence-fermer');
}

async function nouvellePage(navigateur, base, { configure, schema = 'dark', sw = false, options = {} }) {
  // Le service worker intercepterait les requêtes avant les routes de l'essai : bloqué ici, testé à part.
  const contexte = await navigateur.newContext({ colorScheme: schema, serviceWorkers: sw ? 'allow' : 'block', ...options });
  const page = await contexte.newPage();
  const r = contexte;   // routes au niveau du contexte : elles servent aussi le service worker
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  await r.route('https://fonts.googleapis.com/**', (r) => r.abort());
  await r.route('https://fonts.gstatic.com/**', (r) => r.abort());
  await r.route('https://cdn.jsdelivr.net/npm/@supabase/**', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'faux-supabase.js'), 'utf8') }));
  for (const route of routesBibliotheques) {
    if (route.url) {
      await r.route(route.url, (r) => r.fulfill({ contentType: 'text/javascript', body: route.corps }));
    } else {
      await r.route(route.prefixe + '**', (r) => {
        const relatif = decodeURIComponent(r.request().url().slice(route.prefixe.length).split('?')[0]);
        const chemin = path.join(route.dossier, relatif);
        if (!chemin.startsWith(route.dossier) || !fs.existsSync(chemin)) return r.fulfill({ status: 404, body: '' });
        r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(chemin) });
      });
    }
  }
  // La vraie config n'est jamais utilisée par l'essai : remplie (faux projet) ou vide.
  await r.route(base + '/js/config.js', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: configure
      ? "export const SUPABASE_URL = 'https://faux.supabase.co'; export const SUPABASE_ANON_KEY = 'faux';"
      : "export const SUPABASE_URL = ''; export const SUPABASE_ANON_KEY = '';",
  }));
  return { page, erreurs };
}

const visible = (page, id) => page.locator('#' + id).isVisible();

(async () => {
  const srv = serveur().listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port;
  routesBibliotheques = await preparerBibliotheques();
  const navigateur = await chromium.launch();

  try {
    console.log('Configuration vide');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: false });
      await page.goto(base + '/');
      await page.waitForSelector('#ecran-config:not([hidden])');
      verifier(await visible(page, 'ecran-config'), 'écran « configuration manquante »');
      verifier(!(await visible(page, 'ecran-connexion')), 'pas d\'écran de connexion');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Préférence claire du système');
    {
      const { page } = await nouvellePage(navigateur, base, { configure: false, schema: 'light' });
      await page.goto(base + '/');
      verifier((await page.getAttribute('html', 'data-theme')) === 'light', 'sans choix enregistré, suit prefers-color-scheme');
    }

    console.log('Connexion');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.goto(base + '/');
      await page.waitForSelector('#ecran-connexion:not([hidden])');
      verifier(!(await visible(page, 'ecran-appli')), 'appli cachée tant que non connecté');
      verifier(page.url().endsWith('#/connexion'), 'adresse #/connexion');
      verifier((await page.getAttribute('html', 'data-theme')) === 'dark', 'thème sombre par défaut');

      await page.click('#connexion-bouton');
      verifier((await page.textContent('#connexion-message')).includes('Renseigner'), 'champs vides refusés');

      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'mauvais');
      await page.click('#connexion-bouton');
      await page.waitForFunction(() => document.getElementById('connexion-message').textContent.includes('incorrect'));
      verifier(true, 'mauvais mot de passe : « Email ou mot de passe incorrect. »');

      await page.fill('#connexion-mdp', 'secret');
      await page.press('#connexion-mdp', 'Enter');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      verifier(await visible(page, 'ecran-appli'), 'connexion réussie : appli affichée');
      verifier((await page.textContent('#etat-utilisateur')) === 'essai@cairn.local', 'email dans la barre d\'état');
      verifier(page.url().endsWith('#/'), 'adresse #/');

      await page.reload();
      await page.waitForSelector('#ecran-appli:not([hidden])');
      verifier(true, 'session gardée après rechargement');

      await luminosite(page, 'light');
      verifier((await page.getAttribute('html', 'data-theme')) === 'light', 'bascule vers le thème clair');
      verifier(await page.locator('#ecran-appli [data-action="theme"]').count() === 0, 'clair / sombre : un seul réglage dans l\'appli, la fenêtre apparence');
      await page.reload();
      await page.waitForSelector('#ecran-appli:not([hidden])');
      verifier((await page.getAttribute('html', 'data-theme')) === 'light', 'thème clair retenu après rechargement');
      verifier((await page.getAttribute('meta[name="theme-color"]', 'content')) === '#f6f6f4', 'theme-color mis à jour');

      await page.click('#bouton-deconnexion');
      await page.waitForSelector('#ecran-connexion:not([hidden])');
      verifier(!(await visible(page, 'ecran-appli')), 'déconnexion : retour à l\'écran de connexion');
      verifier((await page.inputValue('#connexion-mdp')) === '', 'mot de passe effacé');

      await page.setViewportSize({ width: 390, height: 844 });
      const largeur = await page.evaluate(() => document.documentElement.scrollWidth);
      verifier(largeur <= 390, 'pas de défilement horizontal sur téléphone (' + largeur + ' px)');

      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));

      if (process.argv.includes('--captures')) {
        const dossier = process.argv[process.argv.indexOf('--captures') + 1] || '.';
        await page.screenshot({ path: path.join(dossier, 'connexion-mobile.png') });
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.fill('#connexion-email', 'essai@cairn.local');
        await page.fill('#connexion-mdp', 'secret');
        await page.click('#connexion-bouton');
        await page.waitForSelector('#ecran-appli:not([hidden])');
        await luminosite(page, 'dark');
        await page.screenshot({ path: path.join(dossier, 'appli-desktop.png') });
      }
    }

    console.log('Notes');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      const enregistre = () => page.waitForFunction(() => /● enregistré \d/.test(document.getElementById('etat-sauvegarde').textContent));
      await page.goto(base + '/');
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.waitForFunction(() => document.getElementById('liste-message').textContent.includes('aucune note'));
      verifier(true, 'liste vide : message d\'accueil');

      await page.click('#bouton-nouvelle');
      await page.waitForSelector('#note:not([hidden])');
      verifier((await page.inputValue('#note-titre')) === 'sans titre', 'nouvelle note « sans titre »');
      verifier(/^#\/note\/[0-9a-f-]+$/.test(new URL(page.url()).hash), 'adresse #/note/<id>');
      verifier(await page.evaluate(() => document.activeElement.id === 'note-titre'), 'curseur dans le titre');

      await page.fill('#note-titre', 'Cairn — plan V1');
      await page.press('#note-titre', 'Enter');
      verifier(await page.evaluate(() => document.activeElement.id === 'note-contenu'), 'Entrée passe au contenu');
      const md = [
        '# Cairn — plan V1', '', 'Front **statique** et `code` en ligne, voir [[Modèle de données]].', '',
        '- un', '- deux', '', '> citation', '', '```js', 'const a = 1;', '```', '',
        '<img src="x" onerror="window.__xss = 1"><script>window.__xss = 2</script>',
        '[piège](javascript:window.__xss=3) [site](https://example.org)',
        'Une très longue ligne pour vérifier que le texte coloré et la zone de saisie se coupent exactement au même endroit, même sur un écran étroit, sans décalage du curseur.',
      ].join('\n');
      await page.fill('#note-contenu', md);
      await enregistre();
      verifier(true, 'sauvegarde automatique : « ● enregistré HH:MM »');
      verifier((await page.textContent('#liste-notes')).includes('cairn-plan-v1.md'), 'liste : cairn-plan-v1.md');

      verifier((await page.textContent('#note-apercu h1')) === 'Cairn — plan V1', 'aperçu : titre rendu');
      verifier((await page.locator('#note-apercu li').count()) === 2, 'aperçu : liste rendue');
      verifier((await page.locator('#note-apercu pre code').count()) === 1, 'aperçu : bloc de code');
      verifier((await page.locator('#note-apercu script, #note-apercu [onerror]').count()) === 0, 'aperçu assaini : ni <script> ni onerror');
      verifier((await page.locator('#note-apercu a[href^="javascript"]').count()) === 0, 'aperçu assaini : pas de lien javascript:');
      verifier((await page.getAttribute('#note-apercu a[href^="https"]', 'rel')) === 'noopener noreferrer', 'lien externe : rel noopener');
      verifier(await page.evaluate(() => window.__xss === undefined), 'aucun code injecté exécuté');

      const lignes = md.split('\n').length;
      verifier((await page.locator('#editeur-fond .ed-ligne').count()) === lignes, 'éditeur : une ligne colorée par ligne (' + lignes + ')');
      verifier((await page.locator('#editeur-fond .md-titre').count()) === 1 && (await page.locator('#editeur-fond .md-lien-note').count()) === 1, 'éditeur : titre et [[lien]] colorés');

      await page.click('.bascule [data-mode="view"]');
      verifier(!(await page.locator('.panneau-edition').isVisible()) && (await page.locator('.panneau-apercu').isVisible()), 'mode view : aperçu seul');
      await page.click('.bascule [data-mode="edit"]');
      verifier((await page.locator('.panneau-edition').isVisible()) && !(await page.locator('.panneau-apercu').isVisible()), 'mode edit : éditeur seul');
      await page.click('.bascule [data-mode="split"]');
      verifier((await page.locator('.panneau-edition').isVisible()) && (await page.locator('.panneau-apercu').isVisible()), 'mode split : les deux');
      if (process.argv.includes('--captures')) {
        await page.screenshot({ path: path.join(process.argv[process.argv.indexOf('--captures') + 1] || '.', 'note-desktop.png') });
      }

      const premiere = new URL(page.url()).hash;
      await page.reload();
      await page.waitForSelector('#note:not([hidden])');
      verifier((await page.inputValue('#note-contenu')) === md && (await page.inputValue('#note-titre')) === 'Cairn — plan V1', 'après rechargement : note rouverte intacte');

      await page.click('#bouton-nouvelle');
      await page.waitForFunction((h) => location.hash !== h, premiere);
      await page.fill('#note-titre', 'cairn — PLAN v1');
      await page.waitForFunction(() => document.getElementById('note-message').textContent.includes('déjà ce titre'));
      verifier(true, 'titre déjà pris (casse ignorée) : refusé avec message');
      await page.fill('#note-titre', 'Deuxième');
      await enregistre();
      verifier(!(await page.textContent('#note-message')), 'titre corrigé : message effacé');
      const noms = await page.locator('.ln-nom').allTextContents();
      verifier(noms[0] === 'cairn-plan-v1.md' && noms[1] === 'deuxieme.md', 'liste par ordre alphabétique (' + noms.join(', ') + ')');

      // Serveur injoignable : la note est gardée sur l'appareil, puis envoyée au retour du réseau.
      await page.evaluate(() => localStorage.setItem('faux-supabase-panne', '1'));
      await page.fill('#note-contenu', 'écrit pendant la panne');
      await page.waitForFunction(() => document.getElementById('etat-sauvegarde').textContent.includes("enregistré sur l'appareil"));
      verifier(true, 'panne réseau : « enregistré sur l\'appareil »');
      await page.waitForFunction(() => /hors ligne · 1 en attente/.test(document.getElementById('etat-reseau').textContent));
      verifier((await page.locator('.ln-attente').count()) === 1, 'panne réseau : barre d\'état « hors ligne · 1 en attente » et • sur la note');
      await page.evaluate(() => { localStorage.removeItem('faux-supabase-panne'); window.dispatchEvent(new Event('online')); });
      await page.waitForFunction(() => /1 note synchronisée/.test(document.getElementById('etat-reseau').textContent), null, { timeout: 8000 });
      const envoyee = await page.evaluate(() => JSON.parse(localStorage.getItem('faux-supabase-notes')).find((n) => n.title === 'Deuxième').content);
      verifier(envoyee === 'écrit pendant la panne' && (await page.locator('.ln-attente').count()) === 0, 'retour du réseau : note envoyée, « 1 note synchronisée »');

      await page.click('#bouton-supprimer');
      await page.click('#dialogue button[value="annuler"]');
      verifier((await page.locator('.ln-nom').count()) === 2, 'suppression annulée : note gardée');
      await page.click('#bouton-supprimer');
      await page.click('#dialogue button[value="ok"]');
      await page.waitForFunction(() => document.querySelectorAll('.ln-nom').length === 1);
      verifier(new URL(page.url()).hash === '#/', 'suppression : retour à la liste');

      await page.setViewportSize({ width: 390, height: 844 });
      verifier((await page.locator('.col-liste').isVisible()) && !(await page.locator('.col-note').isVisible()), 'téléphone : la liste seule');
      await page.click('.liste-notes a');
      await page.waitForSelector('#note:not([hidden])');
      verifier(!(await page.locator('.col-liste').isVisible()) && (await page.locator('#note .bouton-retour').isVisible()), 'téléphone : la note seule, avec ←');
      verifier((await page.getAttribute('#note', 'data-mode')) === 'view', 'téléphone : split devient view');
      await page.click('.bascule [data-mode="edit"]');
      const ecart = await page.evaluate(() => Math.abs(document.getElementById('editeur-fond').offsetHeight - document.getElementById('note-contenu').scrollHeight));
      verifier(ecart <= 2, 'éditeur : texte coloré et saisie de même hauteur (écart ' + ecart + ' px)');
      const largeur = await page.evaluate(() => document.documentElement.scrollWidth);
      verifier(largeur <= 390, 'téléphone : pas de défilement horizontal (' + largeur + ' px)');
      if (process.argv.includes('--captures')) {
        const dossier = process.argv[process.argv.indexOf('--captures') + 1] || '.';
        await page.screenshot({ path: path.join(dossier, 'note-mobile.png') });
      }
      await page.click('#note .bouton-retour');
      await page.waitForFunction(() => document.getElementById('ecran-appli').dataset.vue === 'liste');
      verifier(await page.locator('.col-liste').isVisible(), 'téléphone : ← revient à la liste');

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.click('#bouton-deconnexion');
      await page.waitForSelector('#ecran-connexion:not([hidden])');
      verifier((await page.locator('.ln-nom').count()) === 0, 'déconnexion : notes effacées de l\'écran');

      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Dossiers, tags, recherche et liens');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      const enregistre = () => page.waitForFunction(() => /● (enregistré \d|\d+ (lien|note))/.test(document.getElementById('etat-sauvegarde').textContent));
      const stockees = () => page.evaluate(() => JSON.parse(localStorage.getItem('faux-supabase-notes')));
      const parTitre = async (t) => (await stockees()).find((n) => n.title === t);
      const noms = () => page.locator('.ln-nom').allTextContents();
      const ouvrir = async (titre) => {
        const id = (await parTitre(titre)).id;
        await page.evaluate((i) => { location.hash = '#/note/' + i; }, id);
        await page.waitForFunction((t) => document.getElementById('note-titre').value === t, titre);
      };

      await page.goto(base + '/');
      await page.evaluate(() => {
        const moi = '00000000-0000-0000-0000-000000000001';
        const n = (i, title, folder, tags, content) => ({ id: '0000000' + i + '-0000-4000-8000-00000000000' + i, user_id: moi, title, folder, tags, content,
          created_at: '2026-11-0' + i + 'T10:00:00.000Z', updated_at: '2026-11-0' + i + 'T10:00:00.000Z' });
        localStorage.setItem('faux-supabase-notes', JSON.stringify([
          n(1, 'Cairn — plan V1', 'Travail/Projets', ['dev', 'idée'], '# Cairn\n\nVoir [[Modèle de données]] et [[Idée absente]].\n\n`[[pas un lien]]`'),
          n(2, 'Modèle de données', 'Travail/Projets', ['dev', 'supabase'], 'Une table notes.'),
          n(3, 'Réunion du 4 novembre', 'Travail/Réunions', [], 'Point sur [[cairn — plan v1|le plan]].'),
          n(4, 'Pain au levain', 'Perso', ['recette'], 'Farine, eau, sel.'),
        ]));
      });
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.waitForFunction(() => document.querySelectorAll('.ln-nom').length === 4);

      const arbre = (await page.locator('#arbre').innerText()).replace(/\s+/g, ' ');
      verifier(/~\/ ?4/.test(arbre) && arbre.includes('Perso/') && arbre.includes('Travail/') && arbre.includes('Projets/') && arbre.includes('Réunions/'), 'arbre des dossiers (' + arbre + ')');
      verifier(arbre.includes('├─') && arbre.includes('└─'), 'arbre : préfixes ├─ └─');

      await page.click('#arbre button:has-text("Travail/")');
      verifier((await noms()).length === 3, 'filtre dossier Travail/ : 3 notes (sous-dossiers compris)');
      verifier((await page.textContent('#filtre-actif')) === '~/Travail/', 'en-tête : ~/Travail/');
      await page.click('#nuage-tags button:has-text("#dev")');
      verifier((await noms()).length === 2, 'filtre dossier + tag #dev : 2 notes');
      await page.click('#nuage-tags button:has-text("#dev")');
      verifier((await noms()).length === 3, 'second clic sur #dev : filtre retiré');
      await page.click('#bouton-effacer-filtres');
      verifier((await noms()).length === 4 && (await page.locator('#bouton-effacer-filtres').isHidden()), '× filtres : tout réaffiché');

      await page.fill('#recherche', 'LEVAIN');
      verifier((await noms()).join() === 'pain-au-levain.md', 'recherche dans le titre (casse ignorée)');
      await page.fill('#recherche', 'reunion');
      verifier((await noms()).join() === 'reunion-du-4-novembre.md', 'recherche sans accents');
      await page.fill('#recherche', 'farine');
      verifier((await noms()).join() === 'pain-au-levain.md', 'recherche dans le contenu');
      await page.press('#recherche', 'Escape');
      verifier((await noms()).length === 4, 'Échap vide la recherche');
      await page.keyboard.press('Control+k');
      verifier(await page.evaluate(() => document.activeElement.id === 'recherche'), 'Ctrl+K : curseur dans la recherche');
      await page.keyboard.press('Escape');

      await ouvrir('Cairn — plan V1');
      await page.click('.bascule [data-mode="split"]');
      await page.waitForSelector('#note-apercu a.lien-note');
      const idModele = (await parTitre('Modèle de données')).id;
      verifier((await page.getAttribute('#note-apercu a.lien-note:not(.lien-absent)', 'href')) === '#/note/' + idModele, '[[Modèle de données]] : lien vers la note');
      verifier((await page.locator('#note-apercu a.lien-absent').count()) === 1, '[[Idée absente]] : lien « à créer »');
      verifier((await page.locator('#note-apercu code a').count()) === 0, 'pas de lien dans le code en ligne');
      verifier((await page.textContent('#liens-entrants')).includes('reunion-du-4-novembre.md'), 'liens entrants : la réunion (alias [[…|le plan]], casse ignorée)');
      verifier((await page.textContent('#etat-liens')) === '← 1 lien entrant', 'barre d\'état : ← 1 lien entrant');
      verifier((await page.inputValue('#note-dossier')) === 'Travail/Projets' && (await page.locator('#note-tags .puce').count()) === 2, 'dossier et tags de la note affichés');

      await page.click('#note-apercu a.lien-note:not(.lien-absent)');
      await page.waitForFunction(() => document.getElementById('note-titre').value === 'Modèle de données');
      verifier(true, 'clic sur un lien : la note liée s\'ouvre');

      await ouvrir('Cairn — plan V1');
      await page.click('#note-apercu a.lien-absent');
      await page.waitForSelector('#dialogue[open]');
      verifier((await page.textContent('#dialogue-nom')) === 'idee-absente.md', 'lien absent : proposition de créer idee-absente.md');
      await page.click('#dialogue button[value="ok"]');
      await page.waitForFunction(() => document.getElementById('note-titre').value === 'Idée absente');
      verifier((await page.inputValue('#note-dossier')) === 'Travail/Projets', 'note créée dans le dossier de la note d\'origine');
      await ouvrir('Cairn — plan V1');
      await page.waitForFunction(() => document.querySelectorAll('#note-apercu a.lien-note').length === 2);
      verifier((await page.locator('#note-apercu a.lien-absent').count()) === 0, 'le lien n\'est plus « à créer »');

      // Dossier : saisie libre, casse d'un dossier existant reprise.
      await ouvrir('Pain au levain');
      await page.click('#note-dossier');
      await page.fill('#note-dossier', 'travail/pro');
      verifier((await page.locator('#suggestions-dossiers li').first().textContent()) === 'Travail/Projets/', 'suggestion de dossier existant');
      verifier((await page.locator('#suggestions-dossiers li').last().textContent()).includes('nouveau dossier'), 'proposition « nouveau dossier »');
      await page.fill('#note-dossier', 'travail/projets');
      await page.press('#note-dossier', 'Enter');
      await enregistre();
      verifier((await parTitre('Pain au levain')).folder === 'Travail/Projets', 'dossier enregistré avec la casse existante (Travail/Projets)');
      await page.click('#note-dossier');
      await page.fill('#note-dossier', ' Cuisine / Pains/ ');
      await page.press('#note-dossier', 'Enter');
      await enregistre();
      verifier((await parTitre('Pain au levain')).folder === 'Cuisine/Pains', 'nouveau dossier, chemin nettoyé (Cuisine/Pains)');
      await page.click('#note-dossier');
      await page.fill('#note-dossier', 'Perso');
      await page.press('#note-dossier', 'Escape');
      verifier((await page.inputValue('#note-dossier')) === 'Cuisine/Pains', 'Échap annule le changement de dossier');

      // Tags.
      await page.click('#bouton-ajout-tag');
      await page.fill('#note-tag', '#Pain');
      await page.press('#note-tag', 'Enter');
      await page.type('#note-tag', 'fait maison,');
      await page.press('#note-tag', 'Escape');
      await enregistre();
      verifier(JSON.stringify((await parTitre('Pain au levain')).tags) === '["recette","pain","fait-maison"]', 'tags ajoutés et nettoyés (#Pain → pain, « fait maison » → fait-maison)');
      await page.click('#note-tags button[aria-label="Retirer le tag recette"]');
      await enregistre();
      verifier(JSON.stringify((await parTitre('Pain au levain')).tags) === '["pain","fait-maison"]', 'tag retiré');

      // Renommer une note : proposer de mettre à jour les liens.
      await ouvrir('Modèle de données');
      await page.fill('#note-titre', 'Schéma de la base');
      await page.waitForSelector('#note-renommage:not([hidden])');
      verifier((await page.textContent('#renommage-texte')).includes('1 note cite [[Modèle de données]]'), 'renommage : « 1 note cite [[Modèle de données]] »');
      await page.click('#renommage-oui');
      await page.waitForFunction(() => /lien mis à jour/.test(document.getElementById('etat-sauvegarde').textContent));
      verifier((await parTitre('Cairn — plan V1')).content.includes('[[Schéma de la base]]'), 'lien mis à jour dans l\'autre note');

      // Palette « lier une note » : ouverte en tapant [[.
      await ouvrir('Cairn — plan V1');
      await page.click('.bascule [data-mode="edit"]');
      await page.focus('#note-contenu');
      await page.evaluate(() => { const z = document.getElementById('note-contenu'); z.selectionStart = z.selectionEnd = z.value.length; });
      await page.keyboard.type('\n[[');
      await page.waitForSelector('#palette-liens[open]');
      verifier(await page.evaluate(() => document.activeElement.id === 'palette-champ'), 'taper [[ ouvre la palette, curseur dans sa recherche');
      verifier((await page.textContent('#palette-compte')) === '4 sur 4 notes', 'palette : 4 sur 4 notes (la note ouverte exclue)');
      await page.keyboard.type('pai');
      verifier((await page.locator('#palette-resultats .pal-titre').first().textContent()) === 'Pain au levain', 'palette : « pai » → Pain au levain');
      verifier((await page.locator('#palette-resultats mark').first().textContent()) === 'Pai', 'palette : lettres trouvées surlignées');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.getElementById('palette-liens').open);
      verifier((await page.inputValue('#note-contenu')).endsWith('\n[[Pain au levain]]'), 'Entrée insère [[Pain au levain]] à la place de [[');
      verifier(await page.evaluate(() => document.activeElement.id === 'note-contenu'), 'retour dans l\'éditeur après le choix');
      await enregistre();

      await page.click('#bouton-lier');
      await page.waitForSelector('#palette-liens[open]');
      await page.keyboard.type('table notes');
      verifier((await page.locator('#palette-resultats .pal-bas').first().textContent()).includes('contenu : '), 'palette : recherche aussi dans le contenu (plusieurs mots)');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('palette-liens').open);
      verifier((await page.inputValue('#note-contenu')).endsWith('\n[[Pain au levain]]'), 'Échap : rien n\'est inséré');

      await page.keyboard.press('Control+Shift+L');
      await page.waitForSelector('#palette-liens[open]');
      await page.click('#palette-filtres [data-filtre="dossier"]');
      const memeDossier = await page.locator('#palette-resultats .pal-titre').allTextContents();
      verifier(memeDossier.sort().join() === 'Idée absente,Schéma de la base', 'Ctrl+Maj+L, filtre « même dossier » (' + memeDossier.join(', ') + ')');
      await page.click('#palette-filtres [data-filtre="partout"]');
      await page.fill('#palette-champ', 'Zorglub');
      verifier((await page.locator('#palette-resultats li').count()) === 1 && (await page.textContent('#palette-resultats li')).includes('nouvelle note « Zorglub »'), 'palette : proposer un lien vers une nouvelle note');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.getElementById('palette-liens').open);
      verifier((await page.inputValue('#note-contenu')).endsWith('[[Pain au levain]][[Zorglub]]'), 'lien vers une note à créer inséré');
      await enregistre();

      // Renommer un dossier.
      await page.click('#arbre button:has-text("Travail/")');
      await page.click('#arbre .bouton-mv');
      await page.waitForSelector('#dialogue[open]');
      await page.fill('#dialogue-champ', 'Boulot');
      await page.press('#dialogue-champ', 'Enter');
      await page.waitForFunction(() => /déplacée/.test(document.getElementById('etat-sauvegarde').textContent));
      const dossiers = (await stockees()).map((n) => n.folder).sort();
      verifier(JSON.stringify(dossiers) === '["Boulot/Projets","Boulot/Projets","Boulot/Projets","Boulot/Réunions","Cuisine/Pains"]', 'dossier renommé, sous-dossiers compris (' + dossiers.join(', ') + ')');
      verifier((await page.textContent('#filtre-actif')) === '~/Boulot/' && !(await page.textContent('#arbre')).includes('Travail'), 'arbre et filtre suivent le renommage');

      // Téléphone.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => { location.hash = '#/'; });
      await page.waitForFunction(() => document.getElementById('ecran-appli').dataset.vue === 'liste');
      verifier(await page.locator('.nav-mobile').isVisible(), 'téléphone : fil d\'Ariane visible');
      verifier((await page.locator('#ariane .miette').allTextContents()).join('') === '~/Boulot/', 'téléphone : ~/ › Boulot/');
      verifier((await page.locator('#sous-dossiers button').count()) === 2, 'téléphone : sous-dossiers Projets/ et Réunions/');
      await page.click('#ariane .miette >> nth=0');
      verifier((await noms()).length === 5, 'téléphone : ~/ revient à la racine');
      await page.click('.liste-notes a >> nth=0');
      await page.waitForSelector('#note:not([hidden])');
      const largeur = await page.evaluate(() => document.documentElement.scrollWidth);
      verifier(largeur <= 390, 'téléphone : note sans défilement horizontal (' + largeur + ' px)');
      if (process.argv.includes('--captures')) {
        const dossier = process.argv[process.argv.indexOf('--captures') + 1] || '.';
        await page.screenshot({ path: path.join(dossier, 'etape4-mobile-note.png') });
        await page.evaluate(() => { location.hash = '#/'; });
        await page.click('#ariane .miette >> nth=0');
        await page.screenshot({ path: path.join(dossier, 'etape4-mobile-liste.png') });
        await page.setViewportSize({ width: 1440, height: 900 });
        await ouvrir('Cairn — plan V1');
        await page.click('.bascule [data-mode="split"]');
        await page.screenshot({ path: path.join(dossier, 'etape4-desktop.png') });
      }

      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Apparence : styles Papier et Page nue');
    {
      const sw = fs.readFileSync(path.join(RACINE, 'sw.js'), 'utf8');
      verifier(sw.includes("'css/sobre.css'"), 'sw.js : css/sobre.css dans la coquille');
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(base + '/');
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.evaluate(async () => {
        const m = await import('/js/notes.js');
        const long = Array.from({ length: 70 }, (_, i) => (i % 9 ? 'Ligne ' + i + ' assez longue pour passer à la ligne dans un panneau étroit de l\'éditeur, avec **gras** et [[Potager]].' : '')).join('\n');
        await m.creerNote({ title: 'Potager', content: long, folder: 'Maison/Jardin', tags: ['vert'] });
        await m.creerNote({ title: 'Été', content: 'court', folder: 'Maison', tags: [] });
      });
      await page.reload();
      await page.waitForSelector('.liste-notes a');
      const nom = () => page.textContent('.liste-notes a:last-child .ln-nom');
      const noms = async () => (await page.locator('.ln-nom').allTextContents()).sort().join(',');
      verifier((await page.getAttribute('html', 'data-style')) === 'terminal' && (await noms()).includes('potager.md') && Boolean(await nom()), 'Terminal par défaut (potager.md)');
      verifier(!(await page.locator('.t-sobre:visible').count()) && !(await page.isVisible('#bouton-dossiers')), 'Terminal : aucun élément des styles sobres');
      const choisir = async (style) => {
        await page.click('#bouton-menu');
        await page.click('#menu-principal [data-menu="apparence"]');
        await page.click('[data-style-choix="' + style + '"]');
        await page.click('#apparence-fermer');
      };
      // Les deux couches de l'éditeur doivent garder les mêmes mesures et la même hauteur de texte.
      const aligne = () => page.evaluate(() => {
        const [f, s] = [document.getElementById('editeur-fond'), document.getElementById('note-contenu')];
        const props = ['fontFamily', 'fontSize', 'lineHeight', 'paddingLeft', 'paddingRight', 'paddingTop', 'width'];
        const [a, b] = [getComputedStyle(f), getComputedStyle(s)];
        return props.every((p) => a[p] === b[p]) && Math.abs(f.scrollHeight - s.scrollHeight) <= 2 && a.fontFamily.includes('JetBrains Mono') && f.scrollHeight > 800;
      });
      for (const style of ['papier', 'page']) {
        await choisir(style);
        verifier((await page.getAttribute('html', 'data-style')) === style && (await noms()) === 'Potager,Été', style + ' : vrais titres dans la liste');
        verifier(!(await page.locator('.t-term:visible').count()), style + ' : décor du terminal retiré');
        verifier(await page.isVisible('.barre-haut .marque img'), style + ' : logo en haut (ordinateur)');
        if (style === 'page') await page.click('#bouton-dossiers');
        verifier((await page.locator('#arbre .nav-prefixe:visible').allTextContents()).join('|') === '└─ |   └─ ' && await page.isVisible('#arbre .bouton-replier'), style + ' : arborescence avec ses branches');
        if (style === 'page') await page.click('#bouton-dossiers');
        await page.click('.ln-nom[title="Potager"]');
        for (const [mode, largeur, hauteur] of [['edit', 1280, 800], ['split', 1280, 800], ['split', 900, 800], ['edit', 390, 844]]) {
          await page.setViewportSize({ width: largeur, height: hauteur });
          await page.evaluate((m) => document.querySelector('.bascule [data-mode="' + m + '"]').click(), mode);
          await page.waitForTimeout(80);
          verifier(await page.evaluate(() => {
            const n = getComputedStyle(document.querySelector('.ed-ligne'), '::before');
            const marge = parseFloat(getComputedStyle(document.getElementById('editeur-fond')).paddingLeft);
            return n.display !== 'none' && marge + parseFloat(n.left) >= -3 && parseFloat(n.left) + parseFloat(n.width) <= -4;
          }), style + ' : numéros de ligne dans la marge (' + mode + ', ' + largeur + ' px)');
          verifier(await aligne(), style + ' : curseur et texte alignés (' + mode + ', ' + largeur + ' px)');
          const deborde = await page.evaluate(() => {
            const r = (s) => document.querySelector(s).getBoundingClientRect();
            return document.documentElement.scrollWidth > innerWidth || r('#note-titre').bottom > r('.meta-note').top + 1 || r('.meta-note').bottom > r('.panneaux').top + 1;
          });
          verifier(!deborde, style + ' : titre, dossier et texte sans chevauchement (' + largeur + ' px)');
        }
        await page.click('#note .bouton-retour');
        // Téléphone : la loupe s'ouvre en champ de recherche.
        await page.waitForSelector('#ecran-appli[data-vue="liste"]');
        verifier(await page.isVisible('.barre-haut .marque img'), style + ' : logo en haut (téléphone)');
        verifier(await page.isVisible('#sous-dossiers .nav-prefixe'), style + ' : branches des dossiers (téléphone)');
        await page.click('.recherche .icone');
        await page.fill('#recherche', 'court');
        verifier((await noms()) === 'Été' && (await page.locator('#recherche').boundingBox()).width > 150, style + ', téléphone : loupe et recherche');
        await page.fill('#recherche', '');
        await page.setViewportSize({ width: 1280, height: 800 });
        const plus = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return r('#bouton-nouvelle').right <= r('.col-liste').right; });
        verifier(plus, style + ' : « + » au-dessus de la liste');
      }
      const extraits = await page.evaluate(async () => {
        const { extrait } = await import('/js/markdown.js');
        return ["Point d'entrée du thème **Dev**. Retour : [[_Accueil]].", '**Gras** au début', '- [ ] *italique* et ~~barré~~', '# Titre\n---\n> voir [le site](https://x.fr) et `a**b**`', 'me_os et 2 * 3 * 4, __fort__ _doux_'].map((t) => extrait(t));
      });
      verifier(extraits.join('|') === "Point d'entrée du thème Dev. Retour : _Accueil.|Gras au début|italique et barré|voir le site et a**b**|me_os et 2 * 3 * 4, fort doux", 'extraits de la liste sans signes Markdown (' + extraits.join(' | ') + ')');
      // Page nue : dossiers dans un volet.
      verifier(!(await page.isVisible('#col-dossiers')), 'page : dossiers rangés');
      await page.click('#bouton-dossiers');
      verifier(await page.isVisible('#col-dossiers') && (await page.textContent('#arbre')).includes('Toutes les notes'), 'page : ☰ ouvre les dossiers');
      await page.click('#arbre .ligne-nav:has-text("Jardin")');
      verifier(!(await page.isVisible('#col-dossiers')) && (await noms()) === 'Potager' && (await page.textContent('#filtre-actif')) === 'Maison / Jardin', 'page : dossier choisi, volet refermé');
      await page.click('#bouton-menu');
      await page.click('#menu-principal [data-menu="apparence"]');
      await page.click('[data-lumiere="light"]');
      await page.click('#apparence-fermer');
      await page.reload();
      await page.waitForSelector('.liste-notes a');
      verifier((await page.getAttribute('html', 'data-style')) === 'page' && (await page.getAttribute('html', 'data-theme')) === 'light'
        && (await page.getAttribute('meta[name="theme-color"]', 'content')) === '#fbfbf9', 'style et luminosité retenus après rechargement');
      await choisir('terminal');
      verifier((await noms()).includes('potager.md') && !(await page.locator('.t-sobre:visible').count()), 'retour au Terminal');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
      await page.context().close();
    }

    console.log('Code coloré et mermaid');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
      await page.goto(base + '/');
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.click('#bouton-nouvelle');
      await page.waitForSelector('#note:not([hidden])');
      await page.click('.bascule [data-mode="split"]');
      const md = [
        '```js', 'async function sauver(id) {', '  // une seule à la fois', "  return client.from('notes').eq('id', id) + 5000;", '}', '```', '',
        '```', 'SELECT nom, prix FROM produits WHERE prix > 10 ORDER BY nom;', '```', '',
        '```mermaid', 'flowchart LR', '  A[frappe] --> B{supabase}', '  B -->|ok| C[enregistré]', '  B -->|erreur| D[réessai]', '```', '',
        '```mermaid', 'ceci n est pas un diagramme', '```',
      ].join('\n');
      // Lignes vides dans un bloc de code : l'éditeur doit rester aligné ligne par ligne.
      await page.click('.bascule [data-mode="edit"]');
      // (note plus haute que l'écran, pour que la zone de saisie ait la hauteur de son contenu)
      await page.fill('#note-contenu', '```cs\nint banane = 2;\n\n\n\nd\n```\nfin' + '\nligne'.repeat(40));
      const alignement = await page.evaluate(() => {
        const lignes = [...document.querySelectorAll('#editeur-fond .ed-ligne')];
        const hauteurs = lignes.map((l) => l.getBoundingClientRect().height);
        const zone = document.getElementById('note-contenu');
        return { nulles: hauteurs.filter((h) => h < 1).length, n: lignes.length,
          ecart: Math.abs(document.getElementById('editeur-fond').offsetHeight - zone.scrollHeight) };
      });
      verifier(alignement.n === 48 && alignement.nulles === 0 && alignement.ecart <= 2,
        'lignes vides dans un bloc de code : hauteur gardée, éditeur aligné (' + JSON.stringify(alignement) + ')');
      await page.click('.bascule [data-mode="split"]');

      // Défilement lié : la section en haut de l'éditeur est aussi en haut de l'aperçu, dans les deux sens.
      const sections = [];
      for (let i = 1; i <= 30; i++) sections.push('## Section ' + i, '', ('mot ' + i + ' ').repeat(i % 3 ? 8 : 60), '', '- a\n- b\n- c', '');
      await page.fill('#note-contenu', sections.join('\n'));
      await page.waitForFunction(() => document.querySelectorAll('#note-apercu h2').length === 30);
      const decalage = async (depuis, numero) => page.evaluate(async ([depuis, numero]) => {
        const ed = document.querySelector('.panneau-edition'), ap = document.querySelector('.panneau-apercu');
        const haut = (el, p) => el.getBoundingClientRect().top - p.getBoundingClientRect().top;
        const ligne = [...document.querySelectorAll('#editeur-fond .ed-ligne')].find((l) => l.textContent === '## Section ' + numero);
        const titre = [...document.querySelectorAll('#note-apercu h2')].find((h) => h.textContent === 'Section ' + numero);
        if (depuis === 'edition') ed.scrollTop += haut(ligne, ed); else ap.scrollTop += haut(titre, ap);
        await new Promise((r) => setTimeout(r, 200));
        return Math.round(depuis === 'edition' ? haut(titre, ap) : haut(ligne, ed));
      }, [depuis, numero]);
      const versApercu = await decalage('edition', 17);
      await page.waitForTimeout(200);
      const versEditeur = await decalage('apercu', 8);
      verifier(Math.abs(versApercu) <= 4 && Math.abs(versEditeur) <= 4,
        'split : l\'aperçu suit le défilement de l\'éditeur, et l\'inverse (écarts ' + versApercu + ' et ' + versEditeur + ' px)');

      await page.fill('#note-contenu', md);
      await page.waitForSelector('#note-apercu .hljs-keyword', { timeout: 15000 });
      verifier(true, 'code coloré (highlight.js chargé à la demande)');
      const langues = await page.locator('#note-apercu .bloc-langue').allTextContents();
      verifier(langues[0] === 'js' && langues[1] === 'sql', 'langage affiché, deviné pour le bloc sans langage (' + langues.join(', ') + ')');
      verifier((await page.locator('#note-apercu .hljs-string').count()) >= 2 && (await page.locator('#note-apercu .hljs-comment').count()) === 1 && (await page.locator('#note-apercu .hljs-number').count()) >= 1, 'chaînes, commentaire et nombres colorés');
      const couleur = await page.evaluate(() => getComputedStyle(document.querySelector('#note-apercu .hljs-keyword')).color);
      verifier(couleur === 'rgb(240, 180, 90)', 'mots-clés en ambre (' + couleur + ')');

      await page.click('#note-apercu .bouton-copier >> nth=0');
      await page.waitForFunction(() => document.querySelector('#note-apercu .bouton-copier').textContent === 'copié ✓');
      const copie = await page.evaluate(() => navigator.clipboard.readText());
      verifier(copie.startsWith('async function sauver(id) {') && copie.includes('+ 5000;'), 'bouton copier : le code brut est copié');

      await page.waitForSelector('#note-apercu .mermaid-svg svg', { timeout: 30000 });
      verifier(true, 'diagramme mermaid dessiné (chargé à la demande)');
      const textes = await page.locator('#note-apercu .mermaid-svg svg').innerHTML();
      const largeurSvg = await page.evaluate(() => document.querySelector('#note-apercu .mermaid-svg svg').getBoundingClientRect().width);
      verifier(largeurSvg > 500, 'diagramme à sa taille réelle, pas rétréci (' + Math.round(largeurSvg) + ' px)');
      verifier(textes.includes('frappe') && textes.includes('enregistré') && textes.includes('réessai'), 'étiquettes du diagramme présentes');
      verifier((await page.locator('#note-apercu .mermaid-svg script, #note-apercu .mermaid-svg foreignObject').count()) === 0, 'SVG assaini (ni script ni foreignObject)');
      await page.waitForSelector('#note-apercu .bloc-mermaid-erreur', { timeout: 15000 });
      verifier((await page.textContent('#note-apercu .bloc-mermaid-erreur')).startsWith('mermaid : '), 'diagramme invalide : message d\'erreur à sa place');
      verifier(await page.evaluate(() => !document.querySelector('body > [id^="dcairn-mermaid"], body > svg[id^="cairn-mermaid"]')), 'pas de reste de mermaid dans la page');

      await luminosite(page, 'light');
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#note-apercu .hljs-keyword')).color === 'rgb(138, 90, 18)', null, { timeout: 15000 });
      verifier(true, 'thème clair : couleurs du code adaptées');
      await page.waitForSelector('#note-apercu .mermaid-svg svg', { timeout: 15000 });
      verifier(true, 'thème clair : diagramme redessiné');
      if (process.argv.includes('--captures')) {
        const dossier = process.argv[process.argv.indexOf('--captures') + 1] || '.';
        await luminosite(page, 'dark');
        await page.waitForSelector('#note-apercu .mermaid-svg svg', { timeout: 15000 });
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(dossier, 'code-mermaid.png') });
        await page.click('#bouton-lier');
        await page.waitForSelector('#palette-liens[open]');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({ path: path.join(dossier, 'palette-mobile.png') });
        await page.keyboard.press('Escape');
      }
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Historique des versions');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      const ID = '0000000a-0000-4000-8000-00000000000a';
      const versions = () => page.evaluate((id) => JSON.parse(localStorage.getItem('faux-supabase-versions') || '[]').filter((v) => v.note_id === id), ID);
      const enregistre = () => page.waitForFunction(() => /● enregistré \d/.test(document.getElementById('etat-sauvegarde').textContent));
      await page.goto(base + '/');
      await page.evaluate((id) => {
        const moi = '00000000-0000-0000-0000-000000000001';
        const il = (h) => new Date(Date.now() - h * 3600000).toISOString();
        localStorage.setItem('faux-supabase-notes', JSON.stringify([{ id, user_id: moi, title: 'Journal', folder: '', tags: [],
          content: 'un\ndeux bis\ntrois\nquatre', created_at: il(1000), updated_at: il(1) }]));
        localStorage.setItem('faux-supabase-versions', JSON.stringify([
          { id: 'v1', note_id: id, user_id: moi, title: 'Journal', folder: '', tags: [], content: 'un\ndeux\ntrois', created_at: il(0.5) },
          { id: 'v0', note_id: id, user_id: moi, title: 'Brouillon', folder: '', tags: [], content: 'un', created_at: il(24 * 40) },
        ]));
      }, ID);
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.waitForFunction(() => document.querySelector('.ln-nom') && document.querySelector('.ln-nom').textContent.includes('journal'));
      await page.evaluate((id) => { location.hash = '#/note/' + id; }, ID);
      await page.waitForFunction(() => document.getElementById('note-titre').value === 'Journal');

      await page.click('#bouton-historique');
      await page.waitForSelector('#dialogue-historique[open] button.historique-version');
      const liste = await page.evaluate(() => ({
        groupes: [...document.querySelectorAll('.historique-groupe')].map((g) => g.textContent),
        compte: document.getElementById('historique-compte').textContent,
        choisie: document.querySelector('button.historique-version[aria-pressed="true"]')?.textContent,
        details: [...document.querySelectorAll('button.historique-version')].map((b) => b.textContent),
      }));
      verifier(liste.compte === '· 2 versions' && liste.groupes[0] === "aujourd'hui" && liste.groupes[1] === 'cette année · 1 par semaine',
        'versions groupées par période (' + liste.groupes.join(', ') + ')');
      verifier(/\+2 −0/.test(liste.details[0]) && /plus ancienne gardée/.test(liste.details[1]) && /« Brouillon »/.test(liste.details[1]),
        'chaque version : lignes ajoutées et retirées, ancien titre signalé ' + JSON.stringify(liste.details));
      const diff = await page.evaluate(() => ({
        ajouts: [...document.querySelectorAll('#historique-diff .diff-ajout')].map((e) => e.textContent),
        retraits: [...document.querySelectorAll('#historique-diff .diff-retrait')].map((e) => e.textContent),
        ecart: document.getElementById('historique-ecart').textContent,
        bouton: document.getElementById('historique-restaurer').textContent,
      }));
      verifier(diff.retraits.join('|') === '- deux' && diff.ajouts.join('|') === '+ deux bis|+ quatre' && /→ actuelle\+2 −1/.test(diff.ecart) && /^restaurer \d\d:\d\d$/.test(diff.bouton),
        'différences entre la version choisie et l\'actuelle (' + JSON.stringify(diff) + ')');
      await page.click('#historique-voir');
      const apercu = await page.evaluate(() => ({ visible: !document.getElementById('historique-apercu').hidden, texte: document.getElementById('historique-apercu').textContent, bouton: document.getElementById('historique-voir').textContent }));
      verifier(apercu.visible && apercu.texte.includes('deux') && !apercu.texte.includes('quatre') && apercu.bouton === 'différences', '« voir » affiche la version rendue');
      await page.click('#historique-voir');
      // Sur téléphone : bouton « log » caché, l'historique est dans le menu ⋯ quand une note est ouverte.
      await page.click('#historique-fermer');
      await page.setViewportSize({ width: 390, height: 844 });
      verifier(!(await page.isVisible('#bouton-historique')), 'téléphone : bouton log caché (place pour le titre)');
      await page.click('#bouton-menu');
      await page.click('#menu-principal [data-menu="historique"]');
      await page.waitForSelector('#dialogue-historique[open] button.historique-version');
      verifier(true, 'téléphone : historique ouvert depuis le menu ⋯');
      await page.setViewportSize({ width: 1280, height: 800 });
      if (process.argv.includes('--captures')) {
        const dossier = process.argv[process.argv.indexOf('--captures') + 1] || '.';
        await page.screenshot({ path: path.join(dossier, 'historique-desktop.png') });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({ path: path.join(dossier, 'historique-mobile.png') });
        await page.setViewportSize({ width: 1280, height: 800 });
      }

      await page.click('#historique-restaurer');
      await page.waitForFunction(() => !document.getElementById('dialogue-historique').open);
      const apres = await versions();
      verifier((await page.inputValue('#note-contenu')) === 'un\ndeux\ntrois' && (await page.inputValue('#note-titre')) === 'Journal',
        'restaurer remet le contenu (le titre reste)');
      verifier(apres.length === 3 && apres.some((v) => v.content === 'un\ndeux bis\ntrois\nquatre'), 'l\'état d\'avant la restauration est gardé comme version');

      // Le « trigger » : une version de l'ancien état à chaque changement, au plus une toutes les 10 min.
      await page.evaluate(() => localStorage.setItem('faux-supabase-delai-version', '0'));
      await page.click('#note-contenu');
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\ncinq');
      await enregistre();
      verifier((await versions()).length === 4, 'modification : l\'ancien état devient une version');
      await page.evaluate(() => localStorage.removeItem('faux-supabase-delai-version'));
      await page.keyboard.type('\nsix');
      await enregistre();
      verifier((await versions()).length === 4, 'moins de 10 minutes après : pas de nouvelle version');

      await page.evaluate(() => localStorage.setItem('faux-supabase-panne', '1'));
      await page.click('#bouton-historique');
      await page.waitForFunction(() => /besoin du réseau/.test(document.getElementById('historique-message').textContent));
      verifier(await page.locator('#historique-restaurer').isDisabled(), 'hors ligne : message, rien à restaurer');
      await page.evaluate(() => { localStorage.removeItem('faux-supabase-panne'); localStorage.setItem('faux-supabase-sans-versions', '1'); });
      await page.click('#historique-fermer');
      await page.click('#bouton-historique');
      await page.waitForFunction(() => /versions\.sql/.test(document.getElementById('historique-message').textContent));
      verifier(true, 'table absente : message qui renvoie à supabase/versions.sql');
      await page.evaluate(() => localStorage.removeItem('faux-supabase-sans-versions'));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('dialogue-historique').open);

      await page.click('#bouton-supprimer');
      await page.click('#dialogue-ok');
      await page.waitForFunction(() => location.hash === '#/');
      verifier((await versions()).length === 0, 'supprimer la note supprime son historique');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Note du jour et listes');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.goto(base + '/');
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      const aujourdhui = await page.evaluate(() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); });
      await page.click('#bouton-jour'); await page.click('#menu-jour [data-decalage="0"]');
      await page.waitForFunction((t) => document.getElementById('note-titre').value === t, aujourdhui);
      const jour = await page.evaluate(() => {
        const z = document.getElementById('note-contenu');
        return { contenu: z.value, curseur: z.selectionStart, focus: document.activeElement === z };
      });
      verifier(jour.contenu === '## À faire\n- [ ] \n\n## Notes\n' && jour.focus && jour.curseur === '## À faire\n- [ ] '.length,
        'note du jour : titre ' + aujourdhui + ', petit modèle, curseur sur la première tâche');
      const stockee = () => page.evaluate((t) => JSON.parse(localStorage.getItem('faux-supabase-notes')).filter((n) => n.title === t), aujourdhui);
      await page.waitForFunction((t) => JSON.parse(localStorage.getItem('faux-supabase-notes') || '[]').some((n) => n.title === t), aujourdhui);
      verifier((await stockee())[0].folder === 'journal', 'rangée dans journal/');

      // Listes : Entrée continue la puce, Entrée sur un élément vide termine la liste.
      await page.keyboard.type('appeler le garage');
      await page.keyboard.press('Enter');
      await page.keyboard.type('finir la maquette');
      const zone = () => page.inputValue('#note-contenu');
      verifier((await zone()).startsWith('## À faire\n- [ ] appeler le garage\n- [ ] finir la maquette\n'), 'Entrée après « - [ ] … » : nouvelle case « - [ ] »');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      verifier((await zone()).startsWith('## À faire\n- [ ] appeler le garage\n- [ ] finir la maquette\n\n\n## Notes'), 'Entrée sur une case vide : la case disparaît, fin de la liste');
      await page.fill('#note-contenu', '');
      await page.keyboard.type('- un');
      await page.keyboard.press('Enter');
      await page.keyboard.type('deux');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await page.keyboard.type('fin');
      verifier((await zone()) === '- un\n- deux\nfin', 'liste « - » continuée puis terminée (' + JSON.stringify(await zone()) + ')');
      await page.fill('#note-contenu', '');
      await page.keyboard.type('  9. neuf');
      await page.keyboard.press('Enter');
      verifier((await zone()) === '  9. neuf\n  10. ', 'liste numérotée : numéro suivant, retrait gardé');
      await page.fill('#note-contenu', '');
      await page.keyboard.type('```\n- dans le code');
      await page.keyboard.press('Enter');
      verifier((await zone()) === '```\n- dans le code\n', 'dans un bloc de code : Entrée normale');
      await page.keyboard.press('Control+z');
      verifier((await zone()) === '```\n- dans le code', 'Ctrl+Z annule la dernière saisie (' + JSON.stringify(await zone()) + ')');
      await page.keyboard.press('Control+Shift+z');
      verifier((await zone()) === '```\n- dans le code\n', 'Ctrl+Maj+Z rétablit');
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+y');
      verifier((await zone()) === '```\n- dans le code\n', 'Ctrl+Y rétablit aussi');

      // Ctrl+Z ne doit pas ramener le texte d'une autre note : on vide cette note, on en ouvre une autre.
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Delete');
      verifier((await zone()) === '', 'note vidée');
      await page.waitForFunction(() => /● enregistré \d/.test(document.getElementById('etat-sauvegarde').textContent));
      await page.click('#bouton-nouvelle');
      await page.waitForFunction((t) => document.getElementById('note-titre').value !== t, aujourdhui);
      await page.waitForTimeout(300);
      const avantUndo = await zone();
      await page.focus('#note-contenu');
      await page.keyboard.press('Control+z');
      await page.waitForTimeout(100);
      verifier((await zone()) === avantUndo, 'Ctrl+Z après changement de note : rien ne réapparaît (' + JSON.stringify((await zone()).slice(0, 40)) + ')');
      // Retour à la note du jour pour la suite de l'essai.
      await page.click('#bouton-jour'); await page.click('#menu-jour [data-decalage="0"]');
      await page.waitForFunction((t) => document.getElementById('note-titre').value === t, aujourdhui);

      // Cases à cocher de l'aperçu : cliquer coche dans le Markdown et enregistre.
      await page.fill('#note-contenu', '- [ ] un\n- [x] deux\n- [ ] \n```\n- [ ] code\n```\n> 1. [ ] cité\n- a\n  - [ ] imbriqué');
      await page.click('.bascule [data-mode="split"]');
      await page.waitForFunction(() => document.querySelectorAll('#note-apercu input[data-tache]').length === 4);
      verifier(await page.evaluate(() => [...document.querySelectorAll('#note-apercu input[type="checkbox"]')].every((c) => !c.disabled)), 'cases de l\'aperçu cliquables (code et « - [ ] » vide exclus)');
      await page.click('#note-apercu input[data-tache="0"]');
      await page.waitForFunction(() => document.getElementById('note-contenu').value.startsWith('- [x] un'));
      await page.click('#note-apercu input[data-tache="1"]');
      await page.click('#note-apercu input[data-tache="3"]');
      await page.click('#note-apercu input[data-tache="2"]');
      await page.waitForFunction(() => /● enregistré \d/.test(document.getElementById('etat-sauvegarde').textContent));
      const coche = await zone();
      verifier(coche === '- [x] un\n- [ ] deux\n- [ ] \n```\n- [ ] code\n```\n> 1. [x] cité\n- a\n  - [x] imbriqué', 'cocher / décocher modifie la bonne ligne (' + JSON.stringify(coche) + ')');
      verifier((await stockee())[0].content === coche, 'case cochée enregistrée aussitôt');
      const barree = await page.evaluate(() => getComputedStyle(document.querySelector('#note-apercu input[data-tache="0"]').closest('li')).textDecorationLine);
      verifier(barree === 'line-through', 'tâche faite barrée');

      // Deuxième clic : la même note est rouverte, pas de doublon.
      await page.evaluate(() => { location.hash = '#/'; });
      await page.waitForFunction(() => location.hash === '#/');
      await page.click('#bouton-jour'); await page.click('#menu-jour [data-decalage="0"]');
      await page.waitForFunction((t) => document.getElementById('note-titre').value === t, aujourdhui);
      await page.waitForTimeout(300);
      verifier((await stockee()).length === 1, 'deuxième clic : la note du jour est rouverte, pas recréée');
      // Autre jour : demain, ou une date choisie, avec le même modèle.
      const jourPlus = (n) => page.evaluate((n) => { const d = new Date(); d.setDate(d.getDate() + n); const p = (x) => String(x).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }, n);
      const demain = await jourPlus(1);
      await page.click('#bouton-jour');
      verifier((await page.textContent('#menu-jour [data-decalage="1"]')).includes(demain), 'menu ◷ : demain avec sa date');
      await page.click('#menu-jour [data-decalage="1"]');
      await page.waitForFunction((t) => document.getElementById('note-titre').value === t, demain);
      verifier((await page.inputValue('#note-contenu')) === '## À faire\n- [ ] \n\n## Notes\n' && await page.isHidden('#menu-jour'), 'note de demain créée avec le modèle, menu refermé');
      await page.click('#bouton-jour');
      await page.fill('#jour-choisi', '2026-12-24');
      await page.waitForFunction(() => document.getElementById('note-titre').value === '2026-12-24');
      const noel = await page.evaluate(() => JSON.parse(localStorage.getItem('faux-supabase-notes')).find((n) => n.title === '2026-12-24'));
      verifier(noel && noel.folder === 'journal', 'date choisie : note 2026-12-24 dans journal/');
      await page.click('#bouton-jour');
      await page.keyboard.press('Escape');
      verifier(await page.isHidden('#menu-jour'), 'Échap referme le menu');

      await page.setViewportSize({ width: 390, height: 844 });
      await page.click('#bouton-jour');
      const menuBord = await page.evaluate(() => { const r = document.getElementById('menu-jour').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; });
      verifier(menuBord[0] >= 0 && menuBord[1] <= 390, 'téléphone : menu ◷ dans l\'écran (' + menuBord + ')');
      if (process.argv.includes('--captures')) await page.screenshot({ path: path.join(process.argv[process.argv.indexOf('--captures') + 1] || '.', 'menu-jour-mobile.png') });
      await page.keyboard.press('Escape');
      const largeur = await page.evaluate(() => document.getElementById('bouton-jour').getBoundingClientRect().width);
      verifier(largeur >= 44 && largeur < 70, 'téléphone : bouton ◷ compact (' + Math.round(largeur) + ' px)');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Cases à cocher sur téléphone (tactile)');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true, options: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } });
      await page.goto(base + '/');
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.tap('#bouton-jour'); await page.tap('#menu-jour [data-decalage="0"]');
      await page.waitForFunction(() => document.activeElement === document.getElementById('note-contenu'));
      await page.keyboard.type('appeler le garage');
      await page.keyboard.press('Enter');
      await page.keyboard.type('pain');
      await page.tap('.bascule [data-mode="view"]');
      await page.waitForSelector('#note-apercu input[data-tache="1"]');
      await page.tap('#note-apercu input[data-tache="0"]');
      await page.waitForFunction(() => document.getElementById('note-contenu').value.includes('- [x] appeler le garage\n- [ ] pain'));
      verifier(true, 'téléphone, mode view : toucher la case la coche');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Tâches ouvertes');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      const ids = ['0000000e-0000-4000-8000-00000000000e', '0000000f-0000-4000-8000-00000000000f', '00000010-0000-4000-8000-000000000010'];
      await page.goto(base + '/');
      await page.evaluate((ids) => {
        const moi = '00000000-0000-0000-0000-000000000001';
        const n = (id, title, content, jour) => ({ id, user_id: moi, title, folder: '', tags: [], content, created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-0' + jour + 'T10:00:00.000Z' });
        localStorage.setItem('faux-supabase-notes', JSON.stringify([
          n(ids[0], 'Courses', '- [ ] lait\n- [x] café\n- [ ] pain', 4),
          n(ids[1], '2026-11-06', '## À faire\n- [ ] appeler le garage\n```\n- [ ] pas une tâche\n```', 6),
          n(ids[2], 'Sans tâche', 'rien à faire', 5),
        ]));
      }, ids);
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForFunction(() => document.querySelectorAll('#liste-notes .ln-nom').length === 3);
      verifier((await page.textContent('#menu-taches-compte')) === '3', 'menu ⋯ : nombre de tâches ouvertes');
      await page.click('#bouton-menu');
      await page.click('#menu-principal [data-menu="taches"]');
      await page.waitForFunction(() => location.hash === '#/taches' && !document.getElementById('vue-taches').hidden);
      const lignes = () => page.evaluate(() => [...document.querySelectorAll('#taches-liste .tache')].map((l) => l.querySelector('.tache-texte').textContent + ' | ' + l.querySelector('.tache-note').textContent));
      const l1 = await lignes();
      verifier(JSON.stringify(l1) === JSON.stringify(['appeler le garage | 2026-11-06', 'lait | Courses', 'pain | Courses']),
        'page des tâches : non cochées seulement, notes récentes d\'abord, code ignoré (' + JSON.stringify(l1) + ')');
      verifier((await page.textContent('#taches-compte')) === '3 tâches · 2 notes' && await page.isHidden('#note-vide'), 'compte des tâches affiché');
      await page.click('#taches-liste .tache:nth-child(3) input');
      await page.waitForFunction(() => document.querySelectorAll('#taches-liste .tache').length === 2);
      const courses = await page.evaluate((id) => JSON.parse(localStorage.getItem('faux-supabase-notes')).find((n) => n.id === id).content, ids[0]);
      verifier(courses === '- [ ] lait\n- [x] café\n- [x] pain', 'cocher : la bonne ligne cochée dans la note, enregistrée, retirée de la liste');
      verifier((await page.textContent('#menu-taches-compte')) === '2', 'compte du menu mis à jour');
      await page.click('#taches-liste .tache-texte:text-is("lait")');
      await page.waitForFunction(() => document.getElementById('note-titre').value === 'Courses' && document.getElementById('vue-taches').hidden);
      verifier(true, 'toucher le texte ouvre la note');
      await page.evaluate(() => { location.hash = '#/taches'; });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForSelector('#vue-taches:not([hidden])');
      verifier(await page.isVisible('.bouton-retour-taches') && await page.isVisible('#taches-liste'), 'téléphone : page des tâches et ← visibles');
      await page.click('.bouton-retour-taches');
      await page.waitForFunction(() => location.hash === '#/' && document.getElementById('vue-taches').hidden);
      verifier(await page.isVisible('#liste-notes'), '← : retour à la liste des notes');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Recherche avancée');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.goto(base + '/');
      await page.evaluate(() => {
        const moi = '00000000-0000-0000-0000-000000000001';
        const il = (j) => new Date(Date.now() - j * 864e5).toISOString();
        const n = (i, title, folder, tags, content, jours) => ({ id: '0000002' + i + '-0000-4000-8000-00000000002' + i, user_id: moi, title, folder, tags, content, created_at: il(90), updated_at: il(jours) });
        localStorage.setItem('faux-supabase-notes', JSON.stringify([
          n(1, 'API Cairn', 'travail', ['dev'], 'la sauvegarde auto passe par notes.js', 1),
          n(2, 'Supabase', 'travail/projets', ['dev', 'base'], 'auto : sauvegarde des notes', 12),
          n(3, 'Recettes', 'perso', ['cuisine'], 'sauvegarde auto du four', 60),
          n(4, 'Sauvegarde', 'perso', [], 'rien', 3),
        ]));
      });
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForFunction(() => document.querySelectorAll('#liste-notes .ln-nom').length === 4);
      const noms = () => page.evaluate(() => [...document.querySelectorAll('#liste-notes .ln-nom')].map((e) => e.textContent).sort().join(','));
      await page.fill('#recherche', 'sauvegarde auto');
      await page.waitForTimeout(200);
      verifier((await noms()) === 'api-cairn.md,recettes.md,supabase.md', 'recherche : tous les mots, dans n\'importe quel ordre (' + await noms() + ')');
      await page.click('#bouton-filtres');
      await page.waitForSelector('#panneau-filtres:not([hidden])');
      await page.check('#pf-exact');
      await page.waitForTimeout(100);
      verifier((await noms()) === 'api-cairn.md,recettes.md', 'expression exacte');
      await page.selectOption('#pf-dossier', 'travail');
      await page.waitForTimeout(100);
      verifier((await noms()) === 'api-cairn.md', 'dossier (sous-dossiers compris)');
      verifier((await page.textContent('#pf-compte')) === '1 note', 'le panneau compte les notes trouvées');
      await page.uncheck('#pf-exact');
      await page.selectOption('#pf-tag-ajout', 'dev');
      await page.selectOption('#pf-tag-ajout', 'base');
      await page.waitForTimeout(100);
      verifier((await noms()) === 'supabase.md' && (await page.locator('#pf-tags-choisis .pf-puce').count()) === 2, 'plusieurs tags : tous requis');
      await page.click('#pf-tags-choisis .pf-puce:has-text("base")');
      await page.click('#pf-periode button[data-valeur="semaine"]');
      await page.waitForTimeout(100);
      verifier((await noms()) === 'api-cairn.md', 'modifiée cette semaine');
      verifier(/7 derniers jours/.test(await page.textContent('#filtre-actif')) && await page.evaluate(() => document.getElementById('bouton-filtres').classList.contains('actif')), 'filtres rappelés au-dessus de la liste, bouton ⚲ allumé');
      await page.click('#pf-effacer');
      await page.fill('#recherche', 'sauvegarde');
      await page.click('#pf-dans button[data-valeur="titre"]');
      await page.waitForTimeout(100);
      verifier((await noms()) === 'sauvegarde.md', 'titre seul');
      await page.keyboard.press('Escape');
      verifier(await page.isHidden('#panneau-filtres'), 'Échap referme le panneau');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.click('#bouton-filtres');
      const bords = await page.evaluate(() => { const r = document.getElementById('panneau-filtres').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; });
      verifier(bords[0] >= 0 && bords[1] <= 390, 'téléphone : panneau dans l\'écran (' + bords + ')');
      if (process.argv.includes('--captures')) await page.screenshot({ path: path.join(process.argv[process.argv.indexOf('--captures') + 1] || '.', 'filtres-mobile.png') });
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Ordre, épinglage, arborescence repliable');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.goto(base + '/');
      await page.evaluate(() => {
        const moi = '00000000-0000-0000-0000-000000000001';
        const n = (i, title, folder, jour) => ({ id: '0000003' + i + '-0000-4000-8000-00000000003' + i, user_id: moi, title, folder, tags: [], content: 'x',
          created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-' + String(jour).padStart(2, '0') + 'T10:00:00.000Z' });
        localStorage.setItem('faux-supabase-notes', JSON.stringify([
          n(1, 'zèbre', 'animaux/afrique', 20), n(2, 'Abeille', 'animaux', 1), n(3, '_Accueil', '', 2),
          n(4, 'Note 10', 'divers', 3), n(5, 'note 2', 'divers', 4), n(6, 'Éléphant', 'animaux/afrique', 5),
        ]));
        localStorage.removeItem('cairn-dossiers-replies');
      });
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForFunction(() => document.querySelectorAll('#liste-notes .ln-nom').length === 6);
      const noms = await page.locator('#liste-notes .ln-nom').allTextContents();
      verifier(noms.join(',') === '_accueil.md,abeille.md,elephant.md,note-2.md,note-10.md,zebre.md',
        '« _ » en tête, puis ordre alphabétique (accents, casse, nombres) (' + noms.join(',') + ')');
      const lignes = () => page.evaluate(() => [...document.querySelectorAll('#arbre .ligne-arbre .nav-nom')].map((e) => e.textContent).join(','));
      verifier((await lignes()) === 'animaux/,afrique/,divers/', 'arborescence dépliée par défaut');
      await page.click('#arbre .bouton-replier[aria-label="Replier animaux"]');
      verifier((await lignes()) === 'animaux/,divers/' && (await page.getAttribute('#arbre .bouton-replier', 'aria-expanded')) === 'false', 'replier un dossier cache ses sous-dossiers');
      await page.reload();
      await page.waitForFunction(() => document.querySelectorAll('#liste-notes .ln-nom').length === 6);
      verifier((await lignes()) === 'animaux/,divers/', 'dossier replié retenu après rechargement');
      await page.click('#arbre .bouton-replier[aria-label="Déplier animaux"]');
      verifier((await lignes()) === 'animaux/,afrique/,divers/', 'déplier');
      // Note du jour : tag a-trier.
      await page.click('#bouton-jour'); await page.click('#menu-jour [data-decalage="0"]');
      await page.waitForFunction(() => /^\d{4}-\d\d-\d\d$/.test(document.getElementById('note-titre').value));
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('faux-supabase-notes')).some((n) => /^\d{4}-\d\d-\d\d$/.test(n.title)));
      const jour = await page.evaluate(() => JSON.parse(localStorage.getItem('faux-supabase-notes')).find((n) => /^\d{4}-\d\d-\d\d$/.test(n.title)));
      verifier(JSON.stringify(jour.tags) === '["a-trier"]', 'note du jour créée avec le tag a-trier');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Graphe des notes');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.goto(base + '/');
      await page.evaluate(() => {
        const moi = '00000000-0000-0000-0000-000000000001';
        const n = (i, title, folder, content) => ({ id: '0000004' + i + '-0000-4000-8000-00000000004' + i, user_id: moi, title, folder, tags: [], content,
          created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-0' + i + 'T10:00:00.000Z' });
        localStorage.setItem('faux-supabase-notes', JSON.stringify([
          n(1, '_Accueil', '', 'Voir [[Cairn]], [[recettes|mes recettes]] et [[Cairn]] encore.'),
          n(2, 'Cairn', 'travail', 'Lié à [[API]] et [[Inexistante]].\n```\n[[Recettes]] dans du code\n```'),
          n(3, 'API', 'travail/dev', 'Retour vers [[cairn]].'),
          n(4, 'Recettes', 'perso', 'rien'),
          n(5, 'Orpheline', 'perso', 'seule'),
        ]));
      });
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForFunction(() => document.querySelectorAll('#liste-notes .ln-nom').length === 5);
      await page.click('#bouton-menu');
      await page.click('#menu-principal [data-menu="graphe"]');
      await page.waitForFunction(() => location.hash === '#/graphe' && document.querySelectorAll('#graphe-zone .graphe-noeud').length === 5);
      const g = await page.evaluate(() => ({ compte: document.getElementById('graphe-compte').textContent, aretes: document.querySelectorAll('#graphe-zone line').length,
        legende: document.getElementById('graphe-legende').textContent, filtres: [...document.querySelectorAll('#graphe-filtres button')].map((b) => b.textContent) }));
      verifier(g.compte === '5 notes · 3 liens' && g.aretes === 3, 'graphe : toutes les notes, liens résolus sans doublon ni code ni lien cassé (' + g.compte + ')');
      verifier(g.filtres.join(',') === 'tout,~/perso,~/travail,orphelines' && g.legende.includes('travail/') && g.legende.includes('~/'), 'filtres par dossier et légende des couleurs');
      const tailles = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#graphe-zone .graphe-noeud')].map((e) => [e.getAttribute('aria-label'), +e.querySelector('circle').getAttribute('r')])));
      verifier(tailles.Cairn > tailles.API && tailles.API > tailles.Orpheline, 'taille selon le nombre de liens');
      const dedans = await page.evaluate(() => { const z = document.getElementById('graphe-zone').getBoundingClientRect();
        return [...document.querySelectorAll('#graphe-zone circle')].every((c) => { const r = c.getBoundingClientRect(); return r.left >= z.left - 1 && r.right <= z.right + 1 && r.top >= z.top - 1 && r.bottom <= z.bottom + 1; }); });
      verifier(dedans, 'graphe cadré : tous les points visibles');
      await page.click('#graphe-zone .graphe-noeud[aria-label="Cairn"]');
      await page.waitForSelector('#graphe-bulle:not([hidden])');
      const choix = await page.evaluate(() => ({ titre: document.getElementById('graphe-bulle-titre').textContent, infos: document.getElementById('graphe-bulle-infos').textContent,
        voisins: [...document.querySelectorAll('.graphe-noeud.voisin')].map((e) => e.getAttribute('aria-label')).sort().join(','), actives: document.querySelectorAll('line.active').length }));
      verifier(choix.titre === 'Cairn' && choix.infos === 'travail/ · 2 liens' && choix.voisins === 'API,_Accueil' && choix.actives === 2, 'toucher un point : ses liens et voisines en avant (' + JSON.stringify(choix) + ')');
      if (process.argv.includes('--captures')) await page.screenshot({ path: path.join(process.argv[process.argv.indexOf('--captures') + 1] || '.', 'graphe-desktop.png') });
      // Zoom : les points grossissent, le texte garde sa taille à l'écran.
      const mesure = () => page.evaluate(() => { const g = document.querySelector('#graphe-zone .graphe-noeud[aria-label="Cairn"]');
        return { texte: g.querySelector('text').getBoundingClientRect().height, point: g.querySelector('circle').getBoundingClientRect().height }; });
      const avantZoom = await mesure();
      const zg = await page.locator('#graphe-zone').boundingBox();
      await page.mouse.move(zg.x + zg.width / 2, zg.y + zg.height / 2);
      for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);
      await page.waitForTimeout(200);
      const apresZoom = await mesure();
      verifier(apresZoom.point > avantZoom.point * 1.8 && Math.abs(apresZoom.texte - avantZoom.texte) < 2,
        'zoom : points agrandis, texte de taille constante (' + JSON.stringify([avantZoom, apresZoom]) + ')');
      await page.click('#graphe-filtres button:has-text("orphelines")');
      await page.waitForFunction(() => document.querySelectorAll('#graphe-zone .graphe-noeud').length === 1);
      verifier((await page.getAttribute('#graphe-zone .graphe-noeud', 'aria-label')) === 'Orpheline', 'filtre « orphelines »');
      await page.click('#graphe-filtres button:has-text("~/travail")');
      await page.waitForFunction(() => document.querySelectorAll('#graphe-zone .graphe-noeud').length === 2);
      verifier((await page.textContent('#graphe-compte')) === '2 notes · 1 lien', 'filtre par dossier (sous-dossiers compris)');
      await page.click('#graphe-filtres button:has-text("tout")');
      await page.waitForFunction(() => document.querySelectorAll('#graphe-zone .graphe-noeud').length === 5);
      await page.click('#graphe-zone .graphe-noeud[aria-label="API"]');
      await page.click('#graphe-ouvrir');
      await page.waitForFunction(() => document.getElementById('note-titre').value === 'API' && document.getElementById('vue-graphe').hidden);
      verifier(true, '« ouvrir → » ouvre la note');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => { location.hash = '#/graphe'; });
      await page.waitForFunction(() => document.querySelectorAll('#graphe-zone .graphe-noeud').length === 5);
      const zoneMobile = await page.evaluate(() => { const r = document.getElementById('graphe-zone').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
      verifier(zoneMobile[0] >= 380 && zoneMobile[1] >= 320, 'téléphone : le graphe prend l\'écran (' + zoneMobile + ')');
      if (process.argv.includes('--captures')) await page.screenshot({ path: path.join(process.argv[process.argv.indexOf('--captures') + 1] || '.', 'graphe-mobile.png') });
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Imprimer une note');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      const ID = '00000011-0000-4000-8000-000000000011';
      await page.goto(base + '/');
      await page.evaluate((id) => {
        localStorage.setItem('faux-supabase-notes', JSON.stringify([{ id, user_id: '00000000-0000-0000-0000-000000000001', title: 'Crêpes', folder: 'cuisine', tags: ['recette'],
          content: '## Ingrédients\n- 250 g de farine\n- [ ] acheter du lait\n\n```js\nconst repos = 1;\n```', created_at: '2026-11-20T10:00:00.000Z', updated_at: '2026-11-25T10:00:00.000Z' }]));
      }, ID);
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.evaluate(() => { window.imprime = 0; window.print = () => { window.imprime++; }; });
      await page.click('#bouton-menu');
      verifier(await page.isHidden('#menu-imprimer'), 'menu ⋯ : pas d\'impression sans note ouverte');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('#liste-notes .ln-nom'));
      await page.evaluate((id) => { location.hash = '#/note/' + id; }, ID);
      await page.waitForFunction(() => document.getElementById('note-titre').value === 'Crêpes');
      await page.click('.bascule [data-mode="edit"]');
      await page.click('#bouton-menu');
      await page.click('#menu-principal [data-menu="imprimer"]');
      await page.waitForFunction(() => window.imprime === 1, null, { timeout: 5000 });
      verifier(true, 'menu ⋯ › « imprimer / PDF » lance l\'impression');
      await page.emulateMedia({ media: 'print' });
      const imp = await page.evaluate(() => {
        const vis = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; };
        return { barre: vis('.barre-haut'), liste: vis('.col-liste'), editeur: vis('.panneau-edition'), apercu: vis('#note-apercu'),
          titre: document.querySelector('.impression-titre')?.textContent, infos: document.querySelector('.impression-infos')?.textContent,
          code: !!document.querySelector('#note-apercu .hljs, #note-apercu .bloc-code'), fond: getComputedStyle(document.body).backgroundColor,
          texte: getComputedStyle(document.getElementById('note-apercu')).color };
      });
      verifier(!imp.barre && !imp.liste && !imp.editeur && imp.apercu, 'page imprimée : seulement l\'aperçu, même depuis le mode edit (' + JSON.stringify(imp) + ')');
      verifier(imp.titre === 'Crêpes' && imp.infos.includes('~/cuisine') && imp.infos.includes('#recette') && imp.infos.includes('modifiée le 25 novembre 2026'), 'en-tête : titre, dossier, tags, date');
      verifier(imp.fond === 'rgb(255, 255, 255)' && imp.texte === 'rgb(27, 29, 33)', 'fond blanc, texte noir (thème sombre à l\'écran)');
      if (process.argv.includes('--captures')) await page.pdf({ path: path.join(process.argv[process.argv.indexOf('--captures') + 1] || '.', 'note.pdf'), format: 'A4' });
      await page.emulateMedia({ media: 'screen' });
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Deux appareils');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      const ids = ['0000000b-0000-4000-8000-00000000000b', '0000000c-0000-4000-8000-00000000000c', '0000000d-0000-4000-8000-00000000000d'];
      await page.goto(base + '/');
      await page.evaluate((ids) => {
        const moi = '00000000-0000-0000-0000-000000000001';
        localStorage.setItem('faux-supabase-notes', JSON.stringify(ids.map((id, i) => ({ id, user_id: moi, title: ['Courses', 'Projet', 'Lectures'][i],
          folder: '', tags: [], content: 'version téléphone ' + i, created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-0' + (i + 1) + 'T10:00:00.000Z' }))));
      }, ids);
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForFunction(() => document.querySelectorAll('#liste-notes .ln-nom').length === 3);
      const ouvrirNote = async (id, titre) => {
        await page.evaluate((id) => { location.hash = '#/note/' + id; }, id);
        await page.waitForFunction((t) => document.getElementById('note-titre').value === t, titre);
      };
      // « Autre appareil » : écrit directement dans la base du faux backend.
      const ailleurs = (id, champs) => page.evaluate(([id, champs]) => {
        const l = JSON.parse(localStorage.getItem('faux-supabase-notes'));
        const i = l.findIndex((n) => n.id === id);
        if (champs) Object.assign(l[i], champs, { updated_at: new Date().toISOString() }); else l.splice(i, 1);
        localStorage.setItem('faux-supabase-notes', JSON.stringify(l));
      }, [id, champs]);
      const revenir = async () => {
        await page.waitForTimeout(2100);
        await page.evaluate(() => { localStorage.setItem('faux-supabase-lectures', '[]'); window.dispatchEvent(new Event('focus')); });
      };
      const lectures = () => page.evaluate(() => JSON.parse(localStorage.getItem('faux-supabase-lectures')));

      await ouvrirNote(ids[0], 'Courses');
      await page.click('#note-contenu');
      await ailleurs(ids[0], { content: 'version PC' });
      await revenir();
      await page.waitForFunction(() => document.getElementById('note-contenu').value === 'version PC');
      verifier((await page.textContent('#etat-sauvegarde')).includes('autre appareil'), 'retour sur Cairn : la note ouverte reprend la version de l\'autre appareil');
      const l1 = await lectures();
      verifier(l1.length === 2 && l1[0].colonnes === 'id, updated_at' && l1[0].lignes === 3 && l1[1].lignes === 1,
        'requête légère : id et dates de toutes les notes, contenu de la seule note changée (' + JSON.stringify(l1) + ')');
      await revenir();
      await page.waitForTimeout(300);
      const l2 = await lectures();
      verifier(l2.length === 1 && l2[0].colonnes === 'id, updated_at', 'rien n\'a changé : aucun contenu téléchargé');

      await ailleurs(ids[1], { title: 'Projet PC' });
      await revenir();
      await page.waitForFunction(() => [...document.querySelectorAll('#liste-notes .ln-nom')].some((e) => e.textContent.includes('projet-pc')));
      verifier(true, 'note modifiée ailleurs : la liste se met à jour');

      // Frappe pas encore enregistrée : la note ouverte n'est pas remplacée ; la sauvegarde voit le conflit.
      await ouvrirNote(ids[2], 'Lectures');
      await page.click('#note-contenu');
      await page.keyboard.press('Control+End');
      await ailleurs(ids[2], { content: 'écrit sur le PC' });
      await page.keyboard.type(' + ajout tel');
      await page.waitForSelector('#dialogue-sync[open]');
      const textes = await page.textContent('#sync-versions');
      verifier(textes.includes('version téléphone 2 + ajout tel') && textes.includes('écrit sur le PC'), 'modifiée des deux côtés : fenêtre de conflit, rien d\'écrasé');
      const stockee = await page.evaluate((id) => JSON.parse(localStorage.getItem('faux-supabase-notes')).find((n) => n.id === id).content, ids[2]);
      verifier(stockee === 'écrit sur le PC', 'la version du PC est intacte sur le serveur');
      await page.click('#sync-choix button:has-text("garder le serveur")');
      await page.waitForFunction(() => !document.getElementById('dialogue-sync').open);
      await page.waitForFunction(() => document.getElementById('note-contenu').value === 'écrit sur le PC');
      verifier(true, '« garder le serveur » : la note ouverte affiche la version du PC');
      await page.click('#note-contenu');
      await page.keyboard.press('Control+End');
      await page.keyboard.type(' !');
      await page.waitForFunction(() => /● enregistré \d/.test(document.getElementById('etat-sauvegarde').textContent));
      verifier(!(await page.evaluate(() => document.getElementById('dialogue-sync').open)), 'ensuite, enregistrement normal sans faux conflit');

      await ouvrirNote(ids[0], 'Courses');
      await ailleurs(ids[0], null);
      await revenir();
      await page.waitForFunction(() => location.hash === '#/' && document.querySelectorAll('#liste-notes .ln-nom').length === 2);
      verifier(true, 'note supprimée ailleurs : retirée de la liste, retour à la liste');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Export et import');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      const JSZip = require(path.join(routesBibliotheques.find((r) => r.url && r.url.includes('jszip')).dossier, 'dist/jszip.min.js'));
      const stockees = () => page.evaluate(() => JSON.parse(localStorage.getItem('faux-supabase-notes')));
      const parTitre = async (t) => (await stockees()).find((n) => n.title === t);
      const menu = async (action) => { await page.click('#bouton-menu'); await page.click(`#menu-principal [data-menu="${action}"]`); };

      await page.goto(base + '/');
      await page.evaluate(() => {
        const moi = '00000000-0000-0000-0000-000000000001';
        const n = (i, title, folder, tags, content) => ({ id: '0000000' + i + '-0000-4000-8000-00000000000' + i, user_id: moi, title, folder, tags, content,
          created_at: '2026-11-0' + i + 'T10:00:00.000Z', updated_at: '2026-11-0' + i + 'T10:00:00.000Z' });
        localStorage.setItem('faux-supabase-notes', JSON.stringify([
          n(1, 'Cairn — plan V1', 'Travail/Projets', ['dev'], '# Cairn\n\nVoir [[Modèle de données]].'),
          n(2, 'Modèle de données', 'Travail/Projets', ['dev'], 'Une table notes.'),
          n(3, 'Pain au levain', 'Perso', ['recette'], 'Farine, eau, sel.\n\n---\n\nTitre: "piège": oui'),
        ]));
      });
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForFunction(() => document.querySelectorAll('.ln-nom').length === 3);

      // En-tête : aller-retour avec des caractères piégeux, et en-têtes écrits à la main.
      const allerRetour = await page.evaluate(async () => {
        const m = await import('/js/export.js');
        const note = { id: 'x', title: 'Titre: "guillemets" #1 — été', folder: 'A/B', tags: ['dev', 'idée'], content: '---\nnon: en-tête\n---\ncorps', created_at: 'c', updated_at: 'u' };
        const lu = m.lireMarkdown(m.versMarkdown(note));
        const main = m.lireMarkdown('---\ntitle: Ma note\nfolder: perso/idées\ntags:\n  - un\n  - "deux"\n---\nTexte');
        const crochets = m.lireMarkdown("---\ntitle: 'L''été'\ntags: [a, 'b c']\n---\n");
        const sans = m.noteDuFichier({ chemin: 'perso/journal.md', texte: '# Journal\nRien.' });
        return { lu, main, crochets, sans };
      });
      verifier(allerRetour.lu.meta.title === 'Titre: "guillemets" #1 — été' && allerRetour.lu.meta.folder === 'A/B'
        && JSON.stringify(allerRetour.lu.meta.tags) === '["dev","idée"]' && allerRetour.lu.contenu === '---\nnon: en-tête\n---\ncorps', 'en-tête : aller-retour exact (guillemets, deux-points, accents, --- dans le contenu)');
      verifier(allerRetour.main.meta.title === 'Ma note' && allerRetour.main.meta.folder === 'perso/idées' && JSON.stringify(allerRetour.main.meta.tags) === '["un","deux"]', 'en-tête écrit à la main (liste en « - »)');
      verifier(allerRetour.crochets.meta.title === "L'été" && JSON.stringify(allerRetour.crochets.meta.tags) === '["a","b c"]', 'en-tête avec apostrophes et liste [a, \'b c\']');
      verifier(allerRetour.sans.title === 'journal' && allerRetour.sans.folder === 'perso' && allerRetour.sans.content === '# Journal\nRien.', 'fichier sans en-tête : titre et dossier tirés du chemin');

      // Export.
      const [telechargement] = await Promise.all([page.waitForEvent('download'), menu('export')]);
      verifier(/^cairn-\d{4}-\d{2}-\d{2}\.zip$/.test(telechargement.suggestedFilename()), 'export : ' + telechargement.suggestedFilename());
      const zipExport = await JSZip.loadAsync(fs.readFileSync(await telechargement.path()));
      const noms = Object.keys(zipExport.files).filter((n) => !zipExport.files[n].dir).sort();
      verifier(JSON.stringify(noms) === '["Perso/pain-au-levain.md","Travail/Projets/cairn-plan-v1.md","Travail/Projets/modele-de-donnees.md"]', 'export : un .md par note, rangé par dossier (' + noms.join(', ') + ')');
      const texteModele = await zipExport.file('Travail/Projets/modele-de-donnees.md').async('string');
      verifier(texteModele.startsWith('---\nid: 00000002-0000-4000-8000-000000000002\ntitle: "Modèle de données"\nfolder: "Travail/Projets"\ntags: ["dev"]\n'), 'export : en-tête id, title, folder, tags');
      await page.waitForFunction(() => /exportée/.test(document.getElementById('etat-sauvegarde').textContent));

      // On modifie « Modèle de données » dans Cairn après l'export : il sera en conflit.
      const idModele = (await parTitre('Modèle de données')).id;
      await page.evaluate((i) => { location.hash = '#/note/' + i; }, idModele);
      await page.waitForFunction(() => document.getElementById('note-titre').value === 'Modèle de données');
      await page.fill('#note-contenu', 'Une table notes, modifiée dans Cairn.');
      await page.waitForFunction(() => /● enregistré \d/.test(document.getElementById('etat-sauvegarde').textContent));

      // Le zip « retouché par Claude ».
      const zip = new JSZip();
      const plan = await zipExport.file('Travail/Projets/cairn-plan-v1.md').async('string');
      zip.file('Travail/Projets/cairn-plan-v1.md', plan.replace('tags: ["dev"]', 'tags: ["dev", "Relu"]').replace('Voir [[Modèle de données]].', 'Voir [[Modèle de données]]. Retouché par Claude.'));
      zip.file('Travail/Projets/modele-de-donnees.md', texteModele.replace('Une table notes.', 'Une table notes (version du fichier).'));
      zip.file('Perso/pain-au-levain.md', await zipExport.file('Perso/pain-au-levain.md').async('string'));
      zip.file('idees/liste-de-courses.md', '---\ntitle: Liste de courses\ntags:\n  - courses\n  - Drive\n---\n- pain\n- lait');
      zip.file('perso/journal.md', '# Journal\nRien.');
      zip.file('images/photo.png', 'pas une note');
      zip.file('__MACOSX/._journal.md', 'ignoré');
      const tampon = await zip.generateAsync({ type: 'nodebuffer' });

      await page.setInputFiles('#import-fichier', { name: 'cairn-retouche.zip', mimeType: 'application/zip', buffer: tampon });
      await page.waitForSelector('#import-resume:not([hidden])');
      const compte = async (id) => Number(await page.textContent('#import-n-' + id));
      verifier(await compte('nouvelles') === 2 && await compte('modifiees') === 1 && await compte('conflits') === 1,
        'import : 2 nouvelles, 1 modifiée, 1 conflit');
      const autres = await page.textContent('#import-autres');
      verifier(autres.includes('1 identique') && autres.includes('1 fichier non Markdown'), 'import : identiques et fichiers non Markdown signalés (' + autres + ')');
      verifier((await page.textContent('#import-ok')) === 'importer 3 notes', 'bouton : importer 3 notes (le conflit garde Cairn par défaut)');

      await page.click('#import-conflits .bouton-lien');
      await page.waitForSelector('#import-detail:not([hidden])');
      verifier((await page.textContent('#import-detail-nom')) === 'Travail/Projets/modele-de-donnees.md', 'détail du conflit : la bonne note');
      const propres = await page.locator('#import-versions .ligne-propre').allTextContents();
      verifier(propres.some((t) => t.includes('modifiée dans Cairn')) && propres.some((t) => t.includes('version du fichier')), 'détail : les lignes différentes sont surlignées');
      await page.click('#import-detail-choix button:has-text("garder les deux")');
      await page.waitForSelector('#import-resume:not([hidden])');
      verifier((await page.getAttribute('#import-conflits button[aria-pressed="true"]', 'aria-pressed')) === 'true'
        && (await page.textContent('#import-conflits button[aria-pressed="true"]')) === 'les deux', 'retour au récapitulatif, choix « les deux » retenu');
      verifier((await page.textContent('#import-ok')) === 'importer 4 notes', 'bouton : importer 4 notes');

      const [sauvegarde] = await Promise.all([page.waitForEvent('download'), page.click('#import-ok')]);
      verifier(/^cairn-.*\.zip$/.test(sauvegarde.suggestedFilename()), 'sauvegarde .zip téléchargée avant l\'import');
      await page.waitForFunction(() => document.getElementById('import-progression').textContent.startsWith('✓'));
      verifier((await page.textContent('#import-progression')).startsWith('✓ 3 notes créées, 1 note mise à jour.'), 'résultat : ' + (await page.textContent('#import-progression')).split('\n')[0]);
      await page.click('#import-fermer');

      const planApres = await parTitre('Cairn — plan V1');
      verifier(planApres.content.includes('Retouché par Claude.') && JSON.stringify(planApres.tags) === '["dev","relu"]', 'note modifiée : contenu et tags du fichier (tag nettoyé « relu »)');
      verifier((await parTitre('Modèle de données')).content === 'Une table notes, modifiée dans Cairn.', 'conflit : la version de Cairn est gardée');
      verifier((await parTitre('Modèle de données (import)'))?.content === 'Une table notes (version du fichier).', 'conflit : la version du fichier en copie « (import) »');
      const courses = await parTitre('Liste de courses');
      verifier(courses && courses.folder === 'idees' && JSON.stringify(courses.tags) === '["courses","drive"]', 'nouvelle note : dossier et tags de l\'en-tête');
      verifier((await parTitre('journal'))?.folder === 'perso', 'nouvelle note sans en-tête : titre et dossier du chemin');
      verifier((await page.locator('.ln-nom').count()) === 6, 'la liste montre les 6 notes après l\'import');
      verifier((await page.textContent('#note-contenu')) === 'Une table notes, modifiée dans Cairn.' || (await page.inputValue('#note-contenu')) === 'Une table notes, modifiée dans Cairn.', 'la note ouverte reste à jour');

      // Réimporter le même zip : tout est identique sauf ce qui a bougé.
      await page.setInputFiles('#import-fichier', { name: 'cairn-retouche.zip', mimeType: 'application/zip', buffer: tampon });
      await page.waitForSelector('#import-resume:not([hidden])');
      verifier(await compte('nouvelles') === 0, 'réimport : plus aucune nouvelle (titres déjà présents → conflits ou identiques)');
      await page.click('#import-annuler');

      // Téléphone : menu ⋯ avec thème et logout.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => { location.hash = '#/'; });
      verifier(!(await page.locator('.barre-haut #bouton-deconnexion').isVisible()), 'téléphone : logout rangé dans le menu');
      await page.click('#bouton-menu');
      verifier(await page.locator('#menu-principal [data-menu="logout"]').isVisible() && await page.locator('#menu-principal [data-menu="apparence"]').isVisible() && await page.locator('#menu-principal [data-menu="theme"]').count() === 0, 'téléphone : menu ⋯ avec apparence et logout, sans second réglage clair / sombre');
      await page.click('#menu-principal [data-menu="apparence"]');
      await page.click('#dialogue-apparence [data-lumiere="light"]');
      await page.click('#apparence-fermer');
      verifier((await page.getAttribute('html', 'data-theme')) === 'light', 'téléphone : clair choisi dans la fenêtre apparence');
      if (process.argv.includes('--captures')) {
        const dossier = process.argv[process.argv.indexOf('--captures') + 1] || '.';
        await luminosite(page, 'dark');
        await page.setInputFiles('#import-fichier', { name: 'cairn-retouche.zip', mimeType: 'application/zip', buffer: tampon });
        await page.waitForSelector('#import-resume:not([hidden])');
        await page.screenshot({ path: path.join(dossier, 'import-mobile.png') });
        await page.click('#import-conflits .bouton-lien');
        await page.screenshot({ path: path.join(dossier, 'import-detail-mobile.png') });
        await page.keyboard.press('Escape');
      }
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Hors ligne et synchronisation');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      const contexte = page.context();
      const serveur = () => page.evaluate(() => JSON.parse(localStorage.getItem('faux-supabase-notes')));
      const surServeur = async (t) => (await serveur()).find((n) => n.title === t);
      const reseau = () => page.textContent('#etat-reseau');
      const couper = async () => { await page.evaluate(() => localStorage.setItem('faux-supabase-panne', '1')); await contexte.setOffline(true); };
      const retablir = async () => { await contexte.setOffline(false); await page.evaluate(() => { localStorage.removeItem('faux-supabase-panne'); window.dispatchEvent(new Event('online')); }); };
      const ouvrir = async (titre) => {
        const id = await page.evaluate((t) => [...document.querySelectorAll('.liste-notes a')].find((a) => a.querySelector('.ln-nom').title === t).dataset.id, titre);
        await page.evaluate((i) => { location.hash = '#/note/' + i; }, id);
        await page.waitForFunction((t) => document.getElementById('note-titre').value === t, titre);
      };

      await page.goto(base + '/');
      await page.evaluate(() => {
        const moi = '00000000-0000-0000-0000-000000000001';
        const n = (i, title, content) => ({ id: '0000000' + i + '-0000-4000-8000-00000000000' + i, user_id: moi, title, folder: '', tags: [], content,
          created_at: '2026-11-0' + i + 'T10:00:00.000Z', updated_at: '2026-11-0' + i + 'T10:00:00.000Z' });
        localStorage.setItem('faux-supabase-notes', JSON.stringify([n(1, 'Courses', 'pain'), n(2, 'Plan', 'version 1')]));
      });
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForFunction(() => document.querySelectorAll('.ln-nom').length === 2);
      verifier(await page.locator('#etat-reseau').isHidden(), 'en ligne, rien en attente : indicateur caché');

      await couper();
      await page.waitForFunction(() => /hors ligne/.test(document.getElementById('etat-reseau').textContent));
      verifier(true, 'coupure : « ○ hors ligne » dans la barre d\'état');

      // Hors ligne : créer, modifier.
      await page.click('#bouton-nouvelle');
      await page.waitForSelector('#note:not([hidden])');
      await page.fill('#note-titre', 'Note du train');
      await page.press('#note-titre', 'Enter');
      await page.fill('#note-contenu', 'écrite sans réseau');
      await page.waitForFunction(() => /enregistré sur l'appareil/.test(document.getElementById('etat-sauvegarde').textContent));
      await ouvrir('Courses');
      await page.fill('#note-contenu', 'pain, lait');
      await page.waitForFunction(() => /2 en attente/.test(document.getElementById('etat-reseau').textContent));
      verifier((await page.locator('.ln-attente').count()) === 2, 'hors ligne : 2 notes en attente, marquées •');
      verifier(!(await surServeur('Note du train')) && (await surServeur('Courses')).content === 'pain', 'rien n\'est parti vers le serveur');

      // Conflit préparé : « Plan » modifiée sur l'appareil, et ailleurs sur le serveur.
      await ouvrir('Plan');
      await page.fill('#note-contenu', 'version 2 (téléphone)');
      await page.waitForFunction(() => /3 en attente/.test(document.getElementById('etat-reseau').textContent));
      await page.evaluate(() => {
        const notes = JSON.parse(localStorage.getItem('faux-supabase-notes'));
        const plan = notes.find((n) => n.title === 'Plan');
        plan.content = 'version 2 (ordinateur)';
        plan.updated_at = new Date(Date.now() + 1000).toISOString();
        localStorage.setItem('faux-supabase-notes', JSON.stringify(notes));
      });

      // Recharger avec le serveur toujours injoignable : les notes viennent de la copie locale.
      // (Recharger la page elle-même sans réseau demande le service worker : testé plus bas.)
      await page.evaluate(() => { location.hash = '#/'; });
      await contexte.setOffline(false);
      await page.reload();
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.waitForFunction(() => document.querySelectorAll('.ln-nom').length === 3);
      verifier((await page.locator('.ln-attente').count()) === 3, 'rechargé, serveur injoignable : 3 notes (dont la nouvelle), toujours en attente');

      // Retour du réseau.
      await retablir();
      await page.waitForSelector('#dialogue-sync[open]', { timeout: 10000 });
      verifier((await page.textContent('#sync-nom')) === 'plan.md a changé ailleurs', 'conflit : la fenêtre s\'ouvre d\'elle-même');
      const propres = await page.locator('#sync-versions .ligne-propre').allTextContents();
      verifier(propres.some((t) => t.includes('téléphone')) && propres.some((t) => t.includes('ordinateur')), 'conflit : les deux versions comparées');
      verifier((await surServeur('Courses')).content === 'pain, lait' && (await surServeur('Note du train'))?.content === 'écrite sans réseau', 'synchronisé : modification et création envoyées');
      const idLocal = await page.evaluate(() => [...document.querySelectorAll('.liste-notes a')].find((a) => a.querySelector('.ln-nom').title === 'Note du train').dataset.id);
      verifier((await surServeur('Note du train')).id === idLocal, 'la note créée hors ligne garde son identifiant');
      await page.click('#sync-choix button:has-text("les deux")');
      await page.waitForFunction(() => !document.getElementById('dialogue-sync').open);
      verifier((await surServeur('Plan')).content === 'version 2 (ordinateur)' && (await surServeur('Plan (appareil)'))?.content === 'version 2 (téléphone)', 'conflit « les deux » : version du serveur gardée, celle de l\'appareil en copie');
      await page.waitForFunction(() => document.querySelectorAll('.ln-nom').length === 4 && !document.querySelector('.ln-attente'));
      verifier(true, 'liste à jour, plus rien en attente');
      const attente = await page.evaluate(() => new Promise((ok) => {
        const r = indexedDB.open('cairn');
        r.onsuccess = () => { const q = r.result.transaction('attente').objectStore('attente').count(); q.onsuccess = () => ok(q.result); };
      }));
      verifier(attente === 0, 'file d\'attente locale vide');

      // Déconnexion avec une modification hors ligne : avertissement.
      await couper();
      await ouvrir('Courses');
      await page.fill('#note-contenu', 'pain, lait, œufs');
      await page.waitForFunction(() => /1 en attente/.test(document.getElementById('etat-reseau').textContent));
      await page.evaluate(() => document.getElementById('bouton-deconnexion').click());
      await page.waitForSelector('#dialogue[open]');
      verifier((await page.textContent('#dialogue-texte')).includes('pas encore été envoyée'), 'déconnexion : avertissement des modifications en attente');
      await page.click('#dialogue button[value="annuler"]');
      verifier(await page.locator('#ecran-appli').isVisible(), 'déconnexion annulée : on reste connecté');
      await retablir();
      await page.waitForFunction(() => !document.querySelector('.ln-attente'), null, { timeout: 10000 });
      verifier((await surServeur('Courses')).content === 'pain, lait, œufs', 'retour du réseau : envoyée');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Application installable');
    {
      // Toute nouvelle page de l'application doit être dans la liste du service worker.
      const sw = fs.readFileSync(path.join(RACINE, 'sw.js'), 'utf8');
      const absents = fs.readdirSync(path.join(RACINE, 'js')).filter((f) => !sw.includes("'js/" + f + "'"));
      verifier(absents.length === 0, 'sw.js : tous les fichiers de js/ sont dans la coquille' + (absents.length ? ' (manquent : ' + absents.join(', ') + ')' : ''));
      const manifeste = JSON.parse(fs.readFileSync(path.join(RACINE, 'manifest.webmanifest'), 'utf8'));
      const icones = manifeste.icons.filter((i) => i.type === 'image/png');
      verifier(manifeste.display === 'standalone' && icones.some((i) => i.sizes === '192x192') && icones.some((i) => i.sizes === '512x512')
        && icones.every((i) => fs.existsSync(path.join(RACINE, i.src))), 'manifeste : plein écran, icônes 192 et 512 présentes');
      const page0 = fs.readFileSync(path.join(RACINE, 'index.html'), 'utf8');
      verifier((page0.match(/<img src="assets\/icone-papier-onglet\.png"/g) || []).length === 3 && !page0.includes('logo.svg'), 'logo de l\'appli : papier découpé (en-tête, connexion)');
      const liens = [...page0.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
      const images = [...new Set([...liens, ...icones.map((i) => i.src)])];
      const manquantes = images.filter((i) => !fs.existsSync(path.join(RACINE, i)) || !sw.includes("'" + i + "'"));
      verifier(liens.length === 2 && manquantes.length === 0, 'icônes (onglet, iPhone, manifeste) : fichiers présents et dans sw.js' + (manquantes.length ? ' (manquent : ' + manquantes.join(', ') + ')' : ''));

      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true, sw: true });
      await page.goto(base + '/');
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.click('#bouton-nouvelle');
      await page.waitForSelector('#note:not([hidden])');
      await page.fill('#note-titre', 'Note en cache');
      await page.waitForFunction(() => /● enregistré \d/.test(document.getElementById('etat-sauvegarde').textContent));
      const etatSw = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        const cles = await caches.keys();
        const app = await caches.open(cles.find((k) => k.endsWith('-app')));
        const urls = (await app.keys()).map((r) => new URL(r.url).pathname);
        return { actif: Boolean(reg.active), urls };
      });
      verifier(etatSw.actif && etatSw.urls.includes('/index.html') && etatSw.urls.includes('/js/ui.js') && etatSw.urls.includes('/css/style.css'), 'service worker actif, coquille en cache');
      await page.reload();          // la page est maintenant contrôlée : les bibliothèques du CDN passent par le cache
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await page.context().setOffline(true);
      await page.evaluate(() => localStorage.setItem('faux-supabase-panne', '1'));
      await page.reload();
      await page.waitForSelector('#ecran-appli:not([hidden])', { timeout: 15000 });
      await page.waitForFunction(() => [...document.querySelectorAll('.ln-nom')].some((n) => n.title === 'Note en cache'));
      verifier(true, 'sans réseau : l\'application s\'ouvre et montre les notes');
      verifier(/hors ligne/.test(await page.textContent('#etat-reseau')), 'sans réseau : « hors ligne » affiché');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Menu ⋯ et séparations : les mêmes dans les trois styles');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.goto(base + '/');
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.click('#bouton-nouvelle');
      await page.waitForSelector('#note:not([hidden])');
      for (const [largeur, attendu] of [[1280, 9], [390, 10]]) {
        await page.setViewportSize({ width: largeur, height: 844 });
        const menus = [];
        for (const style of ['terminal', 'papier', 'page']) {
          await page.click('#bouton-menu');
          await page.click('[data-menu="apparence"]');
          await page.click('[data-style-choix="' + style + '"]');
          await page.click('#apparence-fermer');
          await page.click('#bouton-menu');
          menus.push(await page.locator('#menu-principal button').evaluateAll((l) => l.filter((b) => b.offsetWidth).map((b) => b.innerText.trim() + (b.offsetHeight > 48 ? ' (2 lignes)' : '')).join('|')));
          await page.click('#bouton-menu');
          const filets = await page.evaluate(() => {
            const b = (s, c) => parseFloat(getComputedStyle(document.querySelector(s))[c]);
            return b('.meta-note', 'borderBottomWidth') && b('.barre-etat', 'borderTopWidth') && b('.entete-liste', 'borderBottomWidth') && b('.liste-notes li', 'borderBottomWidth');
          });
          verifier(filets === 1, style + ', ' + largeur + ' px : filets entre les zones et entre les notes');
        }
        verifier(new Set(menus).size === 1 && menus[0].split('|').length === attendu && !menus[0].includes('2 lignes'), 'menu identique, ' + largeur + ' px (' + menus[0] + ')');
      }
      // Navigateur sans invitation d'installation : l'entrée reste, avec la marche à suivre.
      await page.click('#bouton-menu');
      await page.click('#menu-installer');
      verifier((await page.textContent('#carte-installation-texte')).includes('peut-être déjà installée') && await page.isHidden('#carte-plus-tard'), 'installer sans invitation : marche à suivre');
      await page.click('#carte-installer');
      verifier(await page.isHidden('#carte-installation'), 'carte refermée par « compris »');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }

    console.log('Proposition d\'installation (iPhone)');
    {
      const { page, erreurs } = await nouvellePage(navigateur, base, { configure: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
      });
      await page.goto(base + '/');
      await page.fill('#connexion-email', 'essai@cairn.local');
      await page.fill('#connexion-mdp', 'secret');
      await page.click('#connexion-bouton');
      await page.waitForSelector('#carte-installation:not([hidden])', { timeout: 8000 });
      verifier((await page.textContent('#carte-installation-texte')).includes('Partager') && (await page.textContent('#carte-installer')) === 'compris', 'iPhone : carte avec la consigne « Partager › Sur l\'écran d\'accueil »');
      if (process.argv.includes('--captures')) {
        await page.screenshot({ path: path.join(process.argv[process.argv.indexOf('--captures') + 1] || '.', 'installation-iphone.png') });
      }
      await page.click('#bouton-menu');
      verifier(await page.locator('#menu-installer').isVisible(), 'iPhone : « installer Cairn » dans le menu ⋯');
      await page.keyboard.press('Escape');
      await page.click('#carte-plus-tard');
      verifier(await page.locator('#carte-installation').isHidden(), '« plus tard » referme la carte');
      await page.reload();
      await page.waitForSelector('#ecran-appli:not([hidden])');
      await page.waitForTimeout(3500);
      verifier(await page.locator('#carte-installation').isHidden(), '« plus tard » : la carte ne revient pas au rechargement');
      verifier(erreurs.length === 0, 'aucune erreur JS ' + erreurs.join(' | '));
    }
  } finally {
    await navigateur.close();
    srv.close();
  }

  console.log(echecs ? `\n${echecs} échec(s)` : '\nTout est bon.');
  process.exit(echecs ? 1 : 0);
})();
