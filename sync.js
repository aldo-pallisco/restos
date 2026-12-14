/* Restos : partage des notes entre les téléphones d'Aldo et de Francesca.
   Les notes vivent dans un espace privé GitHub (un fichier par note, un par photo, un pour les réglages) :
   chaque téléphone envoie d'abord ce qui a changé chez lui, puis reprend ce qui a changé ailleurs.
   La clé d'accès de chaque téléphone est rangée chiffrée dans acces.json et s'ouvre avec le code de l'app. */
(function (racine) {
  'use strict';
  var API = 'https://api.github.com';
  var LOCAUX = ['sha', 'aPousser'];   // repères propres à chaque téléphone, jamais envoyés

  // ---------- Base64 et texte ----------
  function octetsVersB64(u8) {
    var s = '', pas = 0x8000;
    for (var i = 0; i < u8.length; i += pas) s += String.fromCharCode.apply(null, u8.subarray(i, i + pas));
    return btoa(s);
  }
  function b64VersOctets(b64) {
    var s = atob(String(b64 || '').replace(/\s/g, '')), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  function texteVersB64(t) { return octetsVersB64(new TextEncoder().encode(t)); }
  function b64VersTexte(b) { return new TextDecoder().decode(b64VersOctets(b)); }
  function attendre(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  function vide(v) { return v == null || v === '' || (Array.isArray(v) && !v.length); }

  // ---------- Code de l'app : ouvrir la clé d'un téléphone ----------
  // acces.json = { v, iter, depot, personnes: { Aldo: { sel, iv, donnees, mac } } } (base64)
  // PBKDF2-SHA256 -> 64 octets : 32 pour AES-256-CBC, 32 pour HMAC-SHA256 sur iv + donnees
  function ouvrirAcces(acces, qui, code) {
    var p = acces && acces.personnes && acces.personnes[qui];
    if (!p) return Promise.reject(new Error('personne inconnue'));
    if (!racine.crypto || !racine.crypto.subtle) return Promise.reject(new Error('chiffrement indisponible sur ce téléphone'));
    var sub = racine.crypto.subtle;
    return sub.importKey('raw', new TextEncoder().encode(String(code || '')), 'PBKDF2', false, ['deriveBits']).then(function (k) {
      return sub.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64VersOctets(p.sel), iterations: acces.iter }, k, 512);
    }).then(function (bits) {
      var b = new Uint8Array(bits), iv = b64VersOctets(p.iv), donnees = b64VersOctets(p.donnees);
      var signe = new Uint8Array(iv.length + donnees.length); signe.set(iv, 0); signe.set(donnees, iv.length);
      return sub.importKey('raw', b.slice(32, 64), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']).then(function (km) {
        return sub.verify('HMAC', km, b64VersOctets(p.mac), signe);
      }).then(function (ok) {
        if (!ok) { var e = new Error('code incorrect'); e.mauvaisCode = true; throw e; }
        return sub.importKey('raw', b.slice(0, 32), 'AES-CBC', false, ['decrypt']);
      }).then(function (ka) {
        return sub.decrypt({ name: 'AES-CBC', iv: iv }, ka, donnees);
      }).then(function (clair) {
        return JSON.parse(new TextDecoder().decode(new Uint8Array(clair)));
      });
    });
  }

  // ---------- Deux versions d'une même note ----------
  // La plus récente gagne. Une note d'avant le partage (sans date de modification) : la version en ligne
  // fait foi, complétée par ce qu'elle n'a pas (convives, motif, photo, envoi).
  function fusionner(local, distant) {
    if (local.modifie && distant.modifie) return local.modifie > distant.modifie ? { note: local } : { garder: true };
    if (local.modifie && !distant.modifie) return { note: local };
    var x = Object.assign({}, distant), pris = false;
    ['convives', 'motif', 'photo', 'envoye', 'resto'].forEach(function (k) {
      if (vide(x[k]) && !vide(local[k])) { x[k] = local[k]; pris = true; }
    });
    if (!pris) return { garder: true };
    x.modifie = new Date().toISOString();
    return { note: x };
  }

  // ---------- Le moteur de partage d'un téléphone ----------
  // o = { depot, jeton, qui, prefixe, magasin, etatInitial, sauverEtat(e), surEtat(e), surChangement(change),
  //       reglagesPartages(), surReglages(d) }
  function creer(o) {
    var depot = o.depot, prefixe = o.prefixe || '', magasin = o.magasin;
    var etat = Object.assign({ photos: {}, suppressions: [], reglagesSha: null, reglagesAPousser: false, derniere: null },
      JSON.parse(JSON.stringify(o.etatInitial || {})));
    var enCours = null, relancer = false, minuterie = null, dernier = { code: 'attente', derniere: etat.derniere };

    var cheminNote = function (id) { return prefixe + 'notes/' + id + '.json'; };
    var cheminPhoto = function (id) { return prefixe + 'photos/' + id + '.jpg'; };
    var cheminReglages = function () { return prefixe + 'reglages.json'; };
    function sauverEtat() { if (o.sauverEtat) o.sauverEtat(JSON.parse(JSON.stringify(etat))); }
    function signaler(code, detail) {
      dernier = { code: code, detail: detail || '', derniere: etat.derniere };
      if (o.surEtat) o.surEtat(dernier);
    }

    function api(methode, chemin, corps) {
      var h = { Authorization: 'Bearer ' + o.jeton, Accept: 'application/vnd.github+json' };
      if (corps) h['Content-Type'] = 'application/json';
      return fetch(API + '/repos/' + depot + chemin, {
        method: methode, headers: h, body: corps ? JSON.stringify(corps) : undefined, cache: 'no-store'
      }).catch(function () { var e = new Error('pas de réseau'); e.reseau = true; throw e; })
        .then(function (r) {
          return r.json().catch(function () { return null; }).then(function (j) { return { statut: r.status, json: j }; });
        });
    }
    function verifier(r) {
      if (r.statut >= 200 && r.statut < 300) return r;
      var e = new Error('GitHub ' + r.statut + (r.json && r.json.message ? ' : ' + r.json.message : ''));
      e.statut = r.statut; throw e;
    }
    function lireFichier(chemin) {
      return api('GET', '/contents/' + chemin + '?ref=main').then(function (r) {
        if (r.statut === 404) return null;
        verifier(r);
        return { sha: r.json.sha, b64: r.json.content || '' };
      });
    }
    function lireBlob(sha) {
      return api('GET', '/git/blobs/' + sha).then(verifier).then(function (r) { return r.json.content || ''; });
    }
    function mettreFichier(chemin, b64, sha, message) {
      var corps = { message: message, content: b64, branch: 'main' };
      if (sha) corps.sha = sha;
      return api('PUT', '/contents/' + chemin, corps);
    }
    function versLigne(n) {
      var x = {};
      Object.keys(n).forEach(function (k) { if (LOCAUX.indexOf(k) < 0) x[k] = n[k]; });
      return x;
    }

    // --- Envoyer ---
    function pousserPhoto(id, essai) {
      essai = essai || 0;
      if (etat.photos[id]) return Promise.resolve();
      return magasin.photo(id).then(function (b) {
        if (!b) return null;
        return b.arrayBuffer().then(function (buf) {
          return mettreFichier(cheminPhoto(id), octetsVersB64(new Uint8Array(buf)), null, 'Photo de souche ' + id + ' (' + o.qui + ')');
        }).then(function (r) {
          if (r.statut === 200 || r.statut === 201) { etat.photos[id] = r.json.content.sha; return null; }
          if ((r.statut === 409 || r.statut === 422) && essai < 3) {
            // déjà en ligne (une photo ne change jamais), ou deux envois qui se croisent
            return attendre(300 * (essai + 1)).then(function () { return lireFichier(cheminPhoto(id)); }).then(function (f) {
              if (f) { etat.photos[id] = f.sha; return null; }
              return pousserPhoto(id, essai + 1);
            });
          }
          verifier(r);
        });
      });
    }

    function pousserNote(n, essai) {
      essai = essai || 0;
      return (n.photo ? pousserPhoto(n.photo) : Promise.resolve()).then(function () {
        return mettreFichier(cheminNote(n.id), texteVersB64(JSON.stringify(versLigne(n), null, 1)), n.sha || null,
          'Note du ' + n.date + ', ' + (n.resto || 'restaurant') + ' (' + o.qui + ')');
      }).then(function (r) {
        if (r.statut === 200 || r.statut === 201) {
          n.sha = r.json.content.sha; n.aPousser = false;
          return magasin.mettre(n);
        }
        if ((r.statut === 409 || r.statut === 422 || r.statut === 404) && essai < 4) {
          return attendre(300 * (essai + 1)).then(function () { return lireFichier(cheminNote(n.id)); }).then(function (f) {
            if (!f) { n.sha = null; return pousserNote(n, essai + 1); }
            if (f.sha === n.sha) return pousserNote(n, essai + 1);          // deux envois qui se croisent
            var distant = JSON.parse(b64VersTexte(f.b64));
            var res = fusionner(n, distant);
            if (res.garder) {
              distant.sha = f.sha; distant.aPousser = false;
              return magasin.mettre(distant);
            }
            var m = Object.assign({}, res.note, { sha: f.sha, aPousser: true });
            return magasin.mettre(m).then(function () { return pousserNote(m, essai + 1); });
          });
        }
        verifier(r);
      });
    }

    function pousserSuppressions() {
      return etat.suppressions.slice().reduce(function (p, s) {
        return p.then(function () { return supprimerEnLigne(s, 0); });
      }, Promise.resolve());
    }
    function supprimerEnLigne(s, essai) {
      var retirer = function () { etat.suppressions = etat.suppressions.filter(function (x) { return x.chemin !== s.chemin; }); };
      return api('DELETE', '/contents/' + s.chemin, { message: 'Suppression ' + s.chemin + ' (' + o.qui + ')', sha: s.sha, branch: 'main' })
        .then(function (r) {
          if (r.statut === 200 || r.statut === 404) { retirer(); return null; }
          if ((r.statut === 409 || r.statut === 422) && essai < 3) {
            return attendre(300 * (essai + 1)).then(function () { return lireFichier(s.chemin); }).then(function (f) {
              if (!f) { retirer(); return null; }
              s.sha = f.sha;                                              // la suppression l'emporte
              return supprimerEnLigne(s, essai + 1);
            });
          }
          verifier(r);
        });
    }

    function pousserReglages(essai) {
      essai = essai || 0;
      if (!etat.reglagesAPousser || !o.reglagesPartages) return Promise.resolve();
      var d = o.reglagesPartages();
      return mettreFichier(cheminReglages(), texteVersB64(JSON.stringify(d, null, 1)), etat.reglagesSha, 'Réglages (' + o.qui + ')')
        .then(function (r) {
          if (r.statut === 200 || r.statut === 201) { etat.reglagesSha = r.json.content.sha; etat.reglagesAPousser = false; return null; }
          if ((r.statut === 409 || r.statut === 422 || r.statut === 404) && essai < 3) {
            return attendre(300 * (essai + 1)).then(function () { return lireFichier(cheminReglages()); }).then(function (f) {
              if (!f) { etat.reglagesSha = null; return pousserReglages(essai + 1); }
              var dist = JSON.parse(b64VersTexte(f.b64));
              etat.reglagesSha = f.sha;
              if (dist.modifie && d.modifie && dist.modifie > d.modifie) {
                etat.reglagesAPousser = false;
                if (o.surReglages) o.surReglages(dist);
                return null;
              }
              return pousserReglages(essai + 1);
            });
          }
          verifier(r);
        });
    }

    // --- Reprendre ---
    function tirer() {
      return api('GET', '/git/trees/main?recursive=1').then(verifier).then(function (r) {
        var arbre = {};
        (r.json.tree || []).forEach(function (e) { if (e.type === 'blob') arbre[e.path] = e.sha; });
        var esc = prefixe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        var reNote = new RegExp('^' + esc + 'notes/([^/]+)\\.json$'), rePhoto = new RegExp('^' + esc + 'photos/([^/]+)\\.jpg$');
        var photos = {};
        Object.keys(arbre).forEach(function (c) { var m = rePhoto.exec(c); if (m) photos[m[1]] = arbre[c]; });
        etat.photos = photos;
        var enSuppression = function (c) { return etat.suppressions.some(function (s) { return s.chemin === c; }); };
        return magasin.toutes().then(function (locales) {
          var parId = {}, vus = {}, change = false, travail = Promise.resolve();
          locales.forEach(function (n) { parId[n.id] = n; });
          Object.keys(arbre).forEach(function (c) {
            var m = reNote.exec(c); if (!m) return;
            var id = m[1], sha = arbre[c], l = parId[id];
            vus[id] = 1;
            if (enSuppression(c) || (l && (l.sha === sha || l.aPousser))) return;
            travail = travail.then(function () { return lireBlob(sha); }).then(function (b64) {
              var d = JSON.parse(b64VersTexte(b64));
              d.sha = sha; d.aPousser = false; change = true;
              var avant = l && l.photo && l.photo !== d.photo ? magasin.supprPhoto(l.photo) : Promise.resolve();
              return avant.then(function () { return magasin.mettre(d); });
            });
          });
          locales.forEach(function (l) {
            if (l.sha && !l.aPousser && !vus[l.id]) {                       // supprimée sur l'autre téléphone
              change = true;
              travail = travail.then(function () { return magasin.suppr(l.id); })
                .then(function () { return l.photo ? magasin.supprPhoto(l.photo) : null; });
            }
          });
          var cr = cheminReglages();
          if (arbre[cr] && arbre[cr] !== etat.reglagesSha && !etat.reglagesAPousser) {
            travail = travail.then(function () { return lireBlob(arbre[cr]); }).then(function (b64) {
              etat.reglagesSha = arbre[cr];
              if (o.surReglages) o.surReglages(JSON.parse(b64VersTexte(b64)));
              change = true;
            });
          }
          return travail.then(function () { return change; });
        });
      });
    }

    function synchroniser() {
      if (!o.jeton) return Promise.resolve();
      if (enCours) { relancer = true; return enCours; }
      signaler('encours');
      enCours = pousserSuppressions()
        .then(function () { return pousserReglages(); })
        .then(function () { return magasin.toutes(); })
        .then(function (t) {
          return t.filter(function (n) { return n.aPousser || !n.sha; })
            .reduce(function (p, n) { return p.then(function () { return pousserNote(n); }); }, Promise.resolve());
        })
        .then(tirer)
        .then(function (change) {
          etat.derniere = new Date().toISOString(); sauverEtat();
          signaler('ok');
          if (o.surChangement) o.surChangement(change);
        }, function (e) {
          sauverEtat();
          var code = e.reseau ? 'horsligne' : (e.statut === 401 || e.statut === 403 || e.statut === 404) ? 'refuse' : 'erreur';
          signaler(code, e.message);
          if (o.surChangement) o.surChangement(true);
        })
        .then(function () {
          enCours = null;
          if (relancer) { relancer = false; return synchroniser(); }
        });
      return enCours;
    }
    function planifier(ms) {
      clearTimeout(minuterie);
      minuterie = setTimeout(synchroniser, ms == null ? 1200 : ms);
    }

    function photoDistante(id) {
      var sha = etat.photos[id];
      var p = sha ? Promise.resolve(sha) : lireFichier(cheminPhoto(id)).then(function (f) { return f ? f.sha : null; });
      return p.then(function (s) {
        if (!s) return null;
        return lireBlob(s).then(function (b64) {
          var blob = new Blob([b64VersOctets(b64)], { type: 'image/jpeg' });
          return magasin.mettrePhoto(id, blob).then(function () { return blob; });
        });
      }).catch(function () { return null; });
    }
    function photoRetiree(id) {
      if (etat.photos[id]) { etat.suppressions.push({ chemin: cheminPhoto(id), sha: etat.photos[id] }); delete etat.photos[id]; }
      sauverEtat(); planifier();
    }
    function noteSupprimee(n) {
      if (n.sha) etat.suppressions.push({ chemin: cheminNote(n.id), sha: n.sha });
      if (n.photo) photoRetiree(n.photo); else { sauverEtat(); planifier(); }
    }
    function reglagesModifies() { etat.reglagesAPousser = true; sauverEtat(); planifier(); }

    return {
      synchroniser: synchroniser, planifier: planifier, photoDistante: photoDistante, photoRetiree: photoRetiree,
      noteSupprimee: noteSupprimee, reglagesModifies: reglagesModifies,
      etat: function () { return dernier; },
      suppressionsEnAttente: function () { return etat.suppressions.length; }
    };
  }

  racine.RestoSync = { creer: creer, ouvrirAcces: ouvrirAcces, fusionner: fusionner };
})(typeof window !== 'undefined' ? window : this);
