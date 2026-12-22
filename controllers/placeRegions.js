// Regions that addresses write between the town and the country ("Hikone,
// Shiga, Japan"), so cityOf (tripGaps.js) can step over them to the town.
//
// Only regions that aren't also a well-known town there: "Kinkaku-ji, Kyoto,
// Japan" and "Central Park, New York, USA" are in the city, so Kyoto and New
// York are left off. Letter codes ("MA", "QC") are dropped by cityOf already.

const JAPAN = `aichi, akita, chiba, ehime, fukui, fukushima, gifu, gunma, hokkaido, hyogo, ibaraki, ishikawa, iwate,
    kagawa, kanagawa, mie, miyagi, okinawa, saitama, shiga, shimane, tochigi, yamanashi`;
const USA = `alabama, alaska, arizona, arkansas, california, colorado, connecticut, delaware, florida, georgia, hawaii,
    idaho, illinois, indiana, iowa, kansas, kentucky, louisiana, maine, maryland, massachusetts, michigan, minnesota,
    mississippi, missouri, montana, nebraska, nevada, new hampshire, new jersey, new mexico, north carolina,
    north dakota, ohio, oklahoma, oregon, pennsylvania, rhode island, south carolina, south dakota, tennessee, texas,
    utah, vermont, virginia, west virginia, wisconsin, wyoming`;
const UK = 'england, scotland, wales, northern ireland';

const BY_COUNTRY = {
    japan: JAPAN,
    usa: USA, us: USA, 'united states': USA, 'united states of america': USA,
    uk: UK, 'united kingdom': UK,
    canada: `alberta, british columbia, manitoba, new brunswick, newfoundland and labrador, nova scotia, ontario,
        prince edward island, saskatchewan, yukon, nunavut`,
    australia: 'new south wales, queensland, south australia, tasmania, victoria, western australia',
    italy: `abruzzo, apulia, puglia, basilicata, calabria, campania, emilia-romagna, friuli-venezia giulia, lazio, liguria,
        lombardy, lombardia, marche, molise, piedmont, piemonte, sardinia, sardegna, sicily, sicilia, tuscany, toscana,
        trentino-alto adige, umbria, aosta valley, veneto`,
    france: `auvergne-rhone-alpes, bourgogne-franche-comte, brittany, bretagne, centre-val de loire, corsica, corse,
        grand est, hauts-de-france, ile-de-france, normandy, normandie, nouvelle-aquitaine, occitanie, pays de la loire,
        provence-alpes-cote d'azur`,
    spain: `andalusia, andalucia, aragon, asturias, balearic islands, basque country, canary islands, cantabria,
        castile and leon, castilla-la mancha, catalonia, extremadura, galicia, navarre`,
    germany: `baden-wurttemberg, bavaria, bayern, brandenburg, hesse, lower saxony, mecklenburg-vorpommern,
        north rhine-westphalia, rhineland-palatinate, saarland, saxony, saxony-anhalt, schleswig-holstein, thuringia`,
    portugal: 'algarve, alentejo, azores, madeira',
    colombia: 'antioquia, atlantico, bolivar, boyaca, caldas, cundinamarca, huila, magdalena, quindio, risaralda, santander, valle del cauca',
    mexico: `baja california, baja california sur, chiapas, jalisco, michoacan, morelos, nayarit, nuevo leon, quintana roo,
        sinaloa, sonora, tabasco, tamaulipas, yucatan`,
    india: `andhra pradesh, assam, bihar, gujarat, haryana, himachal pradesh, karnataka, kerala, madhya pradesh, maharashtra,
        meghalaya, odisha, punjab, rajasthan, sikkim, tamil nadu, telangana, uttar pradesh, uttarakhand, west bengal`,
    indonesia: 'bali, central java, east java, west java, east nusa tenggara, west nusa tenggara, north sumatra, west sumatra',
    china: `anhui, fujian, gansu, guangdong, guangxi, guizhou, hainan, hebei, henan, hubei, hunan, jiangsu, jiangxi,
        liaoning, qinghai, shaanxi, shandong, shanxi, sichuan, tibet, xinjiang, yunnan, zhejiang`,
    vietnam: 'khanh hoa, kien giang, lam dong, quang binh, quang nam, quang ninh, thua thien hue',
    malaysia: 'johor, kedah, kelantan, pahang, penang, perak, sabah, sarawak, selangor, terengganu',
    philippines: 'aklan, bohol, palawan, siargao, surigao del norte'
};

const plain = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’]/g, "'").toLowerCase().trim();

const REGIONS = new Map(Object.entries(BY_COUNTRY)
    .map(([country, names]) => [country, new Set(names.split(',').map((name) => name.trim()))]));

/** Is `name` a region of `country`, not a town there? "Shiga", "Japan" -> true. */
function isRegion(name, country) {
    const regions = REGIONS.get(plain(country));
    return Boolean(regions && regions.has(plain(name)));
}

// A sight or a hotel, which says nothing about the town: "Churaumi Aquarium,
// Okinawa, Japan" is best searched for as Okinawa. No "park" or "beach",
// which end many towns' names (Estes Park, Long Beach).
const SIGHT = /\b(airport|aquarium|basilica|bridge|cafe|castle|cathedral|church|garden|gardens|hostel|hotel|inn|market|mosque|museum|national park|palace|resort|restaurant|ruins|ryokan|shrine|station|stadium|temple|tower|trail|university|villa|volcano|waterfall|winery|zoo)\b/;

const isSight = (name) => SIGHT.test(plain(name));

module.exports = { isRegion, isSight };
