// The app's words. English is written in the code, and German is looked up here by the English text.
// Works without a DOM, so the logic that uses it can be tested in Node.

export type Lang = 'en' | 'de';
const browser = typeof document !== 'undefined';

function choose(): Lang {
  if (!browser) return 'en';
  try {
    const kept = localStorage.getItem('lang');
    if (kept === 'en' || kept === 'de') return kept;
  } catch { /* no storage: go by the browser */ }
  return navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en';
}
export const LANG: Lang = choose();
/** For month names and big numbers. */
export const LOCALE = LANG === 'de' ? 'de-DE' : 'en-GB';

export const DE: Record<string, string> = {
  // Panel and buttons
  'Loading': 'Lädt', 'Loading…': 'Lädt…', 'Loading stops…': 'Halte werden geladen…', 'Loading trains…': 'Züge werden geladen…',
  'Close': 'Schließen', 'Save': 'Merken', 'Remove from saved': 'Nicht mehr merken',
  'Show details': 'Details zeigen', 'Hide details': 'Details ausblenden',
  'Removed from saved': 'Nicht mehr gemerkt', 'Saved. Find it on the start panel.': 'Gemerkt. Du findest es auf der Startseite.',
  'Cancelled': 'Fällt aus', 'No live data': 'Keine Live-Daten', 'On time': 'Pünktlich', '+{n} min': '+{n} Min.', '{n} min early': '{n} Min. früher',
  'Platform {to}, not {from}': 'Gleis {to} statt {from}', 'Platform {n}': 'Gleis {n}', 'to {place}': 'nach {place}', 'from {place}': 'aus {place}', 'at {place}': 'in {place}',
  'Train': 'Zug', 'Trains': 'Züge', 'Station': 'Bahnhof',
  'Search for a train or station': 'Zug oder Bahnhof suchen', 'Train or station': 'Zug oder Bahnhof', 'Sections': 'Bereiche', '{app}, back to the start': '{app}, zurück zum Start',
  '{app}: live trains in Germany': '{app}: Züge in Deutschland live',
  'See trains moving across Germany, how late they are, where they stop and what leaves your station next.': 'Sieh live, wo Züge in Deutschland fahren, wie pünktlich sie sind, wo sie halten und was an deinem Bahnhof als Nächstes abfährt.',
  // Tabs and tools
  'Live': 'Live', 'Nearby': 'In der Nähe', 'Disruptions': 'Störungen', 'Connect': 'Umsteigen', 'Logbook': 'Logbuch', 'Disruptions, {n} now': 'Störungen, gerade {n}',
  'Map type': 'Kartentyp', '3D map': '3D-Karte', 'Trains near me': 'Züge in meiner Nähe', 'Show all of Germany': 'Ganz Deutschland zeigen', 'Switch day and night': 'Tag und Nacht umschalten', 'About': 'Über die App',
  'Simple': 'Einfach', 'Satellite': 'Satellit', 'Railway': 'Schienen', 'Terrain': 'Gelände', 'Streets': 'Straßen',
  'Zoom in on the hills to see them best.': 'Zoome an die Berge heran, um sie am besten zu sehen.',
  'Right-click and drag to turn the map.': 'Mit der rechten Maustaste ziehen, um die Karte zu drehen.', 'Turn and tilt the map with two fingers.': 'Drehe und neige die Karte mit zwei Fingern.', 'Zoom in for hills and buildings.': 'Zoome heran für Berge und Gebäude.',
  'Day and night follow the sun.': 'Tag und Nacht richten sich nach der Sonne.', 'Always night.': 'Immer Nacht.', 'Always day.': 'Immer Tag.',
  'This browser cannot share your location.': 'Dieser Browser kann deinen Standort nicht teilen.', 'Location is off. Allow it in your browser to see trains near you.': 'Der Standort ist aus. Erlaube ihn im Browser, um Züge in deiner Nähe zu sehen.',
  'Show trains': 'Züge zeigen', 'ICE / IC': 'ICE / IC', 'Regional': 'Regional', 'S-Bahn': 'S-Bahn', 'Zoom in to see regional trains.': 'Zoome heran, um Regionalzüge zu sehen.', 'Zoom in to see S-Bahn.': 'Zoome heran, um S-Bahnen zu sehen.',
  // Start
  '{n} trains': '{n} Züge', 'In Germany now. {n}% on time.': 'Gerade in Deutschland. {n} % pünktlich.', 'Around this area now. {n}% on time.': 'Gerade in dieser Gegend. {n} % pünktlich.',
  'The live service is not answering. Trying again soon.': 'Der Live-Dienst antwortet nicht. Gleich neuer Versuch.', 'Saved': 'Gemerkt', 'Most delayed now': 'Gerade am spätesten',
  'This view shows long-distance trains. Zoom in for regional trains and S-Bahn.': 'Diese Ansicht zeigt Fernzüge. Zoome heran für Regionalzüge und S-Bahnen.',
  'Updated {time}. Positions are estimated from stop times, not GPS.': 'Stand {time}. Positionen sind aus den Haltezeiten geschätzt, nicht per GPS.', 'Created by ': 'Erstellt von ',
  '6 to 19 min': '6 bis 19 Min.', '20 min or more': '20 Min. und mehr', 'Show trains by delay': 'Züge nach Verspätung zeigen', 'Departures': 'Abfahrten', 'Arrivals': 'Ankünfte', 'Not on the map': 'Nicht auf der Karte',
  '{name} is not running right now.': '{name} fährt gerade nicht.', 'Show all of Germany to look for this train.': 'Zeige ganz Deutschland, um diesen Zug zu suchen.',
  'On time on {n} of the {days} days you looked': 'An {n} von {days} Tagen pünktlich, an denen du geschaut hast',
  // Your station
  'Add your station': 'Deinen Bahnhof wählen', 'Its next departures show here first.': 'Seine nächsten Abfahrten stehen dann hier zuerst.', 'Type the name of your station': 'Name deines Bahnhofs', 'All departures': 'Alle Abfahrten',
  'Make this my station': 'Als meinen Bahnhof festlegen', 'My station': 'Mein Bahnhof', '{name} is now your station.': '{name} ist jetzt dein Bahnhof.', 'Your station was removed.': 'Dein Bahnhof wurde entfernt.', 'No more departures soon.': 'Bald keine weiteren Abfahrten.', 'Departures are not loading right now.': 'Abfahrten laden gerade nicht.',
  // No connection
  'Offline. Trains from {time}.': 'Offline. Züge von {time} Uhr.', 'Live data paused. Trains from {time}.': 'Live-Daten pausiert. Züge von {time} Uhr.', 'Offline. Live trains return with your signal.': 'Offline. Mit Empfang kommen die Züge zurück.', 'Live data is not loading. Trying again soon.': 'Live-Daten laden nicht. Gleich neuer Versuch.',
  'No connection. Saved at {time}, so delays may have changed.': 'Keine Verbindung. Stand {time} Uhr, Verspätungen können sich geändert haben.', 'Saved at {time}': 'Stand {time} Uhr',
  // Choosing and guide
  'Which one?': 'Welcher?', 'Which train?': 'Welcher Zug?', '{n} of {all}': '{n} von {all}', 'Skip': 'Überspringen', 'Next': 'Weiter', 'Done': 'Fertig', 'Tips': 'Tipps', 'Show the tips again': 'Tipps noch einmal zeigen',
  'Tap a train': 'Tippe auf einen Zug', 'See where it stops, how late it is and how punctual it usually is.': 'Sieh, wo er hält, wie spät er ist und wie pünktlich er sonst fährt.',
  'Switch to 3D': 'Schalte auf 3D', 'Hills, buildings and solid trains. Turn the map to look around.': 'Mit Bergen, Gebäuden und plastischen Zügen. Drehe die Karte, um dich umzusehen.',
  'Ride along': 'Mitfahren', 'Open any train and press Ride along to travel beside it.': 'Öffne einen Zug und tippe auf Mitfahren, um ihn zu begleiten.',
  // Drawing
  'Drawing': 'Darstellung', 'Automatic': 'Automatisch', 'Full': 'Voll', 'Light': 'Einfach', 'Light drawing saves battery. Automatic switches to it when the map stutters.': 'Die einfache Darstellung spart Akku. Automatisch wechselt dorthin, wenn die Karte ruckelt.', 'Simpler drawing is on, to keep the map smooth.': 'Einfachere Darstellung ist an, damit die Karte flüssig bleibt.',
  // Train
  'This train is not on the map right now.': 'Dieser Zug ist gerade nicht auf der Karte.', 'This train is cancelled.': 'Dieser Zug fällt aus.', 'Leaves {place} at {time}.': 'Fährt um {time} ab {place}.', 'At {place}. Leaves at {time}.': 'Steht in {place}. Abfahrt um {time}.', 'Next stop {place} at {time}.': 'Nächster Halt {place} um {time}.', 'Arrived at {place} at {time}.': 'Um {time} in {place} angekommen.',
  '{name} is now {n} min late.': '{name} hat jetzt {n} Min. Verspätung.', '{name} is now on time.': '{name} ist jetzt pünktlich.', 'Stop cancelled': 'Halt entfällt', 'At stop until {time}': 'Halt bis {time}', 'At stop': 'Am Halt', 'Next stop {place}': 'Nächster Halt {place}',
  'between {a} and {b}': 'zwischen {a} und {b}', 'Look at another time on this journey': 'Eine andere Zeit auf dieser Fahrt ansehen', 'Back to now': 'Zurück zu jetzt', 'Drag the train to look ahead': 'Ziehe den Zug, um vorauszuschauen', 'At {time} {where}': 'Um {time} {where}', 'Now, {where}': 'Jetzt {where}',
  'At {place}': 'In {place}', '{place} in {n} min, averaging {speed} km/h': '{place} in {n} Min., im Schnitt {speed} km/h', 'Leave ride': 'Aussteigen',
  '{place} is cancelled on this journey.': '{place} entfällt auf dieser Fahrt.', 'in {n} min': 'in {n} Min.', 'in {h} h {n} min': 'in {h} Std. {n} Min.', 'no live data': 'keine Live-Daten', '{n} min late': '{n} Min. Verspätung', 'on time': 'pünktlich', 'Arrives at {place}': 'Ankunft in {place}', 'Arrived at {place}': 'Angekommen in {place}',
  'No past punctuality for this train yet.': 'Für diesen Zug gibt es noch keine Pünktlichkeitswerte.', 'Past punctuality covers ICE, IC and other long-distance trains only.': 'Pünktlichkeitswerte gibt es nur für ICE, IC und andere Fernzüge.', 'Late {n}% of the time': 'Zu {n} % verspätet', ' at {place}': ' in {place}',
  'How punctual is it usually?': 'Wie pünktlich ist er sonst?', 'At {place}, on {n} days in {month}.': 'In {place}, an {n} Tagen im {month}.', 'At {place}, on {n} days from {from} to {to}.': 'In {place}, an {n} Tagen von {from} bis {to}.', 'On time on {n} days': 'An {n} Tagen pünktlich', '6 min late or more on {n}': 'An {n} mindestens 6 Min. Verspätung', 'Cancelled on {n}': 'An {n} ausgefallen',
  'Usually {typical}. One day in ten, {n} min or more.': 'Meist {typical}. An einem von zehn Tagen {n} Min. oder mehr.', 'These figures are from before the December timetable change. This train may run differently now.': 'Diese Werte stammen von vor dem Fahrplanwechsel im Dezember. Der Zug kann jetzt anders fahren.',
  'Follow': 'Folgen', 'Following': 'Folgt', 'Share': 'Teilen', 'Log': 'Eintragen', 'Guess': 'Tippen',
  'Where do you get off?': 'Wo steigst du aus?', 'Friends see your arrival time, and it keeps updating.': 'Freunde sehen deine Ankunftszeit, immer aktuell.', 'Share the train without a stop': 'Zug ohne Halt teilen',
  "I'm on {name}, arriving at {place} at {time}. Follow along:": 'Ich sitze im {name} und komme um {time} in {place} an. Hier kannst du mitverfolgen:', "I'm on {name}, arriving at {place} at {time} ({n} min late). Follow along:": 'Ich sitze im {name} und komme um {time} in {place} an ({n} Min. Verspätung). Hier kannst du mitverfolgen:',
  'Add to your logbook': 'Ins Logbuch eintragen', 'Got on at': 'Eingestiegen in', 'Got off at': 'Ausgestiegen in', 'Add trip': 'Fahrt eintragen', 'Trip added to your logbook.': 'Fahrt ins Logbuch eingetragen.',
  'Your guess: {what}': 'Dein Tipp: {what}', 'Your friend says {n} min. ': 'Dein Freund tippt auf {n} Min. ', 'The result appears in your logbook after the train reaches {place}.': 'Das Ergebnis steht im Logbuch, sobald der Zug {place} erreicht.', "I think {name} will reach {place} {n} min late. What's your guess?": 'Ich tippe: {name} erreicht {place} mit {n} Min. Verspätung. Was tippst du?', 'Challenge a friend': 'Freund herausfordern', 'This train has arrived, so guessing is closed.': 'Der Zug ist angekommen, Tippen geht nicht mehr.',
  'How late will it reach {place}?': 'Wie spät kommt er in {place} an?', 'Your friend says {n} min. Can you get closer?': 'Dein Freund tippt auf {n} Min. Liegst du näher dran?', '5 less': '5 weniger', '1 less': '1 weniger', '1 more': '1 mehr', '5 more': '5 mehr', '{n} min': '{n} Min.', 'Lock in guess': 'Tipp abgeben',
  'The timetable no longer lists this. Links to a train stop working after its journey. Search for it again.': 'Der Fahrplan kennt das nicht mehr. Links zu einem Zug gelten nur bis zum Ende seiner Fahrt. Suche ihn noch einmal.', 'This is not loading right now. It will retry in a minute.': 'Das lädt gerade nicht. In einer Minute kommt der nächste Versuch.',
  // Nearby
  "What's that train?": 'Welcher Zug ist das?', 'See which train is about to pass you.': 'Sieh, welcher Zug gleich an dir vorbeifährt.', 'Use my location': 'Meinen Standort nutzen', 'Your exact location stays on this device. The map area around it is sent to the map and train services.': 'Dein genauer Standort bleibt auf diesem Gerät. Der Kartenausschnitt darum geht an die Karten- und Zugdienste.',
  'now': 'jetzt', 'in about {n} min': 'in etwa {n} Min.', 'Probably {name}': 'Wohl {name}', 'Nothing passing soon': 'Bald kommt keiner vorbei', 'to {place}, about {away} away {when}': 'nach {place}, etwa {away} entfernt, {when}', 'No train is due within 1.5 km of you before its next stop.': 'Vor dem nächsten Halt kommt kein Zug näher als 1,5 km an dich heran.', 'Passing after that': 'Danach', 'about {away} away {when}': 'etwa {away} entfernt, {when}', 'Near you': 'In deiner Nähe', 'about {away} away now': 'gerade etwa {away} entfernt', 'No trains within 25 km right now.': 'Gerade keine Züge im Umkreis von 25 km.', 'A best guess. Positions are estimated from stop times, so a train can pass a few minutes earlier or later.': 'Eine Schätzung. Positionen kommen aus den Haltezeiten, ein Zug kann also einige Minuten früher oder später vorbeifahren.',
  'Passing {town}, by the water: {water}': 'Vorbei an {town}, am Wasser: {water}', 'Passing {town}': 'Vorbei an {town}', 'By the water: {water}': 'Am Wasser: {water}',
  // Connections
  'Safe': 'Sicher', 'Tight': 'Knapp', 'Missed': 'Verpasst', 'Will you make it?': 'Schaffst du den Anschluss?', 'Check the time you have to change trains.': 'Prüfe, wie viel Zeit du zum Umsteigen hast.', 'Find your first train': 'Ersten Zug suchen', 'You can also tap it on the map.': 'Du kannst ihn auch auf der Karte antippen.', 'Your saved trains': 'Deine gemerkten Züge', 'Checked today': 'Heute geprüft', '{a} to {b}': '{a} nach {b}', '{a} then {b}': '{a}, dann {b}', 'Check': 'Prüfen', 'Where do you change?': 'Wo steigst du um?', 'From {name}': 'Aus {name}', 'This train has no more stops today.': 'Dieser Zug hält heute nicht mehr.', 'Which train next?': 'Welcher Zug danach?', 'You reach {place} at {time}': 'Du bist um {time} in {place}', 'No trains found after you arrive.': 'Keine Züge nach deiner Ankunft gefunden.', 'These two trains no longer meet here.': 'Diese beiden Züge treffen sich hier nicht mehr.', ' or ': ' oder ',
  'arrives': 'kommt an', 'leaves': 'fährt ab', 'Connection cancelled': 'Anschluss fällt aus', '{n} min too late': '{n} Min. zu spät', '{n} min to change': '{n} Min. zum Umsteigen', 'Other trains': 'Andere Züge', '{trains} at {place}: {word}, {n} min to change.': '{trains} in {place}: {word}, {n} Min. zum Umsteigen.', 'No live data for {names}, so this uses the timetable. ': 'Keine Live-Daten für {names}, daher gilt der Fahrplan. ', 'Under {n} minutes counts as tight. Large stations can take longer.': 'Unter {n} Minuten gilt als knapp. In großen Bahnhöfen kann es länger dauern.',
  // Disruptions
  'Berlin and Brandenburg': 'Berlin und Brandenburg', 'North': 'Norden', 'Lower Saxony': 'Niedersachsen', 'Rhine and Ruhr': 'Rhein und Ruhr', 'Hesse and Rhine-Main': 'Hessen und Rhein-Main', 'Saxony and Thuringia': 'Sachsen und Thüringen', 'Baden-Württemberg': 'Baden-Württemberg', 'Bavaria': 'Bayern',
  'Heavy': 'Stark', 'Some': 'Etwas', 'Normal': 'Normal', '{n} disruption': '{n} Störung', '{n} disruptions': '{n} Störungen', 'Running smoothly': 'Alles läuft', '{n} long-distance train 20 min late or more': '{n} Fernzug mindestens 20 Min. verspätet', '{n} long-distance trains 20 min late or more': '{n} Fernzüge mindestens 20 Min. verspätet', '{n} cancelled at big stations': '{n} Ausfälle an großen Bahnhöfen', 'Checking the big stations…': 'Große Bahnhöfe werden geprüft…', 'No major problems found right now.': 'Gerade keine größeren Probleme gefunden.', 'Heavy disruption: ': 'Starke Störungen: ', 'The big stations are not answering right now. Trying again soon.': 'Die großen Bahnhöfe antworten gerade nicht. Gleich neuer Versuch.', 'By region': 'Nach Region', '{n} cancelled': '{n} ausgefallen', '{n} very late': '{n} sehr spät', '{n} platform change': '{n} Gleiswechsel', '{n} platform changes': '{n} Gleiswechsel', 'no problems': 'keine Probleme', 'Very late now': 'Gerade sehr spät', 'Changed platforms': 'Geänderte Gleise', '{time} from {a} to {b}': '{time} ab {a} nach {b}', 'And {n} more.': 'Und {n} weitere.', 'Checked {time}, covering the next departures at {n} big stations.': 'Stand {time}, für die nächsten Abfahrten an {n} großen Bahnhöfen.', ' {n} station did not answer.': ' {n} Bahnhof hat nicht geantwortet.', ' {n} stations did not answer.': ' {n} Bahnhöfe haben nicht geantwortet.', ' Smaller stations are not included.': ' Kleinere Bahnhöfe sind nicht dabei.',
  // Logbook
  'You said {n} min. Result after {time}.': 'Dein Tipp: {n} Min. Ergebnis nach {time}.', 'You said {n} min. There was no live data to check it.': 'Dein Tipp: {n} Min. Zum Prüfen gab es keine Live-Daten.', 'You said {n} min, it was {actual}.': 'Dein Tipp: {n} Min., es waren {actual}.', ' You beat your friend.': ' Du warst näher dran als dein Freund.', ' Your friend was closer.': ' Dein Freund war näher dran.', ' A draw with your friend.': ' Unentschieden mit deinem Freund.', 'Trips you have taken, kept on this device.': 'Deine Fahrten, nur auf diesem Gerät.', 'km travelled': 'km gefahren', 'trip': 'Fahrt', 'trips': 'Fahrten', 'stations': 'Bahnhöfe', 'min lost to delays': 'Min. durch Verspätung verloren', 'Open the train you are on and choose Log to add your first trip.': 'Öffne den Zug, in dem du sitzt, und wähle Eintragen für deine erste Fahrt.', 'Remove {what}': '{what} entfernen', 'Delay guesses: {n} points': 'Verspätungstipps: {n} Punkte', 'Delay guesses': 'Verspätungstipps', 'Open a train and choose Guess to bet on its delay. Spot on is 10 points, within 2 minutes is 6, within 5 is 3.': 'Öffne einen Zug und wähle Tippen, um seine Verspätung zu schätzen. Genau richtig gibt 10 Punkte, bis 2 Minuten daneben 6, bis 5 Minuten 3.', '{n} points': '{n} Punkte', 'Remove guess for {name}': 'Tipp für {name} entfernen',
  // Station, search, sharing
  'No trains found for the next few hours.': 'Keine Züge in den nächsten Stunden gefunden.', 'Link copied': 'Link kopiert', 'Could not share. Copy the link from the address bar.': 'Teilen ging nicht. Kopiere den Link aus der Adresszeile.', 'Station search is not working right now.': 'Die Bahnhofssuche geht gerade nicht.', 'Nothing found. Regional trains appear in search once you zoom in on their area.': 'Nichts gefunden. Regionalzüge erscheinen in der Suche, sobald du an ihre Gegend heranzoomst.', 'Searching…': 'Sucht…',
};

/** The text in the chosen language, with {gaps} filled in. */
export function say(text: string, gaps: Record<string, string | number> = {}): string {
  return ((LANG === 'de' && DE[text]) || text).replace(/\{(\w+)\}/g, (whole, key: string) => (key in gaps ? String(gaps[key]) : whole));
}

export function setLang(lang: Lang) {
  try { localStorage.setItem('lang', lang); } catch { /* the choice lasts for this visit only */ }
  location.reload();
}
