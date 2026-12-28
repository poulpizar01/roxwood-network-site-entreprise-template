// ENTREPRISE — accueil des trois styles : nom qui remplit la largeur, images écrites par le serveur, présentation, avis en panneau ;
// une page d'avant ces styles (sans leurs conteneurs) reste rendue telle quelle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/socle/config.js';
import { habillerAccueil, mesurerPresentation, sansLignesVides } from '../src/entreprise/accueil-style.js';
import { injecterAvis } from '../src/entreprise/avis.js';
import { STYLES, largeurNom } from '../src/entreprise/style.js';

const PAGE = '<section class="hero"><div class="hero__visuel" id="hero-visuel"></div></section><div class="services__cadre" id="services-cadre"></div><div class="contact__fond" id="contact-fond"></div>';
const s = (nom: string, urlPhoto: string | null) => ({ nom, resume: `résumé ${nom}`, urlPhoto, urlPhotoMini: urlPhoto && urlPhoto.replace('.webp', '-mini.webp') });

test('index.html porte les conteneurs remplis par le serveur', () => {
  const html = readFileSync(join(config.root, 'index.html'), 'utf8');
  for (const c of [...PAGE.matchAll(/<div [^>]*><\/div>/g)].map(m => m[0])) assert.ok(html.includes(c), c);
  assert.match(html, /<section class="hero">/);
  assert.match(html, /<div class="texte">\s*<p>/);
});

test('photo d’accueil : celle réglée, sinon le dernier service illustré, sinon le logo', () => {
  const services = [s('a', '/a.webp'), s('b', '/b.webp'), s('c', null)];
  assert.match(habillerAccueil(PAGE, 'enseigne', services, '/moi.webp'), /hero__photo" src="\/moi\.webp"/);
  assert.match(habillerAccueil(PAGE, 'comptoir', services, null), /hero__photo" src="\/b\.webp"/);
  const nu = habillerAccueil(PAGE, 'enseigne', [s('c', null)], null);
  assert.match(nu, /hero hero--sans-photo/);
  assert.match(nu, /class="embleme"/);
  assert.equal((habillerAccueil(PAGE, 'enseigne', services, null).match(/class="vue/g) ?? []).length, 3, 'une vue par service, même sans photo');
});

test('Comptoir : chaque tuile propose sa grande photo, dans l’ordre des services illustrés', () => {
  const carte = (n: string) => `<img class="carte__photo" src="/${n}-mini.webp">`;
  const html = habillerAccueil(PAGE + carte('a') + carte('b'), 'comptoir', [{ ...s('a', '/a.webp'), urlPhotoMini: '/a-mini.webp' }, { ...s('nu', null), urlPhotoMini: null }, { ...s('b', '/b.webp'), urlPhotoMini: '/b-mini.webp' }], null);
  assert.match(html, /srcset="\/a-mini\.webp 600w, \/a\.webp 1800w" src="\/a-mini\.webp"/);
  assert.match(html, /srcset="\/b-mini\.webp 600w, \/b\.webp 1800w" src="\/b-mini\.webp"/);
});

test('Nuit : quatre vitres au plus, reliées à leur service, nom échappé ; sans service, le logo seul', () => {
  const html = habillerAccueil(PAGE, 'nuit', [s('sans', null), ...['v', 'w', 'x', 'y', 'z<b>'].map(n => s(n, `/${n[0]}.webp`))], null);
  assert.deepEqual([...html.matchAll(/data-service="(\d)"/g)].map(m => m[1]), ['1', '2', '3', '4']);
  assert.match(html, /id="contact-fond"><img src="\/z\.webp"/);
  // miniature et grande au choix ; l'allumée en priorité, les éteintes après, en petit sur téléphone ; photo et teinte : un seul fichier
  const imgs = [...html.matchAll(/<img (?:class="teinte" )?(sizes="[^"]*" srcset="[^"]*" [^>]*)>/g)].map(m => m[1]!);
  assert.equal(imgs.length, 8);
  assert.equal(imgs[0], imgs[1]);
  assert.equal(imgs[0], 'sizes="max(58vw, 178vh)" srcset="/v-mini.webp 600w, /v.webp 1800w" src="/v.webp" alt="" fetchpriority="high"');
  assert.equal(imgs[2], 'sizes="(max-width:860px) 100px, max(58vw, 178vh)" srcset="/w-mini.webp 600w, /w.webp 1800w" src="/w.webp" alt="" fetchpriority="low"');
  assert.match(habillerAccueil(PAGE, 'nuit', [s('<i>', null)], null), /<b>&lt;i&gt;<\/b>/);
  const vide = habillerAccueil(PAGE, 'nuit', [], null);
  assert.doesNotMatch(vide, /data-service/);
  assert.equal(vide.match(/class="vitre[ "]/g)?.length, 4);
});

test('une page sans ces conteneurs n’est pas touchée', () => {
  const ancienne = '<section class="hero"><img class="hero__logo"></section>';
  for (const style of Object.keys(STYLES)) assert.equal(habillerAccueil(ancienne, style, [s('a', '/a.webp')], null), ancienne);
  assert.equal(mesurerPresentation(ancienne), ancienne);
});

test('présentation : premier paragraphe à part, taille selon sa longueur', () => {
  const p = (n: number, suite = '') => mesurerPresentation(`<div class="texte">\n<p>${'x'.repeat(n)}</p>${suite}</div>`);
  assert.equal(p(10), `<div class="texte"><p class="texte__une">${'x'.repeat(10)}</p></div>`);
  assert.match(p(200, '<p>deux</p>'), /^<div class="texte texte--moyen">.*<div class="texte__suite"><p>deux<\/p><\/div><\/div>$/);
  assert.match(p(500), /texte--long/);
});

test('valeur vide de site.json : ni libellé seul, ni ligne vide', () => {
  assert.equal(sansLignesVides('<dl>\n<div><dt>Adresse</dt><dd></dd></div><div><dt>Ouvert</dt><dd>18 h</dd></div></dl><p class="pied__ligne"><span>Téléphone : </span><span></span><span>x</span></p>'), '<dl><div><dt>Ouvert</dt><dd>18 h</dd></div></dl><p class="pied__ligne"><span>x</span></p>');
  assert.equal(sansLignesVides('<title>Marlow — </title>'), '<title>Marlow</title>', 'sans slogan');
  assert.equal(sansLignesVides('<button class="burger"><span></span></button>'), '<button class="burger"><span></span></button>', 'l’icône du menu reste dessinée');
});

test('nom : une ligne plus longue que deux, deux que trois ; un seul mot ne se coupe pas ; caractère inconnu compté', () => {
  const l = (nom: string) => [...largeurNom(nom, STYLES.enseigne!).matchAll(/:([\d.]+)/g)].map(m => Number(m[1]));
  const [a, b, c] = l('Compagnie générale de transport');
  assert.ok(a! > b! && b! > c! && c! > 0);
  assert.equal(new Set(l('Nyx')).size, 1);
  assert.deepEqual(l('Élan'), l('Elan'));
  assert.ok(l('株式会社').every(n => n > 0));
});

test('avis en panneau : le mis en avant à part, les autres dans leur bande ; page d’avant inchangée', () => {
  const avis = (id: number, epingle: boolean) => ({ id, nom: 'Zz', entreprise: null, note: 5, texte: 'Bien', epingle, creeLe: new Date() }) as never;
  const page = '<div class="avis avis--panneau" id="avis-liste"></div>';
  assert.match(injecterAvis(page, [avis(1, true), avis(2, false)]), /avis-carte--epingle[\s\S]*<div class="avis__suite"><article class="avis-carte">/);
  assert.doesNotMatch(injecterAvis(page, [avis(1, true)]), /avis__suite/);
  assert.match(injecterAvis(page, []), /avis__suite"><p class="avis-vide">/);
  assert.match(injecterAvis(page, [avis(1, true), avis(2, false), avis(3, false)], true), /avis__rail[\s\S]*<div class="avis__suite" tabindex="0"/);
  for (const l of [[], [avis(1, false)], [avis(1, true), avis(2, false)]]) assert.doesNotMatch(injecterAvis(page, l, true), /avis__rail/, 'rien à faire défiler');
  assert.doesNotMatch(injecterAvis('<div class="avis" id="avis-liste"></div>', [avis(1, true)]), /avis__suite/);
});
