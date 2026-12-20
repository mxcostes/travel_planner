// The city each common airport serves, by its three-letter code, for reading
// places written the way airlines write them: "JAX", "Newark, NJ/New York, US
// (EWR)". One that isn't here is read from its words instead.

const BY_COUNTRY = {
    USA: `ATL Atlanta|AUS Austin|BNA Nashville|BOS Boston|BWI Baltimore|CHS Charleston|CLE Cleveland|CLT Charlotte|CMH Columbus
        |CVG Cincinnati|DCA Washington|IAD Washington|DEN Denver|DFW Dallas|DAL Dallas|DTW Detroit|EWR New York|JFK New York|LGA New York
        |FLL Fort Lauderdale|HNL Honolulu|IAH Houston|HOU Houston|IND Indianapolis|JAX Jacksonville|KOA Kailua-Kona|LAS Las Vegas
        |LAX Los Angeles|LIH Lihue|MCI Kansas City|MCO Orlando|MDW Chicago|ORD Chicago|MEM Memphis|MIA Miami|MKE Milwaukee
        |MSP Minneapolis|MSY New Orleans|OAK Oakland|OGG Kahului|OKC Oklahoma City|OMA Omaha|PBI West Palm Beach|PDX Portland
        |PHL Philadelphia|PHX Phoenix|PIT Pittsburgh|PVD Providence|PWM Portland|RDU Raleigh|RIC Richmond|RSW Fort Myers|SAN San Diego
        |SAT San Antonio|SAV Savannah|SEA Seattle|SFO San Francisco|SJC San Jose|SLC Salt Lake City|SMF Sacramento|SNA Santa Ana
        |SRQ Sarasota|STL St. Louis|TPA Tampa|TUS Tucson|VRB Vero Beach|ANC Anchorage|ABQ Albuquerque|BDL Hartford|BUF Buffalo
        |BTV Burlington|EYW Key West|GSP Greenville|JAC Jackson|MYR Myrtle Beach|ORF Norfolk|RNO Reno|SDF Louisville|SYR Syracuse|ROC Rochester`,
    Canada: 'YYZ Toronto|YTZ Toronto|YVR Vancouver|YUL Montreal|YYC Calgary|YEG Edmonton|YOW Ottawa|YHZ Halifax|YQB Quebec City|YWG Winnipeg|YYJ Victoria',
    Mexico: 'MEX Mexico City|CUN Cancun|GDL Guadalajara|PVR Puerto Vallarta|SJD San Jose del Cabo|OAX Oaxaca|MID Merida|MTY Monterrey',
    UK: 'LHR London|LGW London|STN London|LTN London|LCY London|MAN Manchester|EDI Edinburgh|GLA Glasgow|BHX Birmingham|BRS Bristol|LPL Liverpool|BFS Belfast|INV Inverness',
    Ireland: 'DUB Dublin|SNN Shannon|ORK Cork',
    France: 'CDG Paris|ORY Paris|NCE Nice|LYS Lyon|MRS Marseille|TLS Toulouse|BOD Bordeaux|NTE Nantes',
    Spain: 'MAD Madrid|BCN Barcelona|AGP Malaga|SVQ Seville|VLC Valencia|PMI Palma|IBZ Ibiza|BIO Bilbao|TFS Tenerife|TFN Tenerife',
    Portugal: 'LIS Lisbon|OPO Porto|FAO Faro|FNC Funchal|PDL Ponta Delgada',
    Italy: 'FCO Rome|CIA Rome|MXP Milan|LIN Milan|VCE Venice|FLR Florence|PSA Pisa|NAP Naples|BLQ Bologna|CTA Catania|PMO Palermo|BRI Bari|TRN Turin|VRN Verona',
    Germany: 'FRA Frankfurt|MUC Munich|BER Berlin|HAM Hamburg|DUS Dusseldorf|CGN Cologne|STR Stuttgart',
    Netherlands: 'AMS Amsterdam', Belgium: 'BRU Brussels', Switzerland: 'ZRH Zurich|GVA Geneva', Austria: 'VIE Vienna|SZG Salzburg|INN Innsbruck',
    Denmark: 'CPH Copenhagen', Sweden: 'ARN Stockholm|GOT Gothenburg', Norway: 'OSL Oslo|BGO Bergen|TOS Tromso', Finland: 'HEL Helsinki', Iceland: 'KEF Reykjavik',
    'Czech Republic': 'PRG Prague', Poland: 'WAW Warsaw|KRK Krakow', Hungary: 'BUD Budapest', Romania: 'OTP Bucharest', Croatia: 'DBV Dubrovnik|SPU Split|ZAG Zagreb',
    Greece: 'ATH Athens|JTR Santorini|JMK Mykonos|HER Heraklion|SKG Thessaloniki', Turkey: 'IST Istanbul|SAW Istanbul|AYT Antalya',
    Egypt: 'CAI Cairo', Morocco: 'RAK Marrakech|CMN Casablanca', 'South Africa': 'JNB Johannesburg|CPT Cape Town', Kenya: 'NBO Nairobi',
    UAE: 'DXB Dubai|AUH Abu Dhabi', Qatar: 'DOH Doha', Israel: 'TLV Tel Aviv', India: 'DEL Delhi|BOM Mumbai|BLR Bengaluru|GOI Goa',
    Japan: 'HND Tokyo|NRT Tokyo|KIX Osaka|ITM Osaka|CTS Sapporo|FUK Fukuoka|OKA Naha', 'South Korea': 'ICN Seoul|GMP Seoul|CJU Jeju',
    China: 'PEK Beijing|PKX Beijing|PVG Shanghai|SHA Shanghai', 'Hong Kong': 'HKG Hong Kong', Taiwan: 'TPE Taipei', Singapore: 'SIN Singapore',
    Thailand: 'BKK Bangkok|DMK Bangkok|HKT Phuket|CNX Chiang Mai', Vietnam: 'HAN Hanoi|SGN Ho Chi Minh City|DAD Da Nang',
    Indonesia: 'DPS Denpasar|CGK Jakarta', Malaysia: 'KUL Kuala Lumpur', Philippines: 'MNL Manila|CEB Cebu',
    Australia: 'SYD Sydney|MEL Melbourne|BNE Brisbane|PER Perth|ADL Adelaide|CNS Cairns', 'New Zealand': 'AKL Auckland|WLG Wellington|CHC Christchurch|ZQN Queenstown',
    Brazil: 'GRU Sao Paulo|GIG Rio de Janeiro', Argentina: 'EZE Buenos Aires|AEP Buenos Aires|FTE El Calafate|USH Ushuaia', Chile: 'SCL Santiago',
    Peru: 'LIM Lima|CUZ Cusco', Colombia: 'BOG Bogota|MDE Medellin|CTG Cartagena', Ecuador: 'UIO Quito', 'Costa Rica': 'SJO San Jose|LIR Liberia',
    Panama: 'PTY Panama City', 'Puerto Rico': 'SJU San Juan', Bahamas: 'NAS Nassau', Aruba: 'AUA Oranjestad', Jamaica: 'MBJ Montego Bay|KIN Kingston',
    'Dominican Republic': 'PUJ Punta Cana|SDQ Santo Domingo'
};

const AIRPORTS = new Map();
for (const [country, list] of Object.entries(BY_COUNTRY)) {
    for (const entry of list.split('|')) {
        const text = entry.trim();
        AIRPORTS.set(text.slice(0, 3), { city: text.slice(4), country });
    }
}

// "(EWR)", "(JAX - Jacksonville Intl)", or a place that is only the code.
const IN_BRACKETS = /\(([A-Z]{3})\b[^)]*\)/;
const ALONE = /^\s*([A-Z]{3})(\s+(international\s+)?airport)?\s*$/i;

/** The { city, country } of the airport a place names by its code, or null. */
function airportCity(place) {
    const text = String(place || '');
    const match = IN_BRACKETS.exec(text) || ALONE.exec(text);
    // "Nan" and "Ica" are towns: a bare code has to be in capitals.
    return match && match[1] === match[1].toUpperCase() ? AIRPORTS.get(match[1]) || null : null;
}

/** Whether a place is written as an airport, known or not. */
function isAirport(place) {
    const text = String(place || '');
    return IN_BRACKETS.test(text) || /\bairport\b/i.test(text) || Boolean(airportCity(text));
}

module.exports = { airportCity, isAirport };
