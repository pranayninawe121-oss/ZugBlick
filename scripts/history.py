"""Builds public/history.json: how punctual each long-distance train has been at each stop.

The source is an open archive of DB's Timetables API (CC BY 4.0, Deutsche Bahn):
https://huggingface.co/datasets/piebro/deutsche-bahn-data
Run with the monthly files as arguments: python scripts/history.py data-2026-09.parquet ...
"""
import json
import sys
from datetime import date, timedelta
from pathlib import Path

import duckdb

TYPES = ["ICE", "IC", "EC", "ECE", "RJ", "RJX", "NJ", "EN", "FLX", "TGV", "THA", "EST"]
LATE = 6  # minutes, as in the app and in DB's own figures
FEWEST_DAYS = 5
OUT = Path(__file__).parent.parent / "public" / "history.json"


def timetable_change(year: int) -> date:
    """Timetables change across Europe on the Sunday after the second Saturday in December."""
    first = date(year, 12, 1)
    second_saturday = first + timedelta(days=(5 - first.weekday()) % 7 + 7)
    return second_saturday + timedelta(days=1)


def build(files: list[str]) -> dict:
    db = duckdb.connect()
    db.execute(
        """
        CREATE TEMP TABLE stops AS
        SELECT train_type || ' ' || train_number AS train, station_name AS station,
               CAST(arrival_planned_time AS DATE) AS day,
               max(date_diff('minute', arrival_planned_time, arrival_change_time)) AS delay,
               bool_and(coalesce(arrival_is_canceled, false)) AS cancelled
        FROM read_parquet($files, union_by_name = true)
        WHERE list_contains($types, train_type) AND arrival_planned_time IS NOT NULL
          AND station_name IS NOT NULL AND train_number IS NOT NULL
          AND NOT coalesce(is_additional_stop, false)
        GROUP BY ALL
        """,
        {"files": files, "types": TYPES},
    )
    # Trains running past midnight leave a few stops from the day before the first month.
    first, last = db.execute(
        """
        WITH days AS (SELECT day, count(*) AS n FROM stops GROUP BY day)
        SELECT min(day), max(day) FROM days WHERE n >= (SELECT median(n) FROM days) / 4
        """
    ).fetchall()[0]
    if first is None:
        raise SystemExit("No long-distance trains found. Has the archive changed its format?")
    # Train numbers can be reused after a timetable change, so do not mix old and new.
    change = timetable_change(last.year if last.month == 12 else last.year - 1)
    if first < change and (last - change).days >= 14:
        first = change
    rows = db.execute(
        f"""
        SELECT train, station, count(*) AS days,
               count(*) FILTER (WHERE NOT cancelled AND delay >= {LATE}) AS late,
               count(*) FILTER (WHERE cancelled) AS cancelled,
               round(coalesce(quantile_cont(delay, 0.5) FILTER (WHERE NOT cancelled), 0)) AS typical,
               round(coalesce(quantile_cont(delay, 0.9) FILTER (WHERE NOT cancelled), 0)) AS bad
        FROM stops WHERE day BETWEEN DATE '{first}' AND DATE '{last}'
        GROUP BY ALL HAVING days >= {FEWEST_DAYS} ORDER BY train, station
        """
    ).fetchall()
    names = sorted({r[1] for r in rows})
    index = {name: i for i, name in enumerate(names)}
    trains: dict[str, list] = {}
    for train, station, *numbers in rows:
        trains.setdefault(train, []).append([index[station], *map(int, numbers)])
    return {"from": str(first), "to": str(last), "stations": names, "trains": trains}


if __name__ == "__main__":
    data = build(sys.argv[1:])
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(data['trains'])} trains, {data['from']} to {data['to']}, {OUT.stat().st_size // 1024} KB")
