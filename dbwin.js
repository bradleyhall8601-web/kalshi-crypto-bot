// When the bot may do ROUTINE database work. Neon's free plan gives 100 compute-hours a month per project; the smallest compute
// (0.25) awake all month uses about 186, and it only sleeps after 5 quiet minutes. Live 12/27 10:57 PM CT: the once-a-minute check for
// Claude's reports kept it awake all month and the database was cut off until the 1st. Now routine reads and writes share two short windows an hour.
// Things a person just did (keys linked, size, pause …) and hand-overs between copies are still saved at once.
const dbWindow = (t = Date.now()) => { const m = new Date(t).getUTCMinutes(); return m >= 50 || (m >= 20 && m < 23); };
module.exports = { dbWindow };
