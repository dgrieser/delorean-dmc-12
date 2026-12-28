import { glyph } from './glyphs.js';
import { language, tr, translate } from './language.js';

// Each switch has a full legend for screen readers and hover, even when
// the face only needs the symbol from the car.
const label = (en, de = en) => `aria-label="${en}" data-label-de="${de}" title="${en}"`;
const text = (en, de = en) => `<span data-de="${de}">${en}</span>`;
const heading = (en, de, extra = '') => `<h2>${text(en, de)}${extra}</h2>`;
const tool = (id, icon, en, de, extra = '') =>
  `<button type="button" id="${id}" ${label(en,de)} ${extra}>${glyph(icon)}</button>`;

// A grouped switch uses data-* values understood by the same actions as the
// cockpit. Ungrouped switches use their id. The first entry in a row is leftmost.
function row(style, group, items) {
  return `<div class="switches ${style}" ${group ? `data-group="${group}"` : ''}>` +
    items.map(([id, icon, en, de, opts = '']) => {
      const attr = group ? `data-${group}="${id}"` : `id="${id}"`;
      const face = icon ? glyph(icon, opts.includes('mirror') ? 'mirror' : '') : '';
      return `<button type="button" ${attr} ${label(en,de)} class="${opts}">${face}${opts.includes('symbol') ? '' : text(en,de)}</button>`;
    }).join('') + '</div>';
}

export function buildRack() {
  const panel = document.getElementById('rack');
  panel.innerHTML = `
    <header class="rail">
      <div id="grip" role="separator" tabindex="0" aria-orientation="horizontal" aria-controls="rack-body"
        aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"
        ${label('Resize controls by dragging or using the arrow keys. Press Enter to fold.', 'Zum Anpassen ziehen oder Pfeiltasten nutzen. Eingabetaste zum Einklappen.')}>
        ${glyph('fold')}${text('Controls','Steuerung')}
      </div>
      ${tool('reset','reset','Reset demo','Demo zurücksetzen')}
      ${tool('race','race','Race on the Jochstrasse · 6.8 km (G)','Rennen auf der Jochstraße · 6,8 km (G)','aria-keyshortcuts="G"')}
      <button type="button" id="snd" aria-keyshortcuts="M" aria-pressed="true" ${label('Sound (M)','Ton (M)')}>
        ${glyph('sound','waves')}${glyph('mute','muted')}
      </button>
      ${tool('ui-toggle','hide','Hide UI','Bedienfeld ausblenden','aria-expanded="true" aria-controls="rack-body"')}
      <div id="lang" role="group" ${label('Language', 'Sprache')}>
        <button type="button" data-lang="en" lang="en" aria-label="English" title="English">EN</button>
        <button type="button" data-lang="de" lang="de" aria-label="Deutsch" title="Deutsch">DE</button>
      </div>
      ${tool('help-btn','help','Help (?)','Hilfe (?)','aria-haspopup="dialog"')}
    </header>
    <div class="rack-body" id="rack-body">
      <section>
        ${heading('Camera','Kamera','<small id="cam-name"></small>')}
        ${row('segment stack','cam', [
          ['orbit','orbit','Orbit','Orbit'], ['free','free','Free','Frei'], ['driver','driver','Driver','Fahrer'],
          ['passenger','seat','Passenger','Beifahrer'], ['cinematic','cine','Cine','Kino']
        ])}
        <p id="free-touch-help" hidden data-de="Mit einem Finger umsehen, mit zwei Fingern verschieben oder zoomen.">Drag to look around, use two fingers to pan or pinch to zoom.</p>
        ${row('stack shots','shot', [
          ['engine','engine','Engine','Motor'], ['frunk','trunk','Trunk','Gepäck'], ['wheel','wheel','Wheel','Rad'],
          ['cockpit','doorway','Doorway','Einstieg'], ['key','key','Key','Schlüssel']
        ])}
      </section>
      <section>
        ${heading('Weather','Wetter')}
        ${row('segment stack places','env', [
          ['showroom','showroom','Showroom','Garage'], ['studio','studio','Studio','Studio'], ['day','day','Day','Tag'],
          ['sunset','sunset','Sunset','Abend'], ['dusk','dusk','Dusk','Zwielicht'], ['night','night','Night','Nacht']
        ])}
        ${row('segment','rain', [[0,'dry','Dry','Trocken'], [.5,'rain','Rain','Regen'], [1,'storm','Heavy rain','Starkregen']])}
      </section>
      <section>
        ${heading('Body','Karosserie')}
        ${row('pair','panel', [['doorL','door','Driver door','Fahrertür'],['doorR','door','Passenger door','Beifahrertür','mirror'],
          ['hood','bonnet','Bonnet','Fronthaube'],['lid','lid','Engine cover','Motorhaube']])}
        ${row('pair','toll', [['L','window','Left window','Fenster links'],['R','window','Right window','Fenster rechts','mirror']])}
        <button id="trim" type="button" role="switch" aria-checked="false" ${label('Grey leather','Graues Leder')}>
          <i class="swatch"></i>${text('Leather','Leder')}<b></b><i class="toggle"></i>
        </button>
      </section>
      <section>
        ${heading('Interior','Innenraum')}
        <h3>${glyph('key')}${text('Ignition','Zündung')}<small id="eng-state"></small></h3>
        ${row('segment','ign', [[0,null,'Off','Aus'], [1,null,'Acc','Zünd'], [2,null,'On','Ein'], [3,null,'Start','Start','hold']])}
        ${row('stack','', [['throttle','pedal','Throttle','Gas','hold'],['brake','brake','Brake','Bremse','hold'],['hbrake','parkBrake','Handbrake','Handbremse']])}
        ${row('segment gears','gear', ['R','N',1,2,3,4,5].map(k=>[k,null,k]))}
        <h3>${glyph('low')}${text('Lights','Licht')}</h3>
        ${row('segment','lights', [[0,null,'Off','Aus'],[1,'park','Parking lights','Standlicht','symbol'],
          [2,'low','Low beam','Abblendlicht','symbol'],[3,'high','High beam','Fernlicht','symbol']])}
        ${row('','', [['turnL','turn','Left indicator','Blinker links','symbol'],['hazard','hazard','Hazard lights','Warnblinker','symbol'],
          ['turnR','turn','Right indicator','Blinker rechts','symbol mirror'], ['flash','flash','Flash headlights','Lichthupe','hold symbol'], ['horn','horn','Horn','Hupe','hold symbol']])}
        <label class="strip" for="illum">${glyph('dash')}${text('Instruments','Instrumente')}
          <input id="illum" type="range" min="5" max="100" step="1" ${label('Instrument lighting','Instrumentenbeleuchtung')}></label>
        <h3>${glyph('wipe')}${text('Wipers','Scheibenwischer')}</h3>
        <div class="washer">${row('segment','wipe', [['off',null,'Off','Aus'],['int',null,'Int','Int'],['low',null,'Low','Stufe 1'],['high',null,'High','Stufe 2']])}
          ${tool('wash','wash','Washer','Waschanlage','class="hold"')}</div>
        <h3>${glyph('seat')}${text('Cabin','Kabine')}</h3>
        <div class="strip">${glyph('dome')}${text('Dome light','Innenlicht')}${row('segment','cabin', [['door',null,'Door','Tür'],['on',null,'On','Ein'],['off',null,'Off','Aus']])}</div>
        <div class="strip">${glyph('fan')}${text('Fan','Gebläse')}${row('segment','fan', [0,1,2,3,4].map(k=>[k,null,k]))}</div>
        <div class="tuner"><button id="radio" type="button">${glyph('radio')}Radio</button>
          <output><b id="mhz"></b> FM</output><button type="button" id="scan" ${label('Scan stations','Sendersuchlauf')}>${glyph('scan')}Scan</button>
        </div>
        <div class="accessories">${row('','flap', [['glove','glove','Glovebox','Handschuhfach'],['visor','visor','Visors','Blenden']])}
          ${tool('defrost','defrost','Rear window heater','Heckscheibenheizung')}</div>
      </section>
    </div>`;
  document.getElementById('ui-show').innerHTML = glyph('eye');
  translateGarage();
}

export function translateGarage() {
  for (const el of document.querySelectorAll('#garage, #help, #race-load')) translate(el);
  for (const b of document.querySelectorAll('#lang button')) b.setAttribute('aria-pressed', String(b.dataset.lang === language));
}
