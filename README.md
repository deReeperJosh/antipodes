# Antipodes Globe

Interactive 3D globe showing every country flipped to its antipode (orange overlay), plus a list of real towns and cities that sit on opposite sides of the Earth.

**Live site:** https://dereeperjosh.github.io/antipodes/

Click anywhere on the globe to look up that point's antipode: the country it falls in (or open ocean), the nearest city on each side, and how far those two cities are from being exact antipodes. Clicking right on a matched city dot selects its pair instead.

## Run

```bash
npm install
npm run dev
```

## Data

- Cities: GeoNames `cities15000` (population over 15,000), CC BY 4.0
- Borders: Natural Earth 110m admin 0 countries, public domain

To rebuild `public/data/*.json`, put `cities15000.txt` and `countries.geojson` (Natural Earth `ne_110m_admin_0_countries.geojson`) in `data/raw/` and run `npm run data`.

## How matching works

Every city is converted to a 3D unit vector. Its antipode is the negated vector, and a 3D grid finds every other city within 300 km of it. The list keeps a pair only when it is the closest antipodal match for at least one of its two cities, so a dense area (eastern China over Argentina) does not produce dozens of near-duplicate pairs.
