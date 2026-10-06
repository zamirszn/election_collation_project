// Facts shown on the homepage. Keep them here so they are easy to check and update.
// Last reviewed: 4 October 2026.
// Dates follow INEC's revised timetable of 26 February 2026, issued after the Electoral Act 2026 replaced the 2022 Act.
// Counts (polling units, wards, LGAs, register) are INEC's published figures for the 2023 general election.
// The certified 2027 register is not out yet, so do not replace the 2023 numbers with estimates.

export const NEXT_ELECTIONS = [
  { key: 'national', label: 'Presidential and National Assembly elections', date: '2027-01-16', long: 'Saturday 16 January 2027' },
  { key: 'state', label: 'Governorship and State Houses of Assembly elections', date: '2027-02-06', long: 'Saturday 6 February 2027' },
]

// Whole days from today (local time) to a YYYY-MM-DD date. Negative once the date has passed.
export function daysUntil(isoDate, now = new Date()) {
  const target = new Date(`${isoDate}T00:00:00`)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target - today) / 86400000)
}

export const NATIONAL_NUMBERS = [
  { value: '36 + FCT', label: 'States and the Federal Capital Territory', note: 'Thirty-six states plus Abuja.' },
  { value: '774', label: 'Local government areas', note: 'Each has its own LGA collation centre.' },
  { value: '8,809', label: 'Wards (INEC calls them registration areas)', note: 'Ward collation is the first step above the polling unit.' },
  { value: '176,846', label: 'Polling units', note: 'Raised from 119,973 after INEC converted voting points in 2021.' },
  { value: '93,469,008', label: 'Registered voters in the 2023 register', note: 'A new certified register will be published before the 2027 elections.' },
]

export const OFFICES = [
  { office: 'President', contest: '1 national contest', decided: 'The most votes, plus at least 25% of the votes in at least two-thirds of the 36 states and the FCT.', term: 'Four years, two terms at most' },
  { office: 'Senate', contest: '109 seats: 3 for each state, 1 for the FCT', decided: 'The most votes in the senatorial district.', term: 'Four years' },
  { office: 'House of Representatives', contest: '360 seats, one per federal constituency', decided: 'The most votes in the federal constituency.', term: 'Four years' },
  { office: 'Governor', contest: '36 states. 28 vote with the general election, 8 hold their own off-cycle polls', decided: 'The most votes, plus at least 25% of the votes in at least two-thirds of the LGAs in the state.', term: 'Four years, two terms at most' },
  { office: 'State House of Assembly', contest: 'One seat per state constituency', decided: 'The most votes in the state constituency.', term: 'Four years' },
]

export const OFF_CYCLE_STATES = 'Anambra, Bayelsa, Edo, Ekiti, Imo, Kogi, Ondo and Osun'

// Oldest first. `date` is the day it happens or happened.
export const TIMELINE = [
  { date: '2026-02-18', title: 'Electoral Act 2026 signed', detail: 'President Tinubu signed the new Act, which replaced the Electoral Act 2022 and changed several statutory timelines.' },
  { date: '2026-02-26', title: 'INEC issues a revised timetable', detail: 'Presidential polls moved from 20 February to 16 January 2027. Governorship polls moved from 6 March to 6 February 2027.' },
  { date: '2026-06-20', title: 'Ekiti governorship election', detail: 'An off-cycle poll across 2,445 polling units, with 1,059,360 registered voters.' },
  { date: '2026-08-15', title: 'Osun governorship election', detail: 'Moved by one week from 8 August. Also off-cycle.' },
  { date: '2026-08-19', title: 'Presidential and National Assembly campaigns open', detail: 'Campaigns must end 24 hours before polling day.' },
  { date: '2027-01-16', title: 'Presidential and National Assembly elections', detail: 'Voting, counting and collation for the President, the Senate and the House of Representatives.' },
  { date: '2027-02-06', title: 'Governorship and State Houses of Assembly elections', detail: 'The 28 states that vote with the general election choose their governors and assemblies.' },
]

// Form chain from the polling unit to the national declaration.
export const COLLATION_CHAIN = [
  { level: 'Polling unit', form: 'EC8A', who: 'Presiding Officer', what: 'Counts the ballots in public, writes the figures on the sheet, and party agents sign it. The sheet is also uploaded to INEC\u2019s result viewing portal (IReV).' },
  { level: 'Ward', form: 'EC8B', who: 'Ward Collation Officer', what: 'Adds up the polling unit sheets of the ward.' },
  { level: 'Local government', form: 'EC8C', who: 'LGA Collation Officer', what: 'Adds up the ward results of the LGA.' },
  { level: 'State', form: 'EC8D', who: 'State Collation Officer', what: 'Adds up the LGA results of the state.' },
  { level: 'National', form: 'EC8E', who: 'Returning Officer', what: 'For the presidential election, the national result is declared on this form.' },
]

// Presidential election of 25 February 2023, as declared by INEC on 1 March 2023.
export const RESULTS_2023 = {
  registered: 93469008,
  rows: [
    { candidate: 'Bola Tinubu', party: 'APC', votes: 8794726, share: '36.61%' },
    { candidate: 'Atiku Abubakar', party: 'PDP', votes: 6984520, share: '29.07%' },
    { candidate: 'Peter Obi', party: 'LP', votes: 6101533, share: '25.40%' },
    { candidate: 'Rabiu Kwankwaso', party: 'NNPP', votes: 1496687, share: '6.23%' },
  ],
}
