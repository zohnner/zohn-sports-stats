// The 32 NFL clubs by the ESPN abbreviation /nfl/* URLs use. Static, so a page
// that needs only names never waits on (or fails with) ESPN.
export const NFL_TEAMS = [
    ['BUF', 'Buffalo', 'Bills', 'AFC East'], ['MIA', 'Miami', 'Dolphins', 'AFC East'], ['NE', 'New England', 'Patriots', 'AFC East'], ['NYJ', 'New York', 'Jets', 'AFC East'],
    ['BAL', 'Baltimore', 'Ravens', 'AFC North'], ['CIN', 'Cincinnati', 'Bengals', 'AFC North'], ['CLE', 'Cleveland', 'Browns', 'AFC North'], ['PIT', 'Pittsburgh', 'Steelers', 'AFC North'],
    ['HOU', 'Houston', 'Texans', 'AFC South'], ['IND', 'Indianapolis', 'Colts', 'AFC South'], ['JAX', 'Jacksonville', 'Jaguars', 'AFC South'], ['TEN', 'Tennessee', 'Titans', 'AFC South'],
    ['DEN', 'Denver', 'Broncos', 'AFC West'], ['KC', 'Kansas City', 'Chiefs', 'AFC West'], ['LAC', 'Los Angeles', 'Chargers', 'AFC West'], ['LV', 'Las Vegas', 'Raiders', 'AFC West'],
    ['DAL', 'Dallas', 'Cowboys', 'NFC East'], ['NYG', 'New York', 'Giants', 'NFC East'], ['PHI', 'Philadelphia', 'Eagles', 'NFC East'], ['WSH', 'Washington', 'Commanders', 'NFC East'],
    ['CHI', 'Chicago', 'Bears', 'NFC North'], ['DET', 'Detroit', 'Lions', 'NFC North'], ['GB', 'Green Bay', 'Packers', 'NFC North'], ['MIN', 'Minnesota', 'Vikings', 'NFC North'],
    ['ATL', 'Atlanta', 'Falcons', 'NFC South'], ['CAR', 'Carolina', 'Panthers', 'NFC South'], ['NO', 'New Orleans', 'Saints', 'NFC South'], ['TB', 'Tampa Bay', 'Buccaneers', 'NFC South'],
    ['ARI', 'Arizona', 'Cardinals', 'NFC West'], ['LAR', 'Los Angeles', 'Rams', 'NFC West'], ['SEA', 'Seattle', 'Seahawks', 'NFC West'], ['SF', 'San Francisco', '49ers', 'NFC West'],
].map(([abbr, city, nick, division]) => ({ abbr, nick, division, name: `${city} ${nick}` }));

const ALIAS = { WAS: 'WSH', JAC: 'JAX', LA: 'LAR', ARZ: 'ARI', KAN: 'KC', GNB: 'GB', NWE: 'NE', NOR: 'NO', SFO: 'SF', TAM: 'TB', LVR: 'LV' };

// 'was', 'WSH' or 'commanders' -> the club, or null.
export function findNflTeam(key) {
    const k = String(key || '').trim().toUpperCase();
    const abbr = ALIAS[k] || k;
    return NFL_TEAMS.find(t => t.abbr === abbr || t.nick.toUpperCase() === k) || null;
}
