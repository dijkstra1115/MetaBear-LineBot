// Which trades the public track record shows: only those in MetaBear's own trading record (the CSV
// rows in trades.json, `csv`), from 2025-11-02. Earlier point-group calls, calls the CSV missed,
// MetaDog's and partner calls stay in data/track-record/ for reference but are not published.
export const inRecord = (trade) => Boolean(trade?.csv);
