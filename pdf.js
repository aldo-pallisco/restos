/* Restos : fabrique un PDF A4 (texte + photo JPEG de la souche), sans bibliothèque. */
(function (racine) {
  'use strict';

  // Caractères Unicode hors Latin-1 présents dans WinAnsiEncoding
  var WIN = {
    0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86,
    0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C,
    0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95,
    0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B,
    0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F
  };

  // Texte -> octets WinAnsi (un caractère JS par octet), échappé pour une chaîne PDF
  function texte(s) {
    var o = '';
    var chars = Array.from(String(s == null ? '' : s));
    for (var i = 0; i < chars.length; i++) {
      var c = chars[i].codePointAt(0);
      var b;
      if (c === 0x202F || c === 0x00A0 || c === 0x2009) b = 0x20;
      else if (c === 0x2212) b = 0x2D;
      else if (c < 0x80 || (c >= 0xA0 && c <= 0xFF)) b = c;
      else if (WIN[c]) b = WIN[c];
      else b = 0x3F;
      if (b < 0x20) b = 0x20;
      var x = String.fromCharCode(b);
      o += (x === '(' || x === ')' || x === '\\') ? '\\' + x : x;
    }
    return o;
  }

  function octets(s) {
    var u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xFF;
    return u;
  }

  function n2(v) { return (Math.round(v * 100) / 100).toFixed(2); }

  // Largeur et hauteur d'un JPEG, lues dans son en-tête
  function tailleJpeg(b) {
    if (b[0] !== 0xFF || b[1] !== 0xD8) throw new Error('La photo n\'est pas un JPEG');
    var i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xFF) { i++; continue; }
      var m = b[i + 1];
      if (m === 0xFF) { i++; continue; }
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
      var len = (b[i + 2] << 8) | b[i + 3];
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
        return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comp: b[i + 9] };
      }
      i += 2 + len;
    }
    throw new Error('Taille de la photo illisible');
  }

  // Coupe un texte en lignes d'environ n caractères
  function couper(s, n) {
    var mots = String(s).split(/\s+/), lignes = [], cur = '';
    for (var i = 0; i < mots.length; i++) {
      var essai = cur ? cur + ' ' + mots[i] : mots[i];
      if (essai.length > n && cur) { lignes.push(cur); cur = mots[i]; } else cur = essai;
    }
    if (cur) lignes.push(cur);
    return lignes.length ? lignes : [''];
  }

  /*
    opts = { titre, lignes: [[libellé, valeur], ...], jpeg: Uint8Array ou null, pied, auteur }
    Rend un Uint8Array (le fichier PDF).
  */
  function construire(opts) {
    var W = 595.28, H = 841.89, M = 48;
    var cs = '';
    var y = H - M - 16;
    cs += 'BT /F2 18 Tf ' + M + ' ' + n2(y) + ' Td (' + texte(opts.titre) + ') Tj ET\n';
    y -= 30;
    var lignes = opts.lignes || [];
    for (var i = 0; i < lignes.length; i++) {
      var morceaux = couper(lignes[i][1], 66);
      cs += 'BT /F2 10.5 Tf ' + M + ' ' + n2(y) + ' Td (' + texte(lignes[i][0]) + ') Tj ET\n';
      for (var k = 0; k < morceaux.length; k++) {
        cs += 'BT /F1 10.5 Tf ' + (M + 112) + ' ' + n2(y - k * 14) + ' Td (' + texte(morceaux[k]) + ') Tj ET\n';
      }
      y -= 14 * morceaux.length + 5;
    }
    y -= 4;
    cs += '0.82 G 0.6 w ' + M + ' ' + n2(y) + ' m ' + n2(W - M) + ' ' + n2(y) + ' l S 0 G\n';
    y -= 14;

    var img = null;
    if (opts.jpeg && opts.jpeg.length) {
      img = tailleJpeg(opts.jpeg);
      var boiteL = W - 2 * M, boiteH = y - M - 10;
      var k2 = Math.min(boiteL / img.w, boiteH / img.h);
      var iw = img.w * k2, ih = img.h * k2;
      var ix = M + (boiteL - iw) / 2, iy = y - ih;
      cs += 'q ' + n2(iw) + ' 0 0 ' + n2(ih) + ' ' + n2(ix) + ' ' + n2(iy) + ' cm /Im1 Do Q\n';
      cs += '0.82 G 0.5 w ' + n2(ix) + ' ' + n2(iy) + ' ' + n2(iw) + ' ' + n2(ih) + ' re S 0 G\n';
    }
    if (opts.pied) {
      cs += 'BT /F1 8 Tf 0.45 g ' + M + ' ' + (M - 24) + ' Td (' + texte(opts.pied) + ') Tj ET 0 g\n';
    }

    var flux = octets(cs);
    var objets = [];
    objets.push('<< /Type /Catalog /Pages 2 0 R >>');
    objets.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    objets.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /Font << /F1 4 0 R /F2 5 0 R >>' +
      (img ? ' /XObject << /Im1 6 0 R >>' : '') + ' >> /Contents 7 0 R >>');
    objets.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objets.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    if (img) {
      var espace = img.comp === 1 ? 'DeviceGray' : (img.comp === 4 ? 'DeviceCMYK' : 'DeviceRGB');
      var decode = img.comp === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
      objets.push({ dict: '<< /Type /XObject /Subtype /Image /Width ' + img.w + ' /Height ' + img.h +
        ' /ColorSpace /' + espace + ' /BitsPerComponent 8 /Filter /DCTDecode' + decode + ' /Length ' + opts.jpeg.length + ' >>', flux: opts.jpeg });
    } else {
      objets.push('<< >>');
    }
    objets.push({ dict: '<< /Length ' + flux.length + ' >>', flux: flux });
    objets.push('<< /Title (' + texte(opts.titre) + ') /Producer (Restos) >>');

    var parts = [], pos = 0, offs = [];
    function ajoute(u) { parts.push(u); pos += u.length; }
    ajoute(octets('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
    for (var j = 0; j < objets.length; j++) {
      offs.push(pos);
      var o = objets[j];
      if (typeof o === 'string') {
        ajoute(octets((j + 1) + ' 0 obj\n' + o + '\nendobj\n'));
      } else {
        ajoute(octets((j + 1) + ' 0 obj\n' + o.dict + '\nstream\n'));
        ajoute(o.flux);
        ajoute(octets('\nendstream\nendobj\n'));
      }
    }
    var xref = pos;
    var x = 'xref\n0 ' + (objets.length + 1) + '\n0000000000 65535 f \n';
    for (var q = 0; q < offs.length; q++) x += String(offs[q]).padStart(10, '0') + ' 00000 n \n';
    x += 'trailer\n<< /Size ' + (objets.length + 1) + ' /Root 1 0 R /Info ' + objets.length + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    ajoute(octets(x));

    var total = new Uint8Array(pos), p = 0;
    for (var r = 0; r < parts.length; r++) { total.set(parts[r], p); p += parts[r].length; }
    return total;
  }

  var api = { construire: construire, tailleJpeg: tailleJpeg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else racine.RestoPdf = api;
})(this);
