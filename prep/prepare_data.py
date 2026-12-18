"""Build the web data files for the connectivity map.

Reads the full connectivity output (one row per settled larva) and the coral
site shapefile, and writes:
  data/sites.geojson  site id, species category and position
  data/links.json     for each source -> destination pair of coral sites:
                      mean yearly probability, its SD across years, and the
                      number of years with at least one settler

Yearly probability = settlers(i -> j, year) / larvae released from i that year.
Years with no settlers count as 0. The map shows the mean over all years.

Usage:
  python prep/prepare_data.py <connectivity.csv> <coral_sites.shp> [out_dir]
Requires: pandas, pyshp
"""
import json
import os
import sys

import pandas as pd
import shapefile  # pyshp

N_RELEASED = 72600            # larvae released per site per year
YEARS = list(range(1988, 2021))
N_CORAL_SITES = 197           # polygons 1-197 are coral sites


def main(csv_path, shp_path, out_dir="data"):
    os.makedirs(out_dir, exist_ok=True)

    # sites
    reader = shapefile.Reader(shp_path)
    feats = []
    for sr in reader.iterShapeRecords():
        rec = sr.record.as_dict()
        lon, lat = sr.shape.points[0]
        feats.append({
            "type": "Feature",
            "properties": {"id": int(rec["Id"]), "species": rec["Species"]},
            "geometry": {"type": "Point", "coordinates": [round(lon, 4), round(lat, 4)]},
        })
    with open(os.path.join(out_dir, "sites.geojson"), "w") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, separators=(",", ":"))

    # links among coral sites
    con = pd.read_csv(csv_path, usecols=["Release_polygon", "Settlement_polygon", "Release_year"])
    con = con[con.Settlement_polygon <= N_CORAL_SITES]
    n = (con.groupby(["Release_polygon", "Settlement_polygon", "Release_year"]).size()
            .unstack(fill_value=0).reindex(columns=YEARS, fill_value=0))
    p = n / N_RELEASED
    out = pd.DataFrame({"mean": p.mean(axis=1), "sd": p.std(axis=1, ddof=1),
                        "nyears": (n > 0).sum(axis=1)}).reset_index()
    links = [[int(a), int(b), float(f"{m:.4g}"), float(f"{s:.4g}"), int(k)]
             for a, b, m, s, k in out.itertuples(index=False)]
    with open(os.path.join(out_dir, "links.json"), "w") as f:
        json.dump({"fields": ["src", "dst", "mean_prob", "sd_prob", "n_years"],
                   "n_released_per_year": N_RELEASED, "years": [YEARS[0], YEARS[-1]],
                   "links": links}, f, separators=(",", ":"))
    print(f"{len(feats)} sites, {len(links)} links written to {out_dir}/")


if __name__ == "__main__":
    main(*sys.argv[1:])
