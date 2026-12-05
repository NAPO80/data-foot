'use strict';
// Table d'alias : nom canonique (celui de football-data.co.uk) -> variantes d'autres sources
// (openfootball, football-data.org, ClubElo). Les mots parasites (FC, AC, ...) sont déjà ignorés par key().
const ALIASES = {
  // Angleterre
  'Bolton': ['Bolton Wanderers'], 'Lincoln': ['Lincoln City'],
  'Man City': ['Manchester City'], 'Man United': ['Manchester United', 'Manchester Utd'],
  'Tottenham': ['Tottenham Hotspur', 'Spurs'], 'Newcastle': ['Newcastle United'],
  'Wolves': ['Wolverhampton Wanderers', 'Wolverhampton'], "Nott'm Forest": ['Nottingham Forest', 'Nottm Forest', 'Forest'],
  'West Ham': ['West Ham United'], 'Brighton': ['Brighton & Hove Albion', 'Brighton and Hove Albion'],
  'Leeds': ['Leeds United'], 'Leicester': ['Leicester City'], 'Sheffield United': ['Sheffield Utd'],
  'Sheffield Weds': ['Sheffield Wednesday'], 'West Brom': ['West Bromwich Albion'], 'Norwich': ['Norwich City'],
  'Ipswich': ['Ipswich Town'], 'Luton': ['Luton Town'], 'Birmingham': ['Birmingham City'], 'Cardiff': ['Cardiff City'],
  'Swansea': ['Swansea City'], 'Stoke': ['Stoke City'], 'Hull': ['Hull City'], 'Coventry': ['Coventry City'],
  'Derby': ['Derby County'], 'QPR': ['Queens Park Rangers'], 'Preston': ['Preston North End'],
  'Blackburn': ['Blackburn Rovers'], 'Huddersfield': ['Huddersfield Town'], 'Charlton': ['Charlton Athletic'],
  'Oxford': ['Oxford United'], 'Plymouth': ['Plymouth Argyle'],
  // Espagne
  'Ath Madrid': ['Atlético Madrid', 'Club Atlético de Madrid', 'Atletico Madrid', 'Atletico'],
  'Ath Bilbao': ['Athletic Club', 'Athletic Bilbao', 'Athletic'], 'Betis': ['Real Betis', 'Real Betis Balompié'],
  'Sociedad': ['Real Sociedad', 'Real Sociedad de Fútbol'], 'Vallecano': ['Rayo Vallecano'],
  'Celta': ['Celta Vigo', 'RC Celta de Vigo', 'Celta de Vigo'], 'Espanol': ['Espanyol', 'RCD Espanyol de Barcelona'],
  'Alaves': ['Deportivo Alavés'], 'Leganes': ['CD Leganés'], 'Valladolid': ['Real Valladolid'],
  'La Coruna': ['Deportivo La Coruña', 'Deportivo'], 'Sp Gijon': ['Sporting Gijón', 'Real Sporting'],
  'Oviedo': ['Real Oviedo'], 'Sociedad B': ['Real Sociedad II', 'Real Sociedad B'], 'Celta B': ['RC Celta Fortuna', 'Celta Fortuna', 'Celta Vigo B'], 'Almeria': ['UD Almería', 'Almería'], 'Cadiz': ['Cádiz CF', 'Cádiz'],
  'Zaragoza': ['Real Zaragoza'], 'Santander': ['Racing Santander', 'Real Racing Club de Santander'],
  // Italie
  'Inter': ['Internazionale', 'FC Internazionale Milano', 'Inter Milan'], 'Milan': ['AC Milan'],
  'Verona': ['Hellas Verona'], 'Sampdoria': ['UC Sampdoria'], 'Parma': ['Parma Calcio 1913'],
  // Allemagne
  'Cottbus': ['Energie Cottbus', 'FC Energie Cottbus'], 'Braunschweig': ['Eintracht Braunschweig', 'TSV Eintracht Braunschweig'],
  'Dresden': ['Dynamo Dresden', 'SG Dynamo Dresden'], 'Bielefeld': ['Arminia Bielefeld', 'DSC Arminia Bielefeld'],
  'Bayern Munich': ['FC Bayern München', 'Bayern München', 'Bayern Munchen', 'Bayern', 'FC Bayern Munich'],
  'Dortmund': ['Borussia Dortmund'], 'Leverkusen': ['Bayer 04 Leverkusen', 'Bayer Leverkusen'],
  'RB Leipzig': ['RasenBallsport Leipzig', 'Leipzig'],
  "M'gladbach": ['Borussia Mönchengladbach', 'Borussia Monchengladbach', 'Gladbach', 'Mönchengladbach'],
  'Ein Frankfurt': ['Eintracht Frankfurt', 'Frankfurt'], 'Stuttgart': ['VfB Stuttgart'],
  'Hoffenheim': ['TSG 1899 Hoffenheim', 'TSG Hoffenheim'], 'Mainz': ['1. FSV Mainz 05', 'Mainz 05'],
  'Heidenheim': ['1. FC Heidenheim 1846', 'FC Heidenheim'], 'Bochum': ['VfL Bochum 1848'],
  'St Pauli': ['FC St. Pauli', 'St. Pauli'], 'FC Koln': ['1. FC Köln', 'FC Köln', 'Köln', 'Koeln', 'Cologne'],
  'Hamburg': ['Hamburger SV'], 'Hertha': ['Hertha BSC', 'Hertha Berlin'], 'Darmstadt': ['SV Darmstadt 98'],
  'Fortuna Dusseldorf': ['Fortuna Düsseldorf'], 'Nurnberg': ['1. FC Nürnberg'], 'Karlsruhe': ['Karlsruher SC'],
  'Greuther Furth': ['SpVgg Greuther Fürth'], 'Munster': ['Preußen Münster'], 'Union Berlin': ['1. FC Union Berlin'],
  // France
  'Laval': ['Stade Laval', 'Stade Lavallois'], 'Dijon': ['Dijon FCO'], 'Nancy': ['AS Nancy Lorraine', 'AS Nancy-Lorraine'], 'Rodez': ['Rodez Aveyron', 'Rodez AF'],
  'Paris SG': ['Paris Saint-Germain', 'Paris Saint Germain', 'PSG'], 'Marseille': ['Olympique de Marseille', 'Olympique Marseille'],
  'Lyon': ['Olympique Lyonnais'], 'Lille': ['LOSC Lille', 'Lille OSC'], 'Rennes': ['Stade Rennais', 'Stade Rennais FC'],
  'Strasbourg': ['RC Strasbourg Alsace', 'RC Strasbourg'], 'Reims': ['Stade de Reims'],
  'Brest': ['Stade Brestois 29', 'Stade Brestois'], 'St Etienne': ['AS Saint-Étienne', 'Saint-Étienne', 'Saint Etienne'],
  'Clermont': ['Clermont Foot 63'], 'Troyes': ['ESTAC Troyes'], 'Montpellier': ['Montpellier HSC'], 'Angers': ['Angers SCO'], 'Auxerre': ['AJ Auxerre'],
  // Portugal (football-data.co.uk / ESPN)
  'Sp Braga': ['Sporting Braga', 'SC Braga', 'Braga'], 'Guimaraes': ['Vitória SC', 'Vitória de Guimarães', 'Vitoria Guimaraes', 'Vitória Guimarães'],
  'Estrela': ['Estrela da Amadora', 'CF Estrela da Amadora'], 'Nacional': ['CD Nacional', 'C.D. Nacional', 'Nacional da Madeira'], 'Famalicao': ['FC Famalicão', 'Famalicão'],
  'Santa Clara': ['CD Santa Clara'], 'Alverca': ['FC Alverca'], 'AVS': ['AVS Futebol SAD'], 'Tondela': ['CD Tondela'],
  // Pays-Bas
  'AZ Alkmaar': ['AZ'], 'Waalwijk': ['RKC Waalwijk'], 'Zwolle': ['PEC Zwolle'], 'Heracles': ['Heracles Almelo'], 'For Sittard': ['Fortuna Sittard'],
  'Nijmegen': ['NEC Nijmegen', 'NEC'], 'Utrecht': ['FC Utrecht'], 'Heerenveen': ['SC Heerenveen'], 'Groningen': ['FC Groningen'], 'Volendam': ['FC Volendam'],
  'Go Ahead Eagles': ['Go Ahead Eagles Deventer'], 'Den Haag': ['ADO Den Haag'],
  // Belgique
  'Antwerp': ['Royal Antwerp', 'Royal Antwerp FC'], 'Genk': ['KRC Genk', 'Racing Genk'], 'Gent': ['KAA Gent'], 'Anderlecht': ['RSC Anderlecht'],
  'Standard': ['Standard Liège', 'Standard Liege'], 'St Truiden': ['Sint-Truidense', 'Sint-Truiden', 'STVV', 'Sint-Truidense VV'], 'Mechelen': ['KV Mechelen'],
  'Charleroi': ['Sporting Charleroi', 'Royal Charleroi'], 'Cercle Brugge': ['Cercle Brugge KSV'], 'Oud-Heverlee Leuven': ['OH Leuven', 'Leuven'],
  'Kortrijk': ['KV Kortrijk'], 'Dender': ['FCV Dender', 'FCV Dender EH'], 'Waregem': ['Zulte Waregem', 'SV Zulte Waregem'], 'Oostende': ['KV Oostende'],
  'Beerschot VA': ['Beerschot'], 'Eupen': ['KAS Eupen'], 'Westerlo': ['KVC Westerlo'], 'Beveren': ['Waasland-Beveren', 'SK Beveren'],
  // Turquie (ı non décomposable : on liste l'orthographe d'ESPN)
  'Fenerbahce': ['Fenerbahçe'], 'Buyuksehyr': ['İstanbul Başakşehir', 'Istanbul Basaksehir', 'Basaksehir', 'Başakşehir'], 'Goztep': ['Göztepe'],
  'Kasimpasa': ['Kasımpaşa'], 'Rizespor': ['Çaykur Rizespor', 'Caykur Rizespor'], 'Gaziantep': ['Gaziantep FK'], 'Eyupspor': ['Eyüpspor'],
  'Genclerbirligi': ['Gençlerbirliği'], 'Amedspor': ['Amed SFK', 'Amed'], 'Erzurumspor': ['Erzurum BB', 'Erzurumspor FK'], 'Karagumruk': ['Fatih Karagümrük', 'Fatih Karagumruk'], 'Bodrum': ['Bodrum FK'],
  // Écosse
  'Dundee': ['Dundee FC'], 'St Mirren': ['St. Mirren'], 'St Johnstone': ['St. Johnstone'],
  // Europe (Ligue des champions / Europa / Conference)
  'Sporting CP': ['Sp Lisbon', 'Sporting Clube de Portugal', 'Sporting Lisbon', 'Sporting'], 'Benfica': ['SL Benfica', 'Sport Lisboa e Benfica'], 'Porto': ['FC Porto'],
  'Ajax': ['AFC Ajax', 'Ajax Amsterdam'], 'PSV': ['PSV Eindhoven'], 'Club Brugge': ['Club Brugge KV', 'Brugge'],
  'Slavia Praha': ['SK Slavia Praha', 'Slavia Prague'], 'Olympiakos': ['PAE Olympiakos SFP', 'Olympiacos', 'Olympiacos FC'],
  'Bodo/Glimt': ['FK Bodø/Glimt', 'Bodø/Glimt', 'Bodo Glimt'], 'Union SG': ['Royale Union Saint-Gilloise', 'Union Saint-Gilloise', 'Union St.-Gilloise', 'St. Gilloise', 'St Gilloise'],
  'Copenhagen': ['FC København', 'F.C. København', 'Kobenhavn'], 'Pafos': ['Paphos FC', 'Paphos'], 'Kairat': ['FK Kairat', 'Kairat Almaty'],
  'Qarabag': ['Qarabağ FK', 'Qarabağ', 'Qarabağ Ağdam FK'], 'Shakhtar': ['Shakhtar Donetsk', 'Shakhtar Donetsk'],
  'Feyenoord': ['Feyenoord Rotterdam'], 'Atalanta': ['Atalanta BC'], 'Besiktas': ['Beşiktaş', 'Besiktas JK'], 'Salzburg': ['RB Salzburg', 'Red Bull Salzburg'],
  'Sparta Praha': ['Sparta Prague'], 'Twente': ['FC Twente'], 'Sturm Graz': ['SK Sturm Graz'], 'Hearts': ['Heart of Midlothian'],
  'Dinamo Zagreb': ['GNK Dinamo Zagreb'], 'Red Star': ['Crvena Zvezda', 'Red Star Belgrade'],
};

const STOP = new Set(['fc', 'afc', 'cf', 'cfc', 'sc', 'ac', 'acf', 'as', 'ssc', 'ss', 'fk', 'sk', 'bk', 'club', 'ud', 'cd', 'rcd',
  'sd', 'ca', 'us', 'ogc', 'rc', 'uc', 'bc', 'calcio', 'fsv', 'tsg', 'bv', 'vfl', 'vfb', 'sv', 'ssd', 'de', 'the']);

function strip(name) { return String(name || '').replace(/\s*\([A-Za-z]{2,4}\)\s*$/, '').trim(); }

function key(name) {
  const k = strip(name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
    .filter(t => t && !STOP.has(t) && !/^\d+$/.test(t)).join(' ');
  return k || String(name).toLowerCase();
}

const MAP = new Map();
for (const [canon, variants] of Object.entries(ALIASES)) {
  MAP.set(key(canon), canon);
  for (const v of variants) MAP.set(key(v), canon);
}

// Nom canonique d'une équipe (ou nom nettoyé si inconnu).
function canon(name) {
  const s = strip(name);
  const hit = MAP.get(key(s));
  if (hit) return hit;
  // Nom inconnu : on retire seulement les préfixes/suffixes génériques pour l'affichage.
  return s.replace(/^(FC|AFC|AC|AS|SSC|SK|FK|1\. FC)\s+/i, '').replace(/\s+(FC|CF|AFC|SC)$/i, '') || s;
}
// Clé de rapprochement entre sources.
const teamKey = name => key(canon(name));

module.exports = { canon, teamKey, key, ALIASES };
