// A stand-in for the Wikidata query service, for the offline e2e import: it answers the importer's two crosswalk
// queries with the birthplaces of some players in the test fixtures, so Born and Raised has players to place.
// Usage: node e2e/wikidata-fixtures.mjs <port>. serve.sh starts it for the import and stops it after.
import { createServer } from 'node:http';

// Basketball-Reference id, birthplace, country and point (longitude latitude), roughly as Wikidata has them. Two are
// born outside the fifty states (St. Croix and Melbourne), which the game must leave out.
const BIRTHPLACES = [
  ['abdulka01', 'New York City', 'United States of America', -74.006, 40.7128],
  ['malonmo01', 'Petersburg', 'United States of America', -77.4019, 37.2279],
  ['paytoga01', 'Oakland', 'United States of America', -122.2711, 37.8044],
  ['onealsh01', 'Newark', 'United States of America', -74.1724, 40.7357],
  ['garneke01', 'Greenville', 'United States of America', -82.394, 34.8526],
  ['iversal01', 'Hampton', 'United States of America', -76.3452, 37.0299],
  ['bryanko01', 'Philadelphia', 'United States of America', -75.1652, 39.9526],
  ['duncati01', 'Christiansted', 'United States Virgin Islands', -64.7035, 17.7466],
  ['mcgratr01', 'Bartow', 'United States of America', -81.8431, 27.8964],
  ['jamesle01', 'Akron', 'United States of America', -81.5185, 41.0814],
  ['howardw01', 'Atlanta', 'United States of America', -84.388, 33.749],
  ['paulch01', 'Winston-Salem', 'United States of America', -80.2442, 36.0999],
  ['duranke01', 'Washington, D.C.', 'United States of America', -77.0369, 38.9072],
  ['rosede01', 'Chicago', 'United States of America', -87.6298, 41.8781],
  ['curryst01', 'Akron', 'United States of America', -81.5185, 41.0814],
  ['hardeja01', 'Los Angeles', 'United States of America', -118.2437, 34.0522],
  ['irvinky01', 'Melbourne', 'Australia', 144.9631, -37.8136],
  ['bookede01', 'Grand Rapids', 'United States of America', -85.6681, 42.9634],
  ['tatumja01', 'St. Louis', 'United States of America', -90.1994, 38.627],
  ['foxde01', 'New Orleans', 'United States of America', -90.0715, 29.9511],
  ['willizi01', 'Salisbury', 'United States of America', -80.4742, 35.6709],
  ['halibty01', 'Oshkosh', 'United States of America', -88.5426, 44.0247],
  ['cunnica01', 'Arlington', 'United States of America', -97.1081, 32.7357],
  ['banchpa01', 'Seattle', 'United States of America', -122.3321, 47.6062],
  ['flaggco01', 'Newport', 'United States of America', -69.2739, 44.8353],
  ['iguodan01', 'Springfield', 'United States of America', -89.6501, 39.7817],
];

const placeId = (i) => `http://www.wikidata.org/entity/Qfixture${i}`;
const cell = (value) => ({ type: 'literal', value });

function answer(query) {
  if (query.includes('placeLabel')) {
    return BIRTHPLACES.map(([, place, country], i) => ({ place: cell(placeId(i)), placeLabel: cell(place), countryLabel: cell(country) }));
  }
  return BIRTHPLACES.map(([bref, , , lon, lat], i) => ({
    bref: cell(`${bref[0]}/${bref}`),
    place: cell(placeId(i)),
    coord: cell(`Point(${lon} ${lat})`),
  }));
}

const port = Number(process.argv[2] ?? 5181);
createServer((req, res) => {
  const query = new URL(req.url ?? '/', 'http://localhost').searchParams.get('query') ?? '';
  res.writeHead(200, { 'content-type': 'application/sparql-results+json' });
  res.end(JSON.stringify({ results: { bindings: answer(query) } }));
}).listen(port, '127.0.0.1');
