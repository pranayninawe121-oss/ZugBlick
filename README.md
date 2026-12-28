# Zugblick

A live map of passenger trains in Germany: where they are, how late they are, where they stop, and what leaves a station next.

Zugblick is independent and has no connection to Deutsche Bahn. The idea comes from [TrainRadar](https://github.com/CodeSarthak/trainradar) for India. The code here was written from scratch and uses none of TrainRadar's code, artwork or data.

## What you can do

- **Ride along** behind a train in 3D, with the towns and water you pass. Tap the map or press Escape to leave.
- **Share your arrival.** Friends open the link and see when you reach your stop, kept up to date.
- **Check a connection.** Pick two trains and see if the change is safe, tight or missed.
- **What's that train?** Uses your location to say which train is about to pass.
- **Past punctuality.** See how often a long-distance train was late at a stop.
- **Logbook and guesses.** Collect trips, and guess delays against friends. Kept on your device only.
- **Disruptions.** Cancellations, big delays and platform changes at eight big stations, with a count on the tab.
- **Map types:** simple, satellite, railway lines, terrain and streets.
- **3D:** tilts any map type, with real hills and buildings.
- **Day and night** follow the sun, or fix one with the button at the top.
- **Drag the train** on the route slider to see where it will be later.
- **Tap a delay group** to hide or show those trains.
- **Save** stations and long-distance trains with the star. They stay in your browser.
- **Pull the panel** up or down on a phone. Add the site to your Home Screen to open it like an app.

## Run it

You need Node.js 22.18 or later. There is no account, API key or database.

```sh
npm install
npm run dev
```

Open the address it prints.

## Put it online

1. Create a **public** GitHub repository with a `main` branch.
2. In **Settings > Pages**, set the source to **GitHub Actions**.
3. Push this folder. The site publishes itself on every push to `main`.

The published About page links to your repository for source code and contact.

## Rules for the live data

Trains come from [Transitous](https://transitous.org/api/), which volunteers run. Its policy says:

- The project must be non-commercial and its source code public.
- The site must link to the [data sources](https://transitous.org/sources/) and give a way to contact you. Keep the map credit and the About page.
- Ask them first if you expect many users.

They can stop serving any app at any time. The app loads trains once a minute, only while the page is visible, and never requests buses.

## Map types

| Type | Source | Terms |
| --- | --- | --- |
| Simple, Streets | [OpenFreeMap](https://openfreemap.org/) | Free, with credit |
| Satellite | [Sentinel-2 cloudless 2024](https://s2maps.eu) by EOX | CC BY-NC-SA 4.0, non-commercial |
| Railway | [OpenRailwayMap](https://www.openrailwaymap.org/) | CC-BY-SA 2.0, small free public sites only |
| Terrain | [Mapterhorn](https://mapterhorn.com/) | Free, with credit |

The credits appear on the map by themselves. Keep them. Satellite photos show about 10 metres per pixel, so they blur close up.

## Past punctuality

`public/history.json` holds how late each long-distance train was at each stop over the last three months. The **Update punctuality history** workflow rebuilds it on the 5th of every month from the open [Deutsche Bahn Data archive](https://huggingface.co/datasets/piebro/deutsche-bahn-data) (CC BY 4.0, Deutsche Bahn). Nothing is collected from Transitous. To run it by hand, open the Actions tab and choose **Run workflow**. Without the file, the app simply leaves this section out.

## What to know about accuracy

- Positions are estimated from the latest stop times, assuming even speed between stops. They are not GPS.
- A train's body shows its kind: white for long distance, red for regional, yellow for S-Bahn. Its outline shows the delay: orange from 6 minutes, red from 20.
- Trains with a grey outline have no live data. They are shown where the timetable puts them.
- Up to 5 minutes counts as on time, as in DB's own punctuality figures.
- Trains from all operators are included. The train panel names the operator.
- Germany-wide view shows long-distance trains. Regional trains appear from zoom 7 and S-Bahn from 8.5.
- Links to a train work only around the day it runs.

## Find your way around

| File | Purpose |
| --- | --- |
| `src/model.ts` | Positions, delays, merging duplicates, tidying names |
| `src/api.ts` | The four Transitous requests |
| `src/map.ts` | Map colours and how trains are drawn |
| `src/main.ts` | Panel, search, buttons and refresh |
| `src/extras.ts` | Connections, passing trains, logbook, guesses, sunrise |
| `src/history.ts`, `scripts/history.py` | Past punctuality |
| `src/disruptions.ts` | The big stations and how badly each is doing |
| `src/coaches.ts` | Shapes of the solid trains in the 3D view |
| `src/solid.ts` | Draws them, each on one smooth slope |
| `src/rails.ts`, `src/rails.worker.ts` | Leads trains back to the main line where the data puts them on S-Bahn tracks |
| `src/words.ts` | German wording. English is written in the code. A test checks that nothing is missing |
| `src/saved.ts`, `src/sw.js` | Opening the app and showing the last data without a signal |
| `src/train.ts` | The logo |
| `src/flaps.ts` | The flipping departure times |
| `src/style.css` | Look and layout |

`npm test` checks the logic. `npm run build && npm run test:browser` runs the site in Chrome against a stand-in service. Set `CHROME` if Chrome is not at `/usr/bin/google-chrome`.

To rename the app, change the one line in `src/name.ts`.

## Licences

Code: [MIT](LICENSE). Live data: see [Transitous sources](https://transitous.org/sources/). Map: [OpenFreeMap](https://openfreemap.org/), © OpenStreetMap contributors. Outline: Natural Earth (public domain). Fonts and map library: `public/licences.txt`.
