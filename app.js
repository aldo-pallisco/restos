/* Restos : budget de restaurant avec report d'un mois à l'autre, souches en PDF.
   Notes gardées sur le téléphone (IndexedDB + localStorage) et, une fois le téléphone relié par le code de l'app,
   partagées avec l'autre téléphone par un espace privé GitHub (sync.js). Aucun PDF ne part sans geste. */
(function () {
  'use strict';
  var VERSION = '2.3 du 14/12/2026 (lecture qui réessaie)';

  var $ = function (id) { return document.getElementById(id); };
  var DEMO = /^#demo/.test(location.hash);
  if (DEMO) {
    var montrerErreur = function (m) { document.body.insertAdjacentHTML('afterbegin', '<pre class="erreur">' + String(m) + '</pre>'); };
    window.addEventListener('error', function (e) { montrerErreur(e.message); });
    window.addEventListener('unhandledrejection', function (e) { montrerErreur(e.reason && e.reason.stack || e.reason); });
  }

  // ---------- Petits outils ----------
  var NOMS_MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  var MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  var EUR = new Intl.NumberFormat('fr-BE', { style: 'currency', currency: 'EUR' });
  var EUR0 = new Intl.NumberFormat('fr-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var aujourdhui = function () { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var moisDe = function (d) { return d.slice(0, 7); };
  var moisSuivant = function (m) { var a = +m.slice(0, 4), b = +m.slice(5, 7) + 1; if (b > 12) { b = 1; a++; } return a + '-' + pad(b); };
  var moisPrecedent = function (m) { var a = +m.slice(0, 4), b = +m.slice(5, 7) - 1; if (b < 1) { b = 12; a--; } return a + '-' + pad(b); };
  var nomMois = function (m) { return NOMS_MOIS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); };
  var Maj = function (s) { return s.charAt(0).toUpperCase() + s.slice(1); };
  var joursDans = function (m) { return new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); };
  var dateLongue = function (d) { return d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4); };
  var dateHeure = function (x) { return pad(x.getDate()) + '/' + pad(x.getMonth() + 1) + '/' + x.getFullYear() + ' à ' + pad(x.getHours()) + ' h ' + pad(x.getMinutes()); };
  var espaces = function (s) { return s.replace(/[  ]/g, ' '); };
  var euros = function (c) { return espaces(EUR.format(c / 100)); };
  var euros0 = function (c) { return espaces(EUR0.format(Math.round(c / 100))); };
  var signe = function (c) { return (c > 0 ? '+' : c < 0 ? '−' : '') + euros0(Math.abs(c)); };
  var montantSaisie = function (c) { return (c / 100).toFixed(2).replace('.', ','); };
  var nouvelId = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function lireMontant(t) {
    var s = String(t || '').replace(/[\s  €]/g, '');
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
    return Math.round(parseFloat(s) * 100);
  }
  function enBase64(blob) {
    return new Promise(function (ok, ko) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { ko(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function deBase64(b64, type) {
    var s = atob(b64), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return new Blob([u], { type: type || 'image/jpeg' });
  }
  function nomFichier(s) { return s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(); }

  // ---------- Rangement sur le téléphone ----------
  function magasinMemoire() {
    var notes = new Map(), photos = new Map();
    return {
      toutes: function () { return Promise.resolve(Array.from(notes.values()).map(function (n) { return Object.assign({}, n); })); },
      mettre: function (n) { notes.set(n.id, Object.assign({}, n)); return Promise.resolve(); },
      suppr: function (id) { notes.delete(id); return Promise.resolve(); },
      photo: function (id) { return Promise.resolve(photos.get(id) || null); },
      mettrePhoto: function (id, blob) { photos.set(id, blob); return Promise.resolve(); },
      supprPhoto: function (id) { photos.delete(id); return Promise.resolve(); }
    };
  }
  function magasinIDB() {
    var p = null;
    function ouvrir() {
      if (!p) p = new Promise(function (ok, ko) {
        var r = indexedDB.open('restos', 1);
        r.onupgradeneeded = function () {
          var d = r.result;
          if (!d.objectStoreNames.contains('notes')) d.createObjectStore('notes', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'id' });
        };
        r.onsuccess = function () { ok(r.result); };
        r.onerror = function () { ko(r.error); };
      });
      return p;
    }
    function tx(nom, mode, fn) {
      return ouvrir().then(function (d) {
        return new Promise(function (ok, ko) {
          var t = d.transaction(nom, mode), req = fn(t.objectStore(nom)), res;
          if (req) req.onsuccess = function () { res = req.result; };
          t.oncomplete = function () { ok(res); };
          t.onerror = function () { ko(t.error); };
          t.onabort = function () { ko(t.error || new Error('Enregistrement annulé')); };
        });
      });
    }
    return {
      toutes: function () { return tx('notes', 'readonly', function (s) { return s.getAll(); }).then(function (r) { return r || []; }); },
      mettre: function (n) { return tx('notes', 'readwrite', function (s) { return s.put(n); }); },
      suppr: function (id) { return tx('notes', 'readwrite', function (s) { return s.delete(id); }); },
      photo: function (id) {
        return tx('photos', 'readonly', function (s) { return s.get(id); }).then(function (r) {
          return r ? new Blob([r.data], { type: r.type || 'image/jpeg' }) : null;
        });
      },
      mettrePhoto: function (id, blob) {
        return blob.arrayBuffer().then(function (data) {
          return tx('photos', 'readwrite', function (s) { return s.put({ id: id, type: blob.type, data: data }); });
        });
      },
      supprPhoto: function (id) { return tx('photos', 'readwrite', function (s) { return s.delete(id); }); }
    };
  }
  var magasin = DEMO ? magasinMemoire() : magasinIDB();

  // ---------- Réglages ----------
  var CLE_REG = 'restos.reglages';
  var PARTAGES = ['budget', 'debut', 'reportInitial', 'compta', 'societes', 'cle', 'modele', 'personnes', 'modifie'];
  var reg;
  function chargerReglages() {
    var r = null;
    if (!DEMO) { try { r = JSON.parse(localStorage.getItem(CLE_REG)); } catch (e) { r = null; } }
    reg = Object.assign({
      budget: 1000, debut: moisDe(aujourdhui()), reportInitial: 0, compta: 'Francesca',
      societes: [], cle: '', modele: 'gemini-3.6-flash', personnes: ['Aldo', 'Francesca']
    }, r || {});
    if (!Array.isArray(reg.personnes) || !reg.personnes.length) reg.personnes = ['Aldo', 'Francesca'];
    if (!DEMO && !r) sauverReglages();
  }
  function sauverReglages() { if (!DEMO) localStorage.setItem(CLE_REG, JSON.stringify(reg)); }
  function reglagesPartages() {
    var d = {};
    PARTAGES.forEach(function (k) { if (reg[k] !== undefined) d[k] = reg[k]; });
    return d;
  }
  // Réglages reçus de l'autre téléphone : ils remplacent les nôtres s'ils sont plus récents ;
  // une clé de lecture déjà mise ici n'est jamais effacée par un réglage qui n'en a pas.
  function reglagesRecus(d) {
    if (!d || (reg.modifie && d.modifie && reg.modifie > d.modifie)) return;
    var cleIci = reg.cle;
    PARTAGES.forEach(function (k) { if (d[k] !== undefined) reg[k] = d[k]; });
    if (!reg.personnes || !reg.personnes.length) reg.personnes = ['Aldo', 'Francesca'];
    if (!d.cle && cleIci) { reg.cle = cleIci; reg.modifie = new Date().toISOString(); if (synchro) synchro.reglagesModifies(); }
    sauverReglages();
  }

  // ---------- Partage entre les téléphones ----------
  var CLE_ACCES = 'restos.acces', CLE_ETAT = 'restos.synchro';
  var acces = null, synchro = null, etatPartage = { code: 'attente' };
  function chargerAcces() {
    if (DEMO) { acces = /^#demo-relier/.test(location.hash) ? null : { qui: 'Aldo', demo: true }; etatPartage = { code: 'ok', derniere: new Date().toISOString() }; return; }
    try { acces = JSON.parse(localStorage.getItem(CLE_ACCES)); } catch (e) { acces = null; }
    if (acces && !acces.jeton) acces = null;
  }
  function demarrerPartage() {
    if (!acces || !acces.jeton || !window.RestoSync) return;
    var etatInitial = null;
    try { etatInitial = JSON.parse(localStorage.getItem(CLE_ETAT)); } catch (e) { etatInitial = null; }
    synchro = window.RestoSync.creer({
      depot: acces.depot, jeton: acces.jeton, qui: acces.qui, magasin: magasin, etatInitial: etatInitial,
      sauverEtat: function (e) { localStorage.setItem(CLE_ETAT, JSON.stringify(e)); },
      surEtat: function (e) { etatPartage = e; rendrePartage(); },
      surChangement: function () { recharger(); },
      reglagesPartages: reglagesPartages,
      surReglages: function (d) { reglagesRecus(d); }
    });
  }
  function autre() {
    var q = acces ? acces.qui : reg.personnes[0];
    return reg.personnes.filter(function (p) { return p !== q; })[0] || '';
  }
  function moi() { return acces ? acces.qui : reg.personnes[0]; }
  function estCompta() { return !!acces && acces.qui === reg.compta; }
  function heure(iso) { var d = new Date(iso); return pad(d.getHours()) + ' h ' + pad(d.getMinutes()); }
  function rendrePartage() {
    var el = $('etatSync'), carte = $('carteRelier');
    if (!el) return;
    carte.hidden = !!acces;
    if (!acces) { el.hidden = true; return; }
    var attente = notes.filter(function (n) { return n.aPousser || !n.sha; }).length + (synchro ? synchro.suppressionsEnAttente() : 0);
    var t, ton = '';
    switch (etatPartage.code) {
      case 'encours': t = 'Partage avec ' + autre() + ' : mise à jour…'; break;
      case 'ok': t = 'Partagé avec ' + autre() + ' · à jour à ' + heure(etatPartage.derniere || new Date().toISOString()); break;
      case 'horsligne': t = 'Pas de réseau : ' + (attente ? attente + ' changement' + (attente > 1 ? 's partiront' : ' partira') + ' dès son retour' : 'le partage reprendra dès son retour'); ton = 'attente'; break;
      case 'refuse': t = 'Partage refusé : touche ici pour relier ce téléphone à nouveau'; ton = 'mal'; break;
      case 'erreur': t = 'Partage en pause (' + (etatPartage.detail || 'erreur') + ') : touche ici pour réessayer'; ton = 'attente'; break;
      default: t = 'Partagé avec ' + autre();
    }
    el.textContent = t; el.className = 'sync ' + ton; el.hidden = false;
  }
  function photoDe(id) {
    if (!id) return Promise.resolve(null);
    return magasin.photo(id).then(function (b) { return b || (synchro ? synchro.photoDistante(id) : null); });
  }

  // ---------- Relier ce téléphone (code de l'app) ----------
  var quiChoisi = null;
  function ouvrirRelier() {
    quiChoisi = acces ? acces.qui : null;
    $('lCode').value = '';
    $('lStatut').hidden = true;
    rendreChoixQui();
    ouvrirFeuille('fRelier');
  }
  function rendreChoixQui() {
    $('lQui').innerHTML = reg.personnes.map(function (p) {
      return '<button class="choix-b' + (p === quiChoisi ? ' actif' : '') + '" data-qui="' + esc(p) + '">' + esc(p) + '</button>';
    }).join('');
  }
  function relier() {
    var st = $('lStatut'), code = $('lCode').value;
    var dire = function (m, ok) { st.textContent = m; st.className = 'statut' + (ok ? ' ok' : ''); st.hidden = false; };
    if (!quiChoisi) { dire('Choisis d\'abord qui utilise ce téléphone.'); return; }
    if (!code) { dire('Tape le code de l\'app.'); $('lCode').focus(); return; }
    if (DEMO) { dire('Essai : rien n\'est relié.'); return; }
    $('lRelier').disabled = true;
    dire('Je vérifie le code…', true);
    fetch('acces.json?v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('fichier d\'accès introuvable');
      return r.json();
    }).then(function (a) {
      return window.RestoSync.ouvrirAcces(a, quiChoisi, code).then(function (o) {
        acces = { jeton: o.jeton, depot: o.depot || a.depot, qui: quiChoisi, relie: new Date().toISOString() };
        localStorage.setItem(CLE_ACCES, JSON.stringify(acces));
        localStorage.removeItem(CLE_ETAT);
        demarrerPartage();
        dire('Relié. Je récupère les notes…', true);
        return synchro.synchroniser();
      });
    }).then(function () {
      fermerFeuille('fRelier');
      return recharger();
    }).catch(function (e) {
      dire(e && e.mauvaisCode ? 'Ce code ne correspond pas. Vérifie-le (majuscules comprises) et réessaie.' : 'Je n\'ai pas pu relier ce téléphone (' + (e && e.message) + ').');
    }).then(function () { $('lRelier').disabled = false; });
  }

  // ---------- Budget avec report ----------
  var notes = [];
  var moisVu = moisDe(aujourdhui());

  // Une ligne par mois, du premier mois du budget jusqu'à « jusqua » :
  // budget du mois = budget fixe + report (écart du mois précédent, positif ou négatif)
  function bilan(jusqua) {
    var parMois = {};
    notes.forEach(function (n) { var m = moisDe(n.date); parMois[m] = (parMois[m] || 0) + n.montant; });
    var budget = Math.round(reg.budget * 100);
    var report = Math.round((reg.reportInitial || 0) * 100);
    var lignes = [];
    for (var m = reg.debut, garde = 0; m <= jusqua && garde < 600; m = moisSuivant(m), garde++) {
      var depense = parMois[m] || 0, dispo = budget + report;
      lignes.push({ mois: m, report: report, dispo: dispo, depense: depense, ecart: dispo - depense });
      report = dispo - depense;
    }
    return lignes;
  }

  function recharger() {
    return magasin.toutes().then(function (t) {
      notes = t.sort(function (a, b) { return (b.date + b.cree).localeCompare(a.date + a.cree); });
      rendre();
    });
  }

  // ---------- Écran principal ----------
  function rendre() {
    var auj = aujourdhui(), courant = moisDe(auj);
    var premier = [reg.debut].concat(notes.map(function (n) { return moisDe(n.date); })).sort()[0];
    if (moisVu > courant) moisVu = courant;
    if (moisVu < premier) moisVu = premier;
    $('moisPrec').disabled = moisVu <= premier;
    $('moisSuiv').disabled = moisVu >= courant;
    $('titreMois').textContent = nomMois(moisVu);

    var notesMois = notes.filter(function (n) { return moisDe(n.date) === moisVu; });
    var lignes = moisVu >= reg.debut ? bilan(moisVu) : [];
    var l = lignes[lignes.length - 1] || null;
    var estCourant = moisVu === courant;
    var g = $('grand'), s = $('sous');

    if (!l) {
      var dep = notesMois.reduce(function (a, n) { return a + n.montant; }, 0);
      g.className = 'grand'; g.textContent = euros0(dep);
      s.textContent = 'dépensés, avant le début de ton budget';
      $('rDepense').textContent = euros0(dep); $('rDispo').textContent = 'aucun'; $('rReport').textContent = 'aucun';
      $('rReportLabel').textContent = 'report';
      $('info').textContent = '';
    } else {
      g.className = 'grand ' + (l.ecart >= 0 ? 'bon' : 'mal');
      g.textContent = euros0(Math.abs(l.ecart));
      var suivant = NOMS_MOIS[+moisSuivant(moisVu).slice(5, 7) - 1];
      if (estCourant) s.textContent = l.ecart >= 0 ? 'restent ce mois-ci' : 'de dépassement ce mois-ci';
      else s.textContent = l.ecart >= 0 ? 'économisés, ajoutés au budget de ' + suivant : 'de dépassement, retirés du budget de ' + suivant;
      $('rDepense').textContent = euros0(l.depense);
      $('rDispo').textContent = euros0(l.dispo);
      $('rReport').textContent = signe(l.report);
      $('rReportLabel').textContent = moisVu === reg.debut ? 'report de départ' : 'report de ' + MOIS_COURTS[+moisPrecedent(moisVu).slice(5, 7) - 1];
      if (estCourant) {
        var restants = joursDans(moisVu) - +auj.slice(8, 10);
        if (restants <= 0) $('info').textContent = 'Dernier jour du mois.';
        else if (l.ecart > 0) $('info').textContent = 'Il reste ' + restants + ' jours, soit ' + euros0(l.ecart / restants) + ' par jour.';
        else $('info').textContent = 'Il reste ' + restants + ' jours. Le dépassement sera retiré du budget de ' + suivant + '.';
      } else {
        $('info').textContent = 'Budget ' + euros0(reg.budget * 100) + ', report ' + signe(l.report) + '.';
      }
    }

    $('graphique').innerHTML = graphique(notesMois, l, moisVu);

    $('titreListe').textContent = notesMois.length ? 'Notes du mois (' + notesMois.length + ')' : 'Notes du mois';
    $('liste').innerHTML = notesMois.length ? notesMois.map(function (n) {
      var avec = n.convives && n.convives.length ? 'avec ' + n.convives.join(', ') : (n.motif || '');
      var detail = [acces && n.par ? n.par : '', avec].filter(Boolean).join(' · ');
      var etat = n.envoye ? '<span class="pastille ok">chez ' + esc(reg.compta) + '</span>' : (n.photo ? '<span class="pastille attente">à envoyer</span>' : '');
      return '<li data-id="' + esc(n.id) + '">' +
        '<div class="n-date"><b>' + n.date.slice(8, 10) + '</b>' + MOIS_COURTS[+n.date.slice(5, 7) - 1] + '</div>' +
        '<div class="n-mil"><b>' + esc(n.resto || 'Restaurant') + '</b><span>' + esc(detail) + '</span></div>' +
        '<div class="n-dr"><b>' + euros(n.montant) + '</b>' + etat + '</div></li>';
    }).join('') : '<li class="vide">Aucune note ce mois-ci. Après ton prochain resto, photographie la souche.</li>';

    var passes = (estCourant ? lignes.slice(0, -1) : lignes.slice(0, -1)).slice().reverse().slice(0, 12);
    $('blocHist').hidden = !passes.length;
    $('hist').innerHTML = passes.map(function (p) {
      return '<li><span>' + Maj(nomMois(p.mois)) + '</span><span>' + euros0(p.depense) + ' sur ' + euros0(p.dispo) + '</span>' +
        '<span class="' + (p.ecart >= 0 ? 'plus' : 'moins') + '">' + signe(p.ecart) + '</span></li>';
    }).join('');
    var finis = lignes.filter(function (p) { return p.mois < courant; });
    $('moyenne').textContent = finis.length ? 'Moyenne des mois terminés : ' + euros0(finis.reduce(function (a, p) { return a + p.depense; }, 0) / finis.length) +
      ' par mois, pour un objectif de ' + euros0(reg.budget * 100) + '.' : '';
    rendrePartage();
  }

  // Graphique : dépenses cumulées du mois face à la ligne de budget (budget fixe + report)
  function graphique(notesMois, l, mois) {
    var N = joursDans(mois), auj = aujourdhui();
    var parJour = []; for (var i = 0; i <= N; i++) parJour.push(0);
    notesMois.forEach(function (n) { parJour[+n.date.slice(8, 10)] += n.montant; });
    var cum = [0]; for (var d = 1; d <= N; d++) cum[d] = cum[d - 1] + parJour[d];
    var fin = mois === moisDe(auj) ? +auj.slice(8, 10) : N;
    for (var k = fin + 1; k <= N; k++) if (parJour[k]) fin = k;
    var dispo = l ? l.dispo : null;
    var W = 340, H = 200, G = 6, D = 6, T = 20, B = 22;
    var vmax = Math.max(dispo || 0, cum[N], 10000) * 1.14;
    var vmin = Math.min(0, dispo || 0);
    var X = function (j) { return (G + (W - G - D) * j / N).toFixed(1); };
    var Y = function (v) { return (T + (H - T - B) * (1 - (v - vmin) / (vmax - vmin))).toFixed(1); };
    var depasse = dispo != null && cum[fin] > dispo;
    var coul = dispo == null ? 'var(--encre)' : (depasse ? 'var(--rouge)' : 'var(--vert)');

    var chemin = 'M' + X(0) + ',' + Y(0);
    for (var j = 1; j <= fin; j++) if (parJour[j]) chemin += ' L' + X(j) + ',' + Y(cum[j - 1]) + ' L' + X(j) + ',' + Y(cum[j]);
    chemin += ' L' + X(fin) + ',' + Y(cum[fin]);
    var aire = chemin + ' L' + X(fin) + ',' + Y(0) + ' Z';

    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Dépenses du mois face au budget">';
    svg += '<line x1="' + X(0) + '" y1="' + Y(0) + '" x2="' + X(N) + '" y2="' + Y(0) + '" stroke="#e4dfd6" stroke-width="1"/>';
    [1, 10, 20, N].forEach(function (t, idx) {
      var ancre = idx === 0 ? 'start' : (idx === 3 ? 'end' : 'middle');
      svg += '<text x="' + X(t) + '" y="' + (H - 5) + '" text-anchor="' + ancre + '">' + t + (idx === 3 ? ' ' + MOIS_COURTS[+mois.slice(5, 7) - 1] : '') + '</text>';
    });
    if (dispo != null) {
      if (dispo > 0) svg += '<line x1="' + X(0) + '" y1="' + Y(0) + '" x2="' + X(N) + '" y2="' + Y(dispo) + '" stroke="#b0aaa0" stroke-width="2" stroke-dasharray="0.5 5" stroke-linecap="round"/>';
      svg += '<line x1="' + X(0) + '" y1="' + Y(dispo) + '" x2="' + X(N) + '" y2="' + Y(dispo) + '" stroke="#1d1d1f" stroke-width="1.5" stroke-dasharray="6 5"/>';
      svg += '<text x="' + X(0) + '" y="' + (Y(dispo) - 6) + '" style="fill:#1d1d1f;font-weight:600">budget ' + esc(euros0(dispo)) + '</text>';
    }
    svg += '<path d="' + aire + '" fill="' + coul + '" fill-opacity=".10"/>';
    svg += '<path d="' + chemin + '" fill="none" stroke="' + coul + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
    svg += '<circle cx="' + X(fin) + '" cy="' + Y(cum[fin]) + '" r="4.5" fill="' + coul + '" stroke="#fff" stroke-width="2"/>';
    var aDroite = fin > N * 0.62;
    var yEtiq = +Y(cum[fin]) - 9;
    if (dispo != null && Math.abs(yEtiq - (+Y(dispo) - 6)) < 13 && !aDroite) yEtiq = +Y(cum[fin]) + 18;
    svg += '<text x="' + (+X(fin) + (aDroite ? -8 : 8)) + '" y="' + yEtiq + '" text-anchor="' + (aDroite ? 'end' : 'start') +
      '" style="fill:' + coul + ';font-weight:700;font-size:12px">' + esc(euros0(cum[fin])) + '</text>';
    svg += '</svg>';
    return svg;
  }

  // ---------- Feuilles ----------
  function ouvrirFeuille(id) { $(id).hidden = false; $(id).scrollTop = 0; document.body.style.overflow = 'hidden'; }
  function fermerFeuille(id) {
    $(id).hidden = true;
    if ($('fNote').hidden && $('fEnvoi').hidden && $('fReglages').hidden && $('fRelier').hidden) document.body.style.overflow = '';
  }

  // ---------- Photo ----------
  function chargerImage(url) {
    return new Promise(function (ok, ko) {
      var im = new Image();
      im.onload = function () { ok(im); };
      im.onerror = function () { ko(new Error('format de photo non reconnu')); };
      im.src = url;
    });
  }
  // Réduit la photo (1600 px au plus) et la remet en JPEG : léger à garder et à envoyer
  function preparerPhoto(fichier) {
    var url = URL.createObjectURL(fichier);
    return chargerImage(url).then(function (im) {
      var max = 1600, w = im.naturalWidth, h = im.naturalHeight, k = Math.min(1, max / Math.max(w, h));
      w = Math.round(w * k); h = Math.round(h * k);
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
      return new Promise(function (ok, ko) { c.toBlob(function (b) { b ? ok(b) : ko(new Error('photo non convertie')); }, 'image/jpeg', 0.75); });
    }).finally(function () { URL.revokeObjectURL(url); });
  }

  // ---------- Lecture automatique (facultative, avec une clé Google AI Studio) ----------
  var CONSIGNE = 'Photo d\'un ticket de caisse (souche) de restaurant, en Belgique. Réponds seulement en JSON, sous cette forme : ' +
    '{"total": 0.00, "date": "AAAA-MM-JJ", "restaurant": "nom"}. total = montant total payé TTC en euros, nombre avec un point décimal ' +
    '(pourboire compris s\'il est imprimé). date = date du ticket. restaurant = nom de l\'établissement en tête du ticket. Mets null pour ce qui est illisible.';
  var MODELES_LECTURE = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'];
  var journalLecture = null; // essais seulement : modèles appelés, dans l'ordre
  function pause(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  function lireSouche(blob) {
    return enBase64(blob).then(function (data) {
      var corps = JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: 'image/jpeg', data: data } }, { text: CONSIGNE }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' }
      });
      // Modèles stables avec niveau gratuit (doc Google lue le 14/12/2026) ; on passe au suivant si l'un est surchargé
      var modeles = Array.from(new Set([reg.modele || 'gemini-3.6-flash'].concat(MODELES_LECTURE)));
      var derniere = 'aucun modèle disponible';
      var essai = function (i) {
        if (i >= modeles.length) return Promise.reject(new Error(derniere));
        if (journalLecture) journalLecture.push(modeles[i]);
        // Clé passée par l'en-tête x-goog-api-key : seule façon documentée pour les nouvelles clés AI Studio (depuis le 28/05/2026)
        var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(modeles[i]) + ':generateContent';
        return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': reg.cle }, body: corps }).then(function (r) {
          if (r.status === 404) { derniere = 'modèle ' + modeles[i] + ' introuvable'; return essai(i + 1); }
          if (r.status === 429 || r.status >= 500) {
            derniere = r.status === 429 ? 'Google limite les lectures en ce moment, erreur 429' : 'Google est surchargé en ce moment, erreur ' + r.status;
            return pause(700).then(function () { return essai(i + 1); });
          }
          return r.json().catch(function () { return {}; }).then(function (j) {
            if (!r.ok) throw new Error('erreur ' + r.status + (j.error && j.error.message ? ', ' + j.error.message : ''));
            var parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
            var txt = parts.map(function (p) { return p.text || ''; }).join('').replace(/```(json)?/g, '').trim();
            var o = JSON.parse(txt);
            return Array.isArray(o) ? o[0] : o;
          });
        });
      };
      return essai(0);
    });
  }

  // ---------- Fiche d'une note ----------
  var edition = null, photoCourante = null, photoChangee = false, convives = [], urlPhoto = null, jetonLecture = 0, reprise = false;
  var parChoisi = null;
  function rendrePar() {
    $('nPar').innerHTML = reg.personnes.map(function (p) {
      return '<button class="choix-b' + (p === parChoisi ? ' actif' : '') + '" data-par="' + esc(p) + '">' + esc(p) + '</button>';
    }).join('');
  }

  var attentePhoto = false;
  function afficherPhoto() {
    if (urlPhoto) { URL.revokeObjectURL(urlPhoto); urlPhoto = null; }
    $('nPhotoBloc').hidden = !photoCourante;
    $('nAjouterPhoto').hidden = !!photoCourante || attentePhoto;
    if (photoCourante) { urlPhoto = URL.createObjectURL(photoCourante); $('nPhoto').src = urlPhoto; }
    else $('nPhoto').removeAttribute('src');
  }

  function rendreConvives() {
    $('nConvives').innerHTML = convives.map(function (c, i) {
      return '<button class="puce" data-i="' + i + '">' + esc(c) + '<span class="x">✕</span></button>';
    }).join('');
    var compte = {};
    notes.forEach(function (n) { (n.convives || []).forEach(function (c) { compte[c] = (compte[c] || 0) + 1; }); });
    var dejaLa = convives.map(function (c) { return c.toLowerCase(); });
    var recents = Object.keys(compte).filter(function (c) { return dejaLa.indexOf(c.toLowerCase()) < 0; })
      .sort(function (a, b) { return compte[b] - compte[a] || a.localeCompare(b); }).slice(0, 12);
    $('nConvivesRecents').innerHTML = recents.map(function (c) { return '<button class="puce" data-nom="' + esc(c) + '">+ ' + esc(c) + '</button>'; }).join('');
  }
  function ajouterConvive(nom) {
    nom = String(nom || '').replace(/\s+/g, ' ').trim();
    if (!nom) return;
    if (convives.some(function (c) { return c.toLowerCase() === nom.toLowerCase(); })) return;
    convives.push(nom);
    rendreConvives();
  }

  function ouvrirFormulaire(note, blob) {
    edition = note ? Object.assign({}, note, { convives: (note.convives || []).slice() }) : null;
    photoCourante = blob || null; photoChangee = !note && !!blob; reprise = false; jetonLecture++;
    $('nTitre').textContent = note ? 'Note du ' + dateLongue(note.date) : 'Nouvelle note';
    $('nMontant').value = note ? montantSaisie(note.montant) : '';
    $('nDate').value = note ? note.date : aujourdhui();
    $('nResto').value = note ? note.resto || '' : '';
    $('nMotif').value = note ? note.motif || '' : '';
    $('nConviveSaisie').value = '';
    convives = note ? (note.convives || []).slice() : [];
    var socs = reg.societes || [];
    $('nSocieteBloc').hidden = socs.length < 2;
    attentePhoto = !!(note && note.photo && !blob);
    $('nSociete').innerHTML = socs.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('');
    if (socs.length) {
      var der = localStorage.getItem('restos.derniereSociete');
      $('nSociete').value = note && note.societe ? note.societe : (der && socs.indexOf(der) >= 0 ? der : socs[0]);
    }
    var motifs = {};
    notes.forEach(function (n) { if (n.motif) motifs[n.motif] = 1; });
    $('motifsRecents').innerHTML = Object.keys(motifs).slice(0, 30).map(function (m) { return '<option value="' + esc(m) + '">'; }).join('');
    parChoisi = note && note.par ? note.par : moi();
    rendrePar();
    afficherPhoto();
    $('nStatut').hidden = true;
    $('nRelire').hidden = true;
    $('nEdition').hidden = !note;
    $('nEnvoyer').textContent = estCompta() ? 'Garder le PDF' : 'Envoyer le PDF à ' + reg.compta;
    $('nEtatEnvoi').hidden = !note;
    if (note) {
      var origine = note.source ? 'Reprise depuis ' + note.source + '. ' : '';
      var auteur = note.auteur && note.auteur !== moi() && note.auteur !== 'Joris' ? 'Encodée par ' + note.auteur + '. ' : '';
      $('nEtatEnvoi').textContent = origine + auteur + (note.envoye ? 'PDF chez ' + reg.compta + ' depuis le ' + dateHeure(new Date(note.envoye)) + '.' :
        (note.photo ? 'PDF pas encore chez ' + reg.compta + '.' : 'Pas encore de photo de la souche.'));
    }
    rendreConvives();
    ouvrirFeuille('fNote');
    if (note && note.photo) {
      var j = jetonLecture;
      photoDe(note.photo).then(function (b) {
        if (j !== jetonLecture) return;
        attentePhoto = false;
        if (b) photoCourante = b;
        afficherPhoto();
      });
    }
  }

  function lectureAuto(blob) {
    var j = ++jetonLecture, st = $('nStatut');
    st.className = 'statut'; st.textContent = 'Je lis la souche…'; st.hidden = false;
    $('nRelire').hidden = true;
    return lireSouche(blob).then(function (r) {
      if (j !== jetonLecture) return;
      var lu = [];
      if (r && r.total != null && !$('nMontant').value) {
        var c = Math.round(Number(String(r.total).replace(',', '.')) * 100);
        if (c > 0) { $('nMontant').value = montantSaisie(c); lu.push('le montant'); }
      }
      if (r && /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') && r.date <= aujourdhui() && $('nDate').value === aujourdhui() && r.date !== aujourdhui()) {
        $('nDate').value = r.date; lu.push('la date');
      } else if (r && r.date === aujourdhui()) lu.push('la date');
      if (r && r.restaurant && !$('nResto').value) { $('nResto').value = String(r.restaurant).trim(); lu.push('le restaurant'); }
      st.className = lu.length ? 'statut ok' : 'statut';
      st.textContent = lu.length ? 'Lu sur la souche : ' + lu.join(', ') + '. Vérifie le montant avant d\'enregistrer.' : 'Je n\'ai pas pu lire la souche : tape le montant.';
      if (!lu.length) $('nRelire').hidden = false;
    }).catch(function (e) {
      if (j !== jetonLecture) return;
      st.className = 'statut';
      st.textContent = 'La lecture n\'a pas marché (' + e.message + '). Touche « Relire la souche » dans un instant, ou tape le montant.';
      $('nRelire').hidden = false;
    });
  }

  function photoChoisie(fichier) {
    if (!fichier) return;
    preparerPhoto(fichier).then(function (blob) {
      if (reprise) { photoCourante = blob; photoChangee = true; reprise = false; afficherPhoto(); }
      else ouvrirFormulaire(null, blob);
      if (reg.cle) lectureAuto(blob);
    }).catch(function (e) { alert('Cette photo n\'a pas pu être lue (' + e.message + ').'); });
  }

  function enregistrer(puisEnvoyer) {
    var montant = lireMontant($('nMontant').value);
    if (montant == null || montant <= 0) { alert('Indique le montant payé, par exemple 86,50.'); $('nMontant').focus(); return; }
    var date = $('nDate').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { alert('Indique la date du repas.'); return; }
    if ($('nConviveSaisie').value.trim()) { ajouterConvive($('nConviveSaisie').value); $('nConviveSaisie').value = ''; }
    var avant = edition;
    var n = avant ? Object.assign({}, avant) : { id: nouvelId(), cree: new Date().toISOString(), photo: null, envoye: null, auteur: moi() };
    n.montant = montant; n.date = date; n.resto = $('nResto').value.trim();
    n.convives = convives.slice(); n.motif = $('nMotif').value.trim();
    n.par = parChoisi || moi();
    var socs = reg.societes || [];
    n.societe = socs.length > 1 ? $('nSociete').value : (socs.length === 1 ? socs[0] : (avant && avant.societe) || '');
    if (avant && avant.envoye) {
      var change = avant.montant !== n.montant || avant.date !== n.date || avant.resto !== n.resto || avant.motif !== n.motif ||
        avant.societe !== n.societe || (avant.convives || []).join('|') !== n.convives.join('|') || avant.par !== n.par || photoChangee;
      if (change) n.envoye = null;
    }
    n.modifie = new Date().toISOString(); n.aPousser = true;
    // Une nouvelle photo prend un nouveau nom : l'autre téléphone voit qu'elle a changé, l'ancienne est retirée
    var anciennePhoto = null, etape = Promise.resolve();
    if (photoCourante && photoChangee) {
      anciennePhoto = n.photo || null;
      n.photo = nouvelId();
      etape = magasin.mettrePhoto(n.photo, photoCourante);
    }
    etape.then(function () { return magasin.mettre(n); }).then(function () {
      if (!anciennePhoto) return null;
      return magasin.supprPhoto(anciennePhoto).then(function () { if (synchro) synchro.photoRetiree(anciennePhoto); });
    }).then(function () {
      if (n.societe) localStorage.setItem('restos.derniereSociete', n.societe);
      jetonLecture++;
      fermerFeuille('fNote');
      moisVu = moisDe(n.date);
      if (synchro) synchro.planifier();
      return recharger();
    }).then(function () {
      if (puisEnvoyer || (photoChangee && n.photo)) return preparerEnvoi(n);
    }).catch(function (e) { alert('La note n\'a pas pu être enregistrée (' + e.message + ').'); });
  }

  // ---------- PDF et envoi ----------
  var envoiCourant = null;
  function fabriquerPdf(n) {
    var prise = photoDe(n.photo);
    return prise.then(function (b) { return b ? b.arrayBuffer() : null; }).then(function (buf) {
      var lignes = [['Date', dateLongue(n.date)], ['Restaurant', n.resto || 'non précisé'], ['Montant payé', euros(n.montant)]];
      if (n.par) lignes.push(['Payé par', n.par]);
      if (n.convives && n.convives.length) lignes.push(['Avec', n.convives.join(', ')]);
      if (n.motif) lignes.push(['Motif', n.motif]);
      if (n.societe) lignes.push(['Société', n.societe]);
      var par = n.auteur && n.auteur !== 'Joris' ? ' par ' + n.auteur : '';
      var octs = window.RestoPdf.construire({
        titre: 'Note de restaurant', lignes: lignes, jpeg: buf ? new Uint8Array(buf) : null,
        pied: 'Note encodée le ' + dateHeure(new Date(n.cree)) + par + ' avec Restos.'
      });
      var nom = nomFichier(n.date + ' Restaurant ' + (n.resto || '') + ' ' + montantSaisie(n.montant) + ' EUR') + '.pdf';
      return new File([octs], nom, { type: 'application/pdf' });
    });
  }
  function preparerEnvoi(n) {
    return fabriquerPdf(n).then(function (f) {
      envoiCourant = { note: n, fichier: f };
      $('eRecap').textContent = (n.resto || 'Restaurant') + ', ' + euros(n.montant) + ', le ' + dateLongue(n.date);
      if (estCompta()) {
        $('eEnvoyer').textContent = 'Garder le PDF';
        $('eAide').textContent = 'Choisis « Enregistrer dans Fichiers » pour le ranger, ou Mail pour te l\'envoyer.';
      } else {
        $('eEnvoyer').textContent = 'Envoyer le PDF à ' + reg.compta;
        $('eAide').textContent = 'Choisis Mail, puis ' + reg.compta + ' comme destinataire : le PDF est déjà joint.';
      }
      ouvrirFeuille('fEnvoi');
      return f;
    });
  }
  function telecharger(f) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }
  // Appelé directement par le toucher du bouton (le partage d'iPhone l'exige)
  function partagerEnvoi() {
    if (!envoiCourant) return;
    var n = envoiCourant.note, f = envoiCourant.fichier;
    var titre = 'Note de restaurant du ' + dateLongue(n.date);
    var texte = titre + ' : ' + (n.resto || 'restaurant') + ', ' + euros(n.montant) +
      (n.convives && n.convives.length ? ', avec ' + n.convives.join(', ') : '') + '.';
    var partage;
    if (navigator.canShare && navigator.canShare({ files: [f] })) partage = navigator.share({ files: [f], title: titre, text: texte });
    else { telecharger(f); partage = Promise.resolve(); }
    partage.then(function () {
      n.envoye = new Date().toISOString(); n.modifie = n.envoye; n.aPousser = true;
      return magasin.mettre(n);
    }).then(function () {
      envoiCourant = null; fermerFeuille('fEnvoi');
      if (synchro) synchro.planifier();
      return recharger();
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return; // annulé : la note reste « à envoyer »
      alert('Le PDF n\'a pas pu partir (' + (e && e.message) + ').');
    });
  }

  // ---------- Réglages, sauvegarde ----------
  var sauvegardePrete = null;
  function ouvrirReglages() {
    $('rBudget').value = String(reg.budget).replace('.', ',');
    $('rDebut').value = reg.debut;
    $('rReportInit').value = String(reg.reportInitial || 0).replace('.', ',');
    $('rCompta').value = reg.compta;
    $('rSocietes').value = (reg.societes || []).join('\n');
    $('rCle').value = reg.cle || '';
    decrireCle();
    $('rModele').value = reg.modele || 'gemini-3.6-flash';
    $('rVersion').textContent = 'Restos, version ' + VERSION + '. ' + notes.length + ' note' + (notes.length > 1 ? 's' : '') + ' sur ce téléphone.';
    sauvegardePrete = null; $('rSauver').textContent = 'Sauvegarder toutes mes notes';
    if (acces) {
      $('rPartageTexte').textContent = 'Ce téléphone est celui de ' + acces.qui + '. Les notes, les photos et ces réglages sont partagés avec ' + autre() + '.' +
        (etatPartage.derniere ? ' Dernière mise à jour à ' + heure(etatPartage.derniere) + '.' : '');
      $('rSynchro').hidden = false; $('rRelier').textContent = 'Relier ce téléphone à nouveau';
    } else {
      $('rPartageTexte').textContent = 'Ce téléphone n\'est pas encore relié : ses notes restent ici. Avec le code de l\'app, elles se partagent avec ' + autre() + '.';
      $('rSynchro').hidden = true; $('rRelier').textContent = 'Relier ce téléphone';
    }
    ouvrirFeuille('fReglages');
  }
  function enregistrerReglages() {
    var b = lireMontant($('rBudget').value), ri = lireMontant($('rReportInit').value || '0'), deb = $('rDebut').value;
    if (b == null || b <= 0) { alert('Indique un budget par mois, par exemple 1000.'); return; }
    if (ri == null) { alert('Le report de départ doit être un montant, par exemple 0 ou -120.'); return; }
    if (!/^\d{4}-\d{2}$/.test(deb)) { alert('Choisis le premier mois du budget.'); return; }
    reg.budget = b / 100; reg.reportInitial = ri / 100; reg.debut = deb;
    reg.compta = $('rCompta').value.trim() || 'Francesca';
    reg.societes = $('rSocietes').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    var ancienneCle = reg.cle || '';
    reg.cle = $('rCle').value.trim();
    reg.modele = $('rModele').value.trim() || 'gemini-3.6-flash';
    reg.modifie = new Date().toISOString();
    sauverReglages();
    if (synchro) synchro.reglagesModifies();
    fermerFeuille('fReglages');
    rendre();
    if (reg.cle && reg.cle !== ancienneCle) {
      testerCle().then(function (ok) {
        alert(ok ? 'Clé enregistrée et vérifiée chez Google : la lecture automatique de la souche est prête.'
                 : 'La clé est enregistrée, mais elle ne marche pas encore. ' + $('rCleEtat').textContent);
      });
    }
  }

  // ---------- Clé de lecture : voir qu'elle est là, la coller, la tester ----------
  function etatCle(texte, ton) {
    var p = $('rCleEtat');
    p.textContent = texte;
    p.style.color = ton === 'ok' ? '#1f7a3d' : (ton === 'ko' ? '#b3261e' : '');
    p.style.fontWeight = ton ? '600' : '';
  }
  function decrireCle() {
    var k = $('rCle').value.trim();
    if (!k) { etatCle('Pas encore de clé : la case est vide.', ''); return; }
    etatCle('Clé présente : ' + k.length + ' signes, elle se termine par « ' + k.slice(-4) + ' ». Touche « Tester la clé ».', '');
  }
  function collerCle() {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      etatCle('Ce téléphone ne laisse pas coller par ce bouton : touche la case de la clé, puis « Coller ».', 'ko'); $('rCle').focus(); return;
    }
    navigator.clipboard.readText().then(function (t) {
      t = String(t || '').trim();
      if (!t) { etatCle('Rien à coller : copie d\'abord la clé chez Google.', 'ko'); return; }
      if (/\s/.test(t) || t.length < 20) { etatCle('Ce qui est copié ne ressemble pas à une clé (' + t.length + ' signes). Recopie la clé chez Google.', 'ko'); return; }
      $('rCle').value = t; decrireCle(); testerCle();
    }).catch(function () { etatCle('Coller refusé : touche la case de la clé, puis « Coller ».', 'ko'); $('rCle').focus(); });
  }
  function testerCle() {
    var k = $('rCle').value.trim();
    if (!k) { etatCle('Pas de clé à tester : la case est vide.', 'ko'); return Promise.resolve(false); }
    etatCle('Test de la clé chez Google…', '');
    return fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': k } }).then(function (r) {
      if (r.ok) { etatCle('La clé marche : la lecture automatique est prête. Touche « OK » en haut pour l\'enregistrer.', 'ok'); return true; }
      return r.json().catch(function () { return {}; }).then(function (j) {
        etatCle('Google refuse cette clé (erreur ' + r.status + (j.error && j.error.message ? ' : ' + j.error.message : '') + '). Recopie-la en entier chez Google.', 'ko');
        return false;
      });
    }).catch(function () { etatCle('Pas de réponse de Google : vérifie le réseau, puis touche « Tester la clé ».', 'ko'); return false; });
  }
  function sauvegarder() {
    if (sauvegardePrete) {
      var f = sauvegardePrete;
      if (navigator.canShare && navigator.canShare({ files: [f] })) navigator.share({ files: [f], title: f.name }).catch(function () {});
      else telecharger(f);
      return;
    }
    $('rSauver').textContent = 'Préparation…';
    magasin.toutes().then(function (toutes) {
      var photos = [];
      var suite = Promise.resolve();
      toutes.forEach(function (n) {
        if (!n.photo) return;
        suite = suite.then(function () { return magasin.photo(n.photo); }).then(function (b) {
          if (b) return enBase64(b).then(function (x) { photos.push({ id: n.photo, type: b.type, b64: x }); });
        });
      });
      return suite.then(function () {
        var r = Object.assign({}, reg, { cle: '' });
        var donnees = { app: 'Restos', version: 1, le: new Date().toISOString(), reglages: r, notes: toutes, photos: photos };
        sauvegardePrete = new File([JSON.stringify(donnees)], 'Restos sauvegarde ' + aujourdhui() + '.json', { type: 'application/json' });
        $('rSauver').textContent = 'Prêt : touche ici pour l\'enregistrer';
      });
    }).catch(function (e) { $('rSauver').textContent = 'Sauvegarder toutes mes notes'; alert('Sauvegarde impossible (' + e.message + ').'); });
  }
  function restaurer(fichier) {
    if (!fichier) return;
    fichier.text().then(function (t) { return restaurerTexte(t, false); })
      .catch(function (e) { alert('Restauration impossible (' + e.message + ').'); });
  }
  function restaurerTexte(t, silencieux) {
    return Promise.resolve().then(function () {
      var d = JSON.parse(t);
      if (!d || d.app !== 'Restos' || !Array.isArray(d.notes)) throw new Error('ce fichier n\'est pas une sauvegarde de Restos');
      if (!silencieux && !confirm('Ajouter les ' + d.notes.length + ' notes de ce fichier ? Les notes déjà là sont gardées.')) return;
      var suite = Promise.resolve();
      (d.photos || []).forEach(function (p) { suite = suite.then(function () { return magasin.mettrePhoto(p.id, deBase64(p.b64, p.type)); }); });
      // Une note restaurée repart vers l'espace partagé ; si elle y est déjà, la version en ligne fait foi
      d.notes.forEach(function (n) {
        suite = suite.then(function () { var x = Object.assign({}, n); delete x.sha; x.aPousser = true; return magasin.mettre(x); });
      });
      return suite.then(function () {
        if (d.reglages && !acces) { var cle = reg.cle; reg = Object.assign(reg, d.reglages, { cle: cle }); sauverReglages(); }
        if (synchro) synchro.planifier(300);
        fermerFeuille('fReglages');
        moisVu = moisDe(aujourdhui());
        return recharger();
      }).then(function () { if (!silencieux) alert(d.notes.length + ' notes ajoutées.'); return d.notes.length; });
    });
  }

  // ---------- Branchements ----------
  function brancher() {
    $('moisPrec').onclick = function () { moisVu = moisPrecedent(moisVu); rendre(); };
    $('moisSuiv').onclick = function () { moisVu = moisSuivant(moisVu); rendre(); };
    $('btnPhoto').onclick = function () { reprise = false; $('inPhoto').click(); };
    $('btnGalerie').onclick = function () { reprise = false; $('inGalerie').click(); };
    $('btnSans').onclick = function () { ouvrirFormulaire(null, null); };
    $('inPhoto').onchange = function () { var f = this.files[0]; this.value = ''; photoChoisie(f); };
    $('inGalerie').onchange = function () { var f = this.files[0]; this.value = ''; photoChoisie(f); };
    $('nReprendre').onclick = function () { reprise = true; $('inPhoto').click(); };
    $('nAjouterPhoto').onclick = function () { reprise = true; $('inPhoto').click(); };
    $('liste').onclick = function (e) {
      var li = e.target.closest('li[data-id]'); if (!li) return;
      var n = notes.find(function (x) { return x.id === li.getAttribute('data-id'); });
      if (n) ouvrirFormulaire(n, null);
    };
    $('nAnnuler').onclick = function () { jetonLecture++; fermerFeuille('fNote'); };
    $('nRelire').onclick = function () { if (photoCourante && reg.cle) lectureAuto(photoCourante); };
    $('nEnregistrer').onclick = function () { enregistrer(false); };
    $('nEnvoyer').onclick = function () { enregistrer(true); };
    $('nSupprimer').onclick = function () {
      if (!edition || !confirm('Supprimer cette note et la photo de sa souche ?')) return;
      var n = edition;
      magasin.suppr(n.id).then(function () { return n.photo ? magasin.supprPhoto(n.photo) : null; })
        .then(function () { if (synchro) synchro.noteSupprimee(n); fermerFeuille('fNote'); return recharger(); });
    };
    $('nPar').onclick = function (e) {
      var b = e.target.closest('[data-par]'); if (!b) return;
      parChoisi = b.getAttribute('data-par'); rendrePar();
    };
    $('btnRelier').onclick = ouvrirRelier;
    $('etatSync').onclick = function () {
      if (etatPartage.code === 'refuse') ouvrirRelier();
      else if (synchro) synchro.synchroniser();
    };
    $('lAnnuler').onclick = function () { fermerFeuille('fRelier'); };
    $('lQui').onclick = function (e) {
      var b = e.target.closest('[data-qui]'); if (!b) return;
      quiChoisi = b.getAttribute('data-qui'); rendreChoixQui();
    };
    $('lRelier').onclick = relier;
    $('lCode').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); relier(); } };
    $('rSynchro').onclick = function () { if (synchro) synchro.synchroniser(); verifierVersion(); fermerFeuille('fReglages'); };
    $('rRelier').onclick = function () { fermerFeuille('fReglages'); ouvrirRelier(); };
    $('nConviveAjouter').onclick = function () { ajouterConvive($('nConviveSaisie').value); $('nConviveSaisie').value = ''; $('nConviveSaisie').focus(); };
    $('nConviveSaisie').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); $('nConviveAjouter').click(); } };
    $('nConvives').onclick = function (e) {
      var b = e.target.closest('[data-i]'); if (!b) return;
      convives.splice(+b.getAttribute('data-i'), 1); rendreConvives();
    };
    $('nConvivesRecents').onclick = function (e) {
      var b = e.target.closest('[data-nom]'); if (b) ajouterConvive(b.getAttribute('data-nom'));
    };
    $('eEnvoyer').onclick = partagerEnvoi;
    $('ePlusTard').onclick = function () { envoiCourant = null; fermerFeuille('fEnvoi'); };
    $('btnReglages').onclick = ouvrirReglages;
    $('rAnnuler').onclick = function () { fermerFeuille('fReglages'); };
    $('rEnregistrer').onclick = enregistrerReglages;
    $('rCle').oninput = decrireCle;
    $('rCleColler').onclick = collerCle;
    $('rCleTester').onclick = function () { testerCle(); };
    $('rSauver').onclick = sauvegarder;
    $('rRestaurer').onclick = function () { $('inRestaurer').click(); };
    $('inRestaurer').onchange = function () { var f = this.files[0]; this.value = ''; restaurer(f); };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      rendre();
      if (synchro) synchro.planifier(200);
      verifierVersion();
    });
    window.addEventListener('online', function () { if (synchro) synchro.planifier(200); });
    // Pendant que l'app est ouverte, elle regarde chaque minute ce qui a changé sur l'autre téléphone
    setInterval(function () { if (synchro && !document.hidden) synchro.synchroniser(); }, 60000);
  }

  // ---------- Nouvelle version de l'app : la proposer d'un toucher (14/12/2026) ----------
  function verifierVersion() {
    if (DEMO || location.protocol !== 'https:') return;
    fetch('app.js?nv=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      var m = /var VERSION = '([^']+)'/.exec(t || '');
      if (m && m[1] !== VERSION) montrerNouvelleVersion(m[1]);
    }).catch(function () {});
  }
  function montrerNouvelleVersion(v) {
    if ($('bandeauVersion')) return;
    var b = document.createElement('button');
    b.id = 'bandeauVersion';
    b.textContent = 'Nouvelle version de l\'app (' + String(v).split(' ')[0] + ') : touche ici pour l\'installer';
    b.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top) + 8px);z-index:9999;padding:14px 16px;border:0;' +
      'border-radius:14px;background:#1f7a3d;color:#fff;font:600 16px/1.3 -apple-system,system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25)';
    b.onclick = installerNouvelleVersion;
    document.body.appendChild(b);
  }
  function installerNouvelleVersion() {
    var b = $('bandeauVersion'); if (b) b.textContent = 'Installation de la nouvelle version…';
    // Seules les copies de l'app sont effacées : les notes, les photos et le lien avec Francesca restent sur le téléphone
    var vider = window.caches ? caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }) : Promise.resolve();
    var maj = navigator.serviceWorker ? navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }) : Promise.resolve();
    Promise.all([vider.catch(function () {}), maj.catch(function () {})]).then(function () {
      location.replace(location.pathname + '?v=' + Date.now());
    });
  }

  // ---------- Exemple (seulement avec #demo dans l'adresse) ----------
  function ticketExemple() {
    var c = document.createElement('canvas'); c.width = 560; c.height = 820;
    var g = c.getContext('2d');
    g.fillStyle = '#fbfaf7'; g.fillRect(0, 0, 560, 820);
    g.fillStyle = '#222'; g.textAlign = 'center';
    g.font = 'bold 34px Courier New, monospace'; g.fillText('TRATTORIA MIA', 280, 80);
    g.font = '22px Courier New, monospace';
    g.fillText('Rue de l\'Exemple 12, 4000 Liège', 280, 118); g.fillText('TVA BE 0000.000.000', 280, 148);
    g.textAlign = 'left';
    var lignes = [['14/12/2026  13:05', ''], ['Table 7     Couverts 2', ''], ['', ''], ['2 x Menu du jour', '44,00'], ['1 x Vin maison 50cl', '19,50'],
      ['2 x Eau pétillante', '9,00'], ['2 x Café', '7,00'], ['1 x Tiramisu', '7,00'], ['', ''], ['TOTAL EUR', '86,50'], ['', ''],
      ['TVA 12%   68,30   8,20', ''], ['TVA 21%   16,12   3,38', ''], ['', ''], ['Bancontact', '86,50'], ['Ticket SCE 0042-118', '']];
    lignes.forEach(function (l, i) {
      g.font = (l[0] === 'TOTAL EUR' ? 'bold 28px' : '22px') + ' Courier New, monospace';
      g.fillText(l[0], 40, 200 + i * 34); if (l[1]) { g.textAlign = 'right'; g.fillText(l[1], 520, 200 + i * 34); g.textAlign = 'left'; }
    });
    return new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', 0.8); });
  }
  function semerExemple() {
    reg.debut = '2026-10';
    var ex = [
      ['2026-10-02', 'Brasserie du Parc', 21450, ['M. Lambert'], 'Prescripteur'], ['2026-10-09', 'Le Comptoir', 9800, ['Mme Renard'], ''],
      ['2026-10-15', 'Trattoria Mia', 32600, ['M. Dupont', 'Mme Dupont'], 'Client'], ['2026-10-23', 'Chez Léon', 18900, ['M. Lambert'], ''],
      ['2026-10-29', 'Le Comptoir', 25250, ['Mme Renard', 'M. Martin'], 'Équipe'],
      ['2026-11-04', 'Brasserie du Parc', 14300, ['M. Martin'], ''], ['2026-11-12', 'Trattoria Mia', 26550, ['M. Lambert'], 'Prescripteur'],
      ['2026-11-19', 'Chez Léon', 22150, ['M. Dupont'], 'Client'], ['2026-11-26', 'Le Comptoir', 23000, ['Mme Renard'], ''],
      ['2026-12-02', 'Brasserie du Parc', 15620, ['M. Lambert'], 'Prescripteur'], ['2026-12-05', 'Le Comptoir', 11360, ['Mme Renard'], ''],
      ['2026-12-09', 'Chez Léon', 28600, ['M. Dupont', 'M. Martin'], 'Client'], ['2026-12-14', 'Trattoria Mia', 8650, ['M. Lambert'], 'Prescripteur']
    ];
    var suite = Promise.resolve();
    ex.forEach(function (e, i) {
      var n = { id: 'ex' + i, cree: e[0] + 'T21:00:00', date: e[0], resto: e[1], montant: e[2], convives: e[3], motif: e[4], societe: '', photo: null,
        par: i % 3 === 1 ? 'Francesca' : 'Aldo', sha: 'demo',
        envoye: i < ex.length - 1 ? e[0] + 'T21:05:00' : null };
      suite = suite.then(function () { return magasin.mettre(n); });
    });
    return suite.then(ticketExemple).then(function (b) {
      return magasin.mettrePhoto('ex' + (ex.length - 1), b).then(function () {
        return magasin.toutes();
      }).then(function (t) {
        var der = t.find(function (n) { return n.id === 'ex' + (ex.length - 1); });
        der.photo = 'ex' + (ex.length - 1);
        return magasin.mettre(der);
      }).then(function () { return b; });
    });
  }

  // ---------- Démarrage ----------
  chargerReglages();
  chargerAcces();
  brancher();
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !DEMO) navigator.serviceWorker.register('sw.js').catch(function () {});
  verifierVersion();
  if (!DEMO && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});

  if (!DEMO) {
    demarrerPartage();
    recharger().then(function () {
      if (synchro) synchro.synchroniser();
    }).catch(function (e) { alert('Lecture des notes impossible (' + e.message + ').'); });
  } else if (location.hash === '#demo-relier') {
    recharger().then(function () { quiChoisi = 'Francesca'; ouvrirRelier(); quiChoisi = 'Francesca'; rendreChoixQui(); });
  } else {
    document.querySelector('h1').insertAdjacentHTML('beforeend', ' <span style="font-size:13px;font-weight:600;color:#b86e10;vertical-align:middle">essai</span>');
    window.RestosTest = {
      restaurerTexte: restaurerTexte,
      ouvrir: function (id) { var n = notes.find(function (x) { return x.id === id; }); if (n) ouvrirFormulaire(n, null); return !!n; },
      etat: function () { return { reglages: reg, notes: notes.length, total: notes.reduce(function (a, n) { return a + n.montant; }, 0) }; }
    };
    if (location.hash === '#demo-vide') { recharger(); return; }
    semerExemple().then(function (ticket) {
      return recharger().then(function () {
        var h = location.hash;
        if (h === '#demo-note') {
          ouvrirFormulaire(null, ticket);
          $('nMontant').value = '86,50'; $('nResto').value = 'Trattoria Mia';
          ajouterConvive('M. Lambert'); $('nMotif').value = 'Prescripteur';
          var st = $('nStatut'); st.hidden = false; st.className = 'statut ok';
          st.textContent = 'Lu sur la souche : le montant, la date, le restaurant. Vérifie le montant avant d\'enregistrer.';
        } else if (h === '#demo-lecture' || h === '#demo-lecture-ko') {
          // Essai de la lecture sans réseau : Google répond « surchargé » (503) aux 2 premiers modèles, puis lit ; -ko : tous surchargés
          var vrai = window.fetch, ko = h === '#demo-lecture-ko', n = 0;
          journalLecture = [];
          window.fetch = function () {
            n++;
            if (ko || n <= 2) return Promise.resolve(new Response('{"error":{"code":503,"message":"The model is overloaded."}}', { status: 503 }));
            var t = '{"total": 101.40, "date": "2026-12-14", "restaurant": "Trattoria Essai"}';
            return Promise.resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] }), { status: 200 }));
          };
          reg.cle = 'cle-d-essai';
          ouvrirFormulaire(null, ticket);
          return lectureAuto(ticket).then(function () {
            window.fetch = vrai;
            var pre = document.createElement('pre'); pre.id = 'sortieLecture'; pre.style.display = 'none';
            pre.textContent = 'LECTURE|montant=' + $('nMontant').value + '|resto=' + $('nResto').value + '|statut=' + $('nStatut').textContent +
              '|relire=' + ($('nRelire').hidden ? 'cache' : 'visible') + '|modeles=' + journalLecture.join(',') + '|FIN';
            document.body.appendChild(pre);
          });
        } else if (h === '#demo-version') {
          montrerNouvelleVersion('2.3 du 15/12/2026 (exemple)');
        } else if (h === '#demo-reglages') {
          ouvrirReglages();
          $('rCle').value = 'exemple-de-cle-pour-apercu-seulement-0000'; decrireCle();
        } else if (h === '#demo-envoi') {
          return preparerEnvoi(notes.find(function (n) { return n.id === 'ex12'; }));
        } else if (h === '#demo-pdf') {
          return fabriquerPdf(notes.find(function (n) { return n.id === 'ex12'; })).then(function (f) {
            return enBase64(f).then(function (b64) {
              var pre = document.createElement('pre'); pre.id = 'sortiePdf'; pre.textContent = 'PDF:' + f.name + ':' + b64 + ':FIN';
              document.body.appendChild(pre);
            });
          });
        }
      });
    });
  }
})();
